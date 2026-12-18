import { create } from 'zustand';
import type {
  ParameterSnapshot,
  Plugin,
  PluginApi,
  PluginManifest,
  PluginRegistryEntry,
  PluginRunRecord,
  SupportedFormat,
  PluginRenderContext,
  Scene3DHandle,
} from '@ergalics/plugin-sdk';
import { getLocale, t, subscribeLocale } from '@/i18n';
import { findBuiltin } from '@/core/plugin-host/pack-registry';
import { on, emit, type BusSubscription } from '@ergalics/plugin-sdk';
import { logger } from '@ergalics/plugin-sdk';
import { getGpuCompute } from '@/core/compute';
import { createPluginCache, disposePluginCache } from '@/core/pluginCache';
import { downloadBlob } from '@/core/download';
import { useProjectStore } from './projectStore';
import { useAppStore } from './appStore';
import { clearScienceOutputs } from '@ergalics/plugin-sdk/bridges';
import { emitExportSidecar } from '@/core/result/exportHook';
import { withAuditSuppressed } from '@/core/result/auditScope';
import { registerPluginCapabilities, unregisterPluginCapabilities } from '@/core/capabilities/pluginBridge';
import { assertPluginParamUnits } from '@/core/units/plugin-gate';
import { UnitMismatchError } from '@/core/units/check';

interface BeginRunInput {
  pluginId: string;
  kind: PluginRunRecord['kind'];
  label?: string;
  detail?: Record<string, unknown>;
}

interface PluginStore {
  registry: PluginRegistryEntry[];
  activeId: string | null;
  /**
   * Plugin id whose activation was explicitly requested and has not settled
   * yet. Set synchronously by activate() so a suite-tab deactivation queued a
   * moment earlier, or showPluginCanvas()'s auto-restore, cannot supersede a
   * direct user click on the sidebar list.
   */
  pendingActivationId: string | null;
  /**
   * Plugin id that started the in-flight computation (recorded by the api's
   * `setStatus('computing')` wrapper). Lets the UI scope the compute overlay
   * to that plugin's context, and lets a background completion release the
   * busy state it owns.
   */
  computingId: string | null;
  /**
   * True while the owning plugin actually registered an `api.onCancel`
   * handler (snapshot taken when `computingId` is set). The status bar shows
   * its cancel button only then — an unconditional button would promise a
   * cancellation most one-shot computes cannot honour.
   */
  canCancelActive: boolean;
  loadingIds: string[];
  initialized: boolean;
  /** Append-only experiment trace (imports, compute runs, custom steps). */
  runHistory: PluginRunRecord[];

  /** Load a plugin module (from builtin or installed package). */
  load: (plugin: Plugin) => Promise<void>;
  unload: (id: string) => Promise<void>;
  /** Unload, rebuild from the builtin factory and reactivate (self-repair). */
  reload: (id: string) => Promise<void>;
  activate: (id: string) => Promise<void>;
  deactivate: () => Promise<void>;
  isLoaded: (id: string) => boolean;
  getActive: () => Plugin | null;
  getAllParams: () => Promise<Record<string, Record<string, unknown>>>;
  /** Load all built-in example plugins once (spec §3.3.1). */
  ensureBuiltinsLoaded: () => Promise<void>;
  /**
   * Import and register ONLY this one plugin, so the canvas can activate the
   * last-used plugin without waiting for the whole sidebar catalogue. The
   * remaining plugins are loaded later by ensureBuiltinsLoaded().
   */
  activatePriorityPlugin: (id: string) => Promise<boolean>;
  /** Restore project state: activate plugin, restore params. */
  restoreState: (projectState: { state?: { activePlugin?: string | null; parameters?: Record<string, Record<string, unknown>> } }) => Promise<void>;
  getFormats: () => { pluginId: string; formats: SupportedFormat[] }[];
  setInitialized: () => void;
  /** Open a run record; returns its id for `finishRun`. */
  beginRun: (input: BeginRunInput) => string;
  /** Close a run record as succeeded or failed. */
  finishRun: (id: string, ok: boolean, error?: string) => void;
  /**
   * Cancel the active task: invoke the active plugin's registered cancel
   * handlers (each guarded — a broken plugin must not crash the host),
   * broadcast `host:cancel-task` (block-run mode still relies on it) and reset
   * a stuck 'computing'/'loading' status so the host never stays busy when a
   * plugin ignores the cancellation.
   */
  cancelActiveTask: () => void;
  /**
   * Snapshot every loaded plugin's live parameters next to its version, so a
   * result can be attributed to the exact configuration that produced it.
   */
  exportParameterSnapshot: () => Promise<ParameterSnapshot>;
  /** Full traceability bundle: parameters + runs + buffered logs. */
  exportDiagnostics: () => Promise<string>;
  /** Fan `onProjectSave` / `onProjectLoad` out to every loaded plugin. */
  notifyProjectLifecycle: (phase: 'save' | 'load') => void;
  /** Mark the project snapshot dirty (debounced autosave / manual save). */
  setDirty: (dirty: boolean) => void;
}

/** Per-plugin param subscriptions so unloading one plugin cannot break the
 *  currently-active plugin's handler (see unload/deactivate). */
const paramSubscriptions = new Map<string, BusSubscription[]>();

/** Last applied param payload per plugin, so a repeated (no-op) param event
 *  can be told apart from a real change. */
const lastParams = new Map<string, Record<string, unknown>>();

/**
 * Param bursts are coalesced per plugin. Every slider tick used to launch its
 * own `updateParams` round-trip: a fast drag queued dozens of full recomputes
 * (the UI froze), and for async/sandboxed plugins the replies could resolve
 * out of order so an OLDER value won. Instead, events arriving while an
 * update is in flight are merged into `pendingParamUpdates` and the newest
 * payload is applied once the current one settles.
 */
const pendingParamUpdates = new Map<string, Record<string, unknown>>();
const runningParamUpdates = new Set<string>();

/**
 * Apply the pending payload of one plugin — but never two at once. While an
 * `updateParams` round-trip is running, further events only refresh the
 * pending payload; when the current one settles, the newest state is applied.
 *
 * A *changed* payload invalidates previously published conclusions: they are
 * cleared BEFORE updateParams so a fresh publish made inside the call
 * survives. Env-style plugins re-publish during draw(); for compute-style
 * plugins the stale metrics honestly disappear until the next computation
 * (scienceOutput contract: stale results never linger). An unchanged payload
 * (slider commit on pointer-up, a panel click re-emitting the current value,
 * a canvas gesture bouncing through the panel) must NOT clear: updateState
 * sees no change, updateParams skips the recompute, nothing republishes —
 * and the Σ strip would stay hidden until the next real run.
 */
/** Strip command buttons from a param payload; only data inputs invalidate results. */
export function dataParamsFromPayload(
  defs: ReadonlyArray<{ key: string; type?: string }>,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const actionKeys = new Set(defs.filter((d) => d.type === 'button').map((d) => d.key));
  const data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (!actionKeys.has(key)) data[key] = value;
  }
  return data;
}

/** True only when a payload changes real inputs (commands never invalidate). */
export function shouldInvalidateOutputs(
  defs: ReadonlyArray<{ key: string; type?: string }>,
  prev: Record<string, unknown> | undefined,
  payload: Record<string, unknown>,
): boolean {
  const data = dataParamsFromPayload(defs, payload);
  if (Object.keys(data).length === 0) return false;
  return prev === undefined || !sameParams(prev, data);
}

function flushParamUpdates(id: string, plugin: Plugin): void {
  if (runningParamUpdates.has(id)) return;
  const payload = pendingParamUpdates.get(id);
  if (!payload) return;
  pendingParamUpdates.delete(id);
  runningParamUpdates.add(id);
  void (async () => {
    // R2.1: a declared CFD/EM unit mismatch must never reach `updateParams`.
    // getParams() may be async (sandboxed plugins), so validation joins the
    // same queue as the update it guards.
    const defs = (await plugin.getParams?.()) ?? [];
    assertPluginParamUnits(defs, payload);
    const prev = lastParams.get(id);
    // Button presses (Run / Export / Send to Figure Studio) are commands, not
    // data changes. Comparing the whole payload made each click look like a
    // parameter edit, clearing the Σ strip even though the analysis was still
    // valid. Track only real inputs for invalidation + persistence.
    const dataPayload = dataParamsFromPayload(defs, payload);
    // A pure command payload (first interaction after loading data, before any
    // slider event) has no data to compare — never invalidate results for it.
    const changed = shouldInvalidateOutputs(defs, prev, payload);
    if (Object.keys(dataPayload).length > 0) lastParams.set(id, dataPayload);
    if (changed) {
      clearScienceOutputs(id);
      // Persist the accepted param batch into the project snapshot so a refresh
      // (debounced autosave) / manual save restores the exact values the user
      // left behind. Previously only host/api-driven `setParam` did this — UI
      // slider/toggle changes went straight to the plugin and were never written
      // back, so a refresh silently reverted to the plugin defaults.
      useProjectStore.getState().setPluginParamValues(id, dataPayload);
    }
    await plugin.updateParams?.(payload);
  })()
    .catch((err: unknown) => {
      if (err instanceof UnitMismatchError) {
        useAppStore.getState().notify('error', err.message);
        return; // the panel is re-emitted in `finally`, snapping the value back
      }
      logger.warn('plugin', 'updateParams failed', { id }, err);
    })
    // Re-read the definitions only *after* the plugin has applied the change.
    // Emitting before (the old order) made the panel re-read `getParams()`
    // while `updateParams` was still queued, so a toggle reported its
    // pre-click value — the label lagged one click behind the action and
    // every Start/Stop appeared to need two clicks. `finally` keeps the
    // panel in sync even when updateParams rejects.
    .finally(() => {
      runningParamUpdates.delete(id);
      emit(`plugin:${id}:defs`, undefined);
      // A newer payload may have arrived while this one was in flight.
      flushParamUpdates(id, plugin);
    });
}

/** Shallow-compare two param payloads. Values are usually primitives; for the
 *  rare object value (color, …) a stable JSON compare is the fallback. */
function sameParams(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  for (const k of ka) {
    const va = a[k];
    const vb = b[k];
    if (Object.is(va, vb)) continue;
    if (
      typeof va === 'object' &&
      va !== null &&
      typeof vb === 'object' &&
      vb !== null &&
      JSON.stringify(va) === JSON.stringify(vb)
    ) {
      continue;
    }
    return false;
  }
  return true;
}

/** Cap on the in-memory run history so long sessions cannot grow it forever. */
const RUN_HISTORY_CAP = 500;
/** Per-plugin locale subscriptions so they can be released on unload. */
const localeSubscriptions = new Map<string, Array<() => void>>();
/** Per-plugin cancel handlers registered through `api.onCancel`, invoked when
 *  the user cancels the active task from the status bar. */
const cancelHandlers = new Map<string, Set<() => void>>();
/** Sandboxed plugins receive locale pushes over the worker bridge. */
const sandboxLocaleUpdaters = new Map<string, (locale: string) => void>();
/**
 * Serializes every lifecycle transition (activate / deactivate / unload).
 * One chain guarantees their *bodies* never interleave; an `activationGen`
 * generation token additionally lets a transition superseded while awaiting
 * an RPC bail out before it publishes state (e.g. activate(A) interrupted by
 * deactivate() on mode switch must not resurrect activeId afterwards).
 */
let lifecycleChain: Promise<void> = Promise.resolve();
let activationGen = 0;
/** Invalidates restoration on a new project or explicit deactivation. */
let restoreGen = 0;
/**
 * Plugins currently mid-activation: from just before their render context is
 * built until `activeId` is published (activate() is deliberately awaited
 * *before* the store publishes `activeId`, so without this window the first
 * activate()/render() draws would be gated away and the panel would come up
 * blank). The canvas gate in `createContext` treats these ids as active.
 */
const activatingIds = new Set<string>();

function enqueueLifecycle(task: () => Promise<void> | void): Promise<void> {
  lifecycleChain = lifecycleChain.then(task, task);
  return lifecycleChain;
}
/**
 * In-flight `ensureBuiltinsLoaded()` promise, shared by concurrent callers.
 * Cleared on rejection so a transient failure can be retried instead of
 * poisoning every later call with a permanently-rejected promise.
 */
let builtinsPromise: Promise<void> | null = null;
/**
 * Cached, parallel-warmed builtin instances used by the full sidebar
 * registration. The priority canvas path loads its single module separately
 * (to avoid waiting for the whole warm); load()'s isLoaded/loadingIds guards
 * ensure that plugin is only ever registered once.
 */
let warmedBuiltins: Promise<(Plugin | null)[]> | null = null;

/**
 * Parallel-import every autoload builtin module and cache the resulting
 * instances for the sidebar. The priority (canvas) path deliberately does NOT
 * wait on this — it imports just the last-used plugin's module. Side-effectful
 * lifecycle hooks (`init`) still only run in load().
 */
function warmBuiltins(): Promise<(Plugin | null)[]> {
  if (warmedBuiltins) return warmedBuiltins;
  warmedBuiltins = (async () => {
    const { BUILTIN_PLUGINS } = await import('@/core/plugin-host/pack-registry');
    const autoloadable = BUILTIN_PLUGINS.filter((info) => info.autoload !== false);
    return Promise.all(
      autoloadable.map((info) =>
        info.load().then(
          (plugin) => plugin,
          (err) => {
            logger.warn('plugin', 'failed to load builtin', { id: info.manifest.id }, err);
            return null;
          },
        ),
      ),
    );
  })().catch((err) => {
    // A transient import failure must not poison the cache permanently.
    warmedBuiltins = null;
    throw err;
  });
  return warmedBuiltins;
}

/** Monotonic run-record id source (also keeps ids sortable by start). */
let runSeq = 0;

// Push locale changes to every sandboxed plugin worker, and re-localize the
// registry display names (name/description) so the sidebar, status bar, and
// plugin views update without a reload. Host-side plugins subscribe through
// `buildPluginApi.onLocaleChange` (a subscribeLocale hook), so this global
// listener only needs to reach the workers + registry entries.
subscribeLocale(() => {
  const locale = getLocale();
  for (const updater of sandboxLocaleUpdaters.values()) {
    try {
      updater(locale);
    } catch (err) {
      logger.warn('plugin', 'locale push to sandbox failed', err);
    }
  }
  const { registry } = usePluginStore.getState();
  if (registry.length === 0) return;
  usePluginStore.setState({
    registry: registry.map((e) => ({
      ...e,
      name: e.nameI18n?.[locale] ?? e.name,
      description: e.descriptionI18n?.[locale] ?? e.description,
    })),
  });
});

// Plugins ask the host to (re-)activate them over the bus — e.g. a background
// compute finished and its "view results" toast action was clicked. Going
// through the bus avoids a plugin→store import cycle in the plugin files.
on<{ id: string }>('plugin:activate-request', ({ id }) => {
  const entry = usePluginStore.getState().registry.find((e) => e.id === id);
  if (!entry) return;
  void usePluginStore.getState().activate(id);
});

// Host-supplied live DOM containers. The Workbench mounts these elements
// and registers them here so activated plugins render into real DOM.
interface HostContainers {
  dom: HTMLDivElement;
  canvas2d: HTMLCanvasElement;
  reportDataScale: (n: number) => void;
  /** Lazily create (and cache) the host-managed Three.js scene handle. */
  getThree?: () => Scene3DHandle | undefined;
  /**
   * Resolve once the Three.js scene handle exists (B1: three is a lazy
   * chunk). The activation path awaits this for `renderToScene` plugins so
   * `ctx.container.three` is populated before `activate` runs.
   */
  ensureThree?: () => Promise<Scene3DHandle | undefined>;
  /** Show/hide the cached 3D surface (3D-only plugins show it). */
  setThreeVisible?: (visible: boolean) => void;
  /** Clear the shared 2D canvas (prevents stale frames leaking between plugins). */
  clearCanvas2d?: () => void;
}

let hostContainers: HostContainers | null = null;
/** Who currently owns the render target. Several surfaces (plugin canvas,
 *  code preview, block preview) can be mounted at once — the last *visible*
 *  one registers, and only that owner may clear the registration. */
let hostOwner: object | null = null;

export function setHostContainers(containers: HostContainers | null, owner?: object): void {
  if (containers === null) {
    // Ignore stale cleanups from a surface that already lost ownership.
    if (owner && hostOwner && owner !== hostOwner) return;
    hostContainers = null;
    hostOwner = null;
    return;
  }
  hostContainers = containers;
  hostOwner = owner ?? null;
}

/** Clear the current preview host (canvas pixels + overlay DOM). Runs that
 *  produce no plot must not leave the previous frame visible. */
export function clearHostPreview(): void {
  if (!hostContainers) return;
  hostContainers.clearCanvas2d?.();
  hostContainers.dom.replaceChildren();
}

/**
 * The live host containers (null before the workbench mounts). Exposed so
 * host-level features that are not plugins — e.g. the assistant's canvas
 * snapshot tool — read the same surfaces the plugins draw into instead of
 * querying the DOM for them.
 */
export function getHostContainers(): HostContainers | null {
  return hostContainers;
}

/**
 * Re-invoke the active plugin's render() against the *current* host
 * containers. Used when the CentralArea (which owns the plugin DOM/canvas)
 * remounts — e.g. after toggling block mode — so a still-active plugin is
 * drawn into the fresh DOM instead of disappearing.
 */
export function rerenderActivePlugin(): void {
  const { activeId, registry } = usePluginStore.getState();
  if (!activeId || !hostContainers) return;
  const entry = registry.find((e) => e.id === activeId);
  if (!entry?.plugin) return;
  // 3D plugins may rerender right after CentralArea remounted (page switch /
  // block-mode toggle): the previous WebGL scene was disposed on unmount and
  // the plugin still holds that stale handle — rendering into it produces
  // nothing, and the stale 2D frame is never cleared. Rebind the plugin to a
  // freshly-created scene first (the same sequence the activation path runs:
  // ensureThree → setThreeVisible → clearCanvas2d → renderToScene → render).
  if (typeof entry.plugin.renderToScene === 'function' && hostContainers.ensureThree) {
    void (async () => {
      try {
        const scene = await hostContainers?.ensureThree?.();
        const current = usePluginStore.getState();
        const fresh = current.registry.find((e) => e.id === activeId);
        // The active plugin (or the whole app page) may have changed while the
        // lazy three.js chunk was loading — never render on stale state.
        if (!scene || !fresh?.plugin || current.activeId !== activeId) return;
        hostContainers?.setThreeVisible?.(true);
        hostContainers?.clearCanvas2d?.();
        await fresh.plugin.renderToScene?.(scene);
        const ctx = createContext(activeId);
        await fresh.plugin.render?.(ctx.container);
      } catch (err: unknown) {
        logger.warn('plugin', '3D rerender rejected', { id: activeId }, err);
      }
    })();
    return;
  }
  const ctx = createContext(activeId);
  // render() is an RPC for sandboxed plugins; it can reject (timeout while a
  // long compute owns the worker). A bare `void` made each pan/wheel during a
  // compute burst surface an unhandled promise rejection.
  void Promise.resolve(entry.plugin.render?.(ctx.container)).catch((err: unknown) => {
    logger.warn('plugin', 'rerender rejected', { id: activeId }, err);
  });
}

function buildPluginApi(pluginId: string): PluginApi {
  return {
    get locale() {
      return getLocale();
    },
    t,
    onLocaleChange: (listener) => {
      // subscribeLocale fires on every setLocale; track the subscription so
      // unloading the plugin cannot leak handlers on the global i18n bus.
      const unsub = subscribeLocale(() => listener(getLocale()));
      const subs = localeSubscriptions.get(pluginId) ?? [];
      localeSubscriptions.set(pluginId, [...subs, unsub]);
      return unsub;
    },
    setStatus: (status) => {
      const store = usePluginStore.getState();
      // Attribute the busy state to the plugin that started it, so the UI can
      // scope the compute overlay to that plugin's context (a background
      // plugin's compute must never mask the plugin the user switched to).
      const owns = store.computingId === pluginId;
      if (status === 'computing') {
        // Snapshot cancel capability at compute start: plugins register their
        // onCancel handlers in init, so by this point the set is final.
        usePluginStore.setState({ computingId: pluginId, canCancelActive: (cancelHandlers.get(pluginId)?.size ?? 0) > 0 });
      } else if ((status === 'ready' || status === 'error') && owns) {
        usePluginStore.setState({ computingId: null, canCancelActive: false });
      }
      // Forward to the global indicator when this plugin is visible — or when
      // it owns the in-flight computation (a background plugin may still need
      // to release the busy state it created), but never let it overwrite the
      // *visible* plugin's status transitions.
      if (store.activeId === pluginId || owns) {
        useAppStore.getState().setStatus(status);
      }
    },
    reportGpuTime: (ms) => {
      if (usePluginStore.getState().activeId === pluginId) useAppStore.getState().setGpuMs(ms);
    },
    reportDataScale: (n) => {
      if (usePluginStore.getState().activeId === pluginId) useAppStore.getState().setDataScale(n);
    },
    get gpu() {
      return getGpuCompute() ?? undefined;
    },
    notify: (kind, message, action) => useAppStore.getState().notify(kind, message, action),
    // Register a cancel handler for this plugin. Handlers live in a module-level
    // map keyed by plugin id (api objects are rebuilt per context, but handlers
    // must survive); the returned fn unsubscribes.
    onCancel: (handler) => {
      const handlers = cancelHandlers.get(pluginId) ?? new Set<() => void>();
      handlers.add(handler);
      cancelHandlers.set(pluginId, handlers);
      return () => {
        const current = cancelHandlers.get(pluginId);
        if (!current) return;
        current.delete(handler);
        if (current.size === 0) cancelHandlers.delete(pluginId);
      };
    },
    // True while this plugin is the active one. Long computations check this
    // before drawing into the shared canvas on completion — a background
    // completion must notify instead of painting over the active plugin.
    isActive: () => usePluginStore.getState().activeId === pluginId,
    // Structured logging: the scope carries the plugin id so an exported
    // trace can be filtered per plugin without parsing message text.
    log: (level, message, details) => {
      const target = logger[level] ?? logger.info;
      if (details === undefined) target.call(logger, `plugin:${pluginId}`, message);
      else target.call(logger, `plugin:${pluginId}`, message, details);
    },
    exportFile: (fileName, data, mimeType) => {
      downloadBlob(fileName, data, mimeType);
      emitExportSidecar(fileName, data, mimeType, pluginId);
    },
    cache: createPluginCache(pluginId),
    openFile: async (accept?: string) => {
      const input = document.createElement('input');
      input.type = 'file';
      // Restrict the native picker to the formats the caller can actually
      // parse — avoids users picking files that fail late as "unreadable".
      if (accept) input.accept = accept;
      // The picker input is never attached to the document, so it would
      // otherwise stay referenced by the closure (and by the browser's
      // internal picker bookkeeping) until the page is torn down.
      const cleanup = () => {
        input.onchange = null;
        input.oncancel = null;
        input.remove();
      };
      const file = await new Promise<File | null>((resolve) => {
        const settle = (value: File | null) => {
          cleanup();
          resolve(value);
        };
        input.onchange = () => settle(input.files?.[0] ?? null);
        // Dismissing the native dialog never fires `change` — without this
        // the awaiting plugin would hang forever on a cancelled picker.
        // (Browsers without `oncancel` — Safari < 15.4 — still hang; the
        // sandbox RPC timeout is the backstop there.)
        input.oncancel = () => settle(null);
        input.click();
      });
      return file;
    },
    readText: async (file) => file.text(),
    readBinary: async (file) => file.arrayBuffer(),
    getParam: (key) => {
      return useProjectStore.getState().project?.state.parameters[pluginId]?.[key];
    },
    setParam: (key, value) => {
      useProjectStore.setState((s) => {
        if (!s.project) return s;
        return {
          project: {
            ...s.project,
            state: {
              ...s.project.state,
              parameters: {
                ...s.project.state.parameters,
                [pluginId]: {
                  ...s.project.state.parameters[pluginId],
                  [key]: value,
                },
              },
            },
          },
        };
      });
      // Plugin-side param writes must mark the project dirty, otherwise
      // autosave never persists them.
      useProjectStore.getState().setDirty(true);
    },
    // Full self-reload: unload → fresh builtin instance → reactivate. Lets a
    // plugin recover from a stuck worker or a missed host capability (e.g. a
    // 3D container mounted before the plugin declared renderToScene).
    reload: async () => {
      await usePluginStore.getState().reload(pluginId);
    },
  };
}

function createContext(pluginId: string): PluginRenderContext {
  // Only materialize the WebGL scene for plugins that declare 3D rendering
  // (renderToScene); 2D plugins must not pay for a WebGL context.
  const entry = usePluginStore.getState().registry.find((e) => e.id === pluginId);
  const three = entry?.plugin?.renderToScene ? hostContainers?.getThree?.() : undefined;
  if (hostContainers) {
    return {
      container: {
        // Host-side invariant, enforced ONCE here at the boundary: a plugin
        // that is not the active one must be physically unable to paint into
        // the shared canvas. `canvas2d` is therefore a live getter, not a
        // captured element — for a background plugin it resolves to undefined,
        // which turns every draw call into a no-op via the plugins' existing
        // `if (!canvas) return` idiom. Per-call-site `isActive` guards inside
        // plugins remain only as defense in depth (they skip pointless work,
        // they are no longer load-bearing for correctness).
        get canvas2d() {
          const state = usePluginStore.getState();
          return state.activeId === pluginId || activatingIds.has(pluginId)
            ? hostContainers!.canvas2d
            : undefined;
        },
        dom: hostContainers.dom,
        three,
        reportDataScale: (n) => hostContainers!.reportDataScale(n),
      },
      api: buildPluginApi(pluginId),
    };
  }
  const canvas2d = document.createElement('canvas');
  const dom = document.createElement('div');
  return {
    container: {
      canvas2d,
      dom,
      three,
      reportDataScale: (n) => useAppStore.getState().setDataScale(n),
    },
    api: buildPluginApi(pluginId),
  };
}

/**
 * Tear down whatever plugin is currently active.
 *
 * Runs *inside* the lifecycle chain (never concurrently with an activate).
 * Reads the active id at execution time, so a deactivate enqueued while an
 * activation was still in flight cleans up whichever plugin actually won.
 */
async function deactivateCurrentPlugin(): Promise<void> {
  const { activeId, registry } = usePluginStore.getState();
  if (!activeId) return;
  const entry = registry.find((e) => e.id === activeId);
  if (entry?.plugin) {
    try {
      await entry.plugin.deactivate?.();
    } catch (err) {
      logger.error('plugin', 'plugin deactivate failed', { id: activeId }, err);
    }
  }
  // Only clear the active plugin's own subscriptions.
  for (const sub of paramSubscriptions.get(activeId) ?? []) sub.unsubscribe();
  paramSubscriptions.delete(activeId);
  lastParams.delete(activeId);
  // If the deactivated plugin owned the in-flight computation, release the
  // global busy state: its background completion can no longer reset the
  // host status (api.setStatus only forwards for the visible/owning plugin),
  // so the host would otherwise stay stuck on "computing" forever.
  if (usePluginStore.getState().computingId === activeId) {
    const app = useAppStore.getState();
    if (app.status === 'computing' || app.status === 'loading') app.setStatus('ready');
    usePluginStore.setState({ computingId: null, canCancelActive: false });
  }
  // Hide the 3D surface whenever no 3D plugin is active, so its
  // coordinate system never lingers over the 2D viewport.
  hostContainers?.setThreeVisible?.(false);
  hostContainers?.clearCanvas2d?.();
  usePluginStore.setState((s) => ({
    activeId: null,
    registry: s.registry.map((e) => (e.id === activeId ? { ...e, active: false } : e)),
  }));
}

export const usePluginStore = create<PluginStore>((set, get) => ({
  registry: [],
  activeId: null,
  pendingActivationId: null,
  computingId: null,
  canCancelActive: false,
  loadingIds: [],
  initialized: false,
  runHistory: [],
  setDirty: (dirty) => useProjectStore.getState().setDirty(dirty),

  load: async (plugin) => {
    const id = plugin.manifest.id;
    if (get().isLoaded(id)) return;
    // `loadingIds` doubles as the in-flight guard. Checking only `isLoaded`
    // let two synchronous callers both pass (the entry is only added to the
    // registry after `init` resolves), which ran `init` twice on one plugin.
    if (get().loadingIds.includes(id)) return;
    set((s) => ({ loadingIds: [...s.loadingIds, id] }));
    try {
      // A minimal/corrupt third-party plugin may omit the lifecycle methods.
      // Treat init/getSupportedFormats as optional so a bad package degrades
      // gracefully instead of surfacing a scary "plugin crashed" banner.
      if (typeof plugin.getParams !== 'function') {
        logger.warn('plugin', 'plugin missing getParams()', { id });
      }
      // Many plugins publish their default metrics from init(); that is a
      // machine-driven preview, not a user run — keep it out of the timeline.
      await withAuditSuppressed(async () => {
        await plugin.init?.(buildPluginApi(id));
      });
      // Sandboxed (.cspkg) plugins expose setLocale so locale pushes can
      // reach their worker; register it so the global listener can reach it.
      const updater = (plugin as unknown as { setLocale?: (l: string) => void }).setLocale;
      if (updater) sandboxLocaleUpdaters.set(id, updater);
      const formats =
        (await plugin.getSupportedFormats?.()) ?? plugin.manifest.formats ?? [];
      const locale = getLocale();
      const nameI18n = plugin.manifest.nameI18n;
      const descriptionI18n = plugin.manifest.descriptionI18n;
      const entry: PluginRegistryEntry = {
        id,
        name: nameI18n?.[locale] ?? plugin.manifest.name,
        version: plugin.manifest.version,
        author: plugin.manifest.author,
        description: descriptionI18n?.[locale] ?? plugin.manifest.description,
        icon: plugin.manifest.icon,
        nameI18n,
        descriptionI18n,
        loaded: true,
        active: false,
        formats,
        domains: plugin.manifest.domains,
        plugin,
      };
      set((s) => ({ registry: [...s.registry.filter((e) => e.id !== id), entry] }));
      // v2.8 R1.1: manifest-declared handoff facets become capability
      // descriptors automatically — no plugin-specific host glue.
      registerPluginCapabilities([{
        id,
        name: entry.name,
        icon: entry.icon,
        accepts: plugin.manifest.accepts,
        emits: plugin.manifest.emits,
      }]);
      logger.info('plugin', 'plugin loaded', { id, version: plugin.manifest.version });
    } catch (err) {
      logger.error('plugin', 'plugin load failed', { id }, err);
      useAppStore.getState().setError(`plugin:${id}`);
    } finally {
      set((s) => ({ loadingIds: s.loadingIds.filter((x) => x !== id) }));
    }
  },

  unload: async (id) => {
    // Supersede an in-flight activation of this (or any) plugin: its tail
    // must not publish activeId/subscriptions after the registry entry is
    // removed. Everything still serializes through the lifecycle chain.
    activationGen += 1;
    await enqueueLifecycle(async () => {
      const entry = usePluginStore.getState().registry.find((e) => e.id === id);
      if (!entry?.plugin) return;
      // Unloading the *active* plugin used to skip `deactivate()` entirely, so
      // a 3-D plugin's scene stayed visible over an empty viewport and any
      // animation loop it started in `activate()` kept running.
      if (usePluginStore.getState().activeId === id) {
        await deactivateCurrentPlugin();
      }
      try {
        await entry.plugin.destroy?.();
      } catch (err) {
        logger.error('plugin', 'plugin destroy failed', { id }, err);
      }
      // Drop the plugin's intermediate-result cache; without this every
      // unloaded plugin's scratch space lived until the page was reloaded.
      disposePluginCache(id);
      sandboxLocaleUpdaters.delete(id);
      // Only unsubscribe this plugin's own handlers. Previously every unload
      // cleared the shared list, silently breaking the active plugin's param
      // subscription when some other plugin was unloaded.
      for (const sub of paramSubscriptions.get(id) ?? []) sub.unsubscribe();
      paramSubscriptions.delete(id);
      lastParams.delete(id);
      for (const unsub of localeSubscriptions.get(id) ?? []) unsub();
      localeSubscriptions.delete(id);
      // Release the plugin's cancel handlers and, if it owned the in-flight
      // computation, the busy attribution — an unloaded plugin can never
      // complete its compute, so the host must not stay stuck on "computing".
      cancelHandlers.delete(id);
      if (usePluginStore.getState().computingId === id) {
        const app = useAppStore.getState();
        if (app.status === 'computing' || app.status === 'loading') app.setStatus('ready');
        usePluginStore.setState({ computingId: null, canCancelActive: false });
      }
      unregisterPluginCapabilities([id]);
      set((s) => ({
        registry: s.registry.filter((e) => e.id !== id),
        activeId: s.activeId === id ? null : s.activeId,
      }));
    });
  },

  reload: async (id) => {
    await get().unload(id);
    const builtin = findBuiltin(id);
    if (!builtin) {
      logger.warn('plugin', 'reload skipped — not a builtin plugin', { id });
      return;
    }
    const plugin = await builtin.load();
    await get().load(plugin);
    await get().activate(id);
  },

  activate: async (id) => {
    const entry = get().registry.find((e) => e.id === id);
    const plugin = entry?.plugin;
    if (!plugin) {
      logger.warn('plugin', 'cannot activate unloaded plugin', { id });
      return;
    }
    // Claim the transition synchronously — before any await. A suite tab's
    // deactivation may still be queued from an earlier lazy import; bumping
    // the generation here lets this explicit click win instead of being
    // superseded by that older transition. The pending id is also read by
    // appStore so its canvas auto-restore cannot overwrite this choice.
    activationGen += 1;
    const gen = activationGen;
    set({ pendingActivationId: id });
    const clearPending = () => {
      if (get().pendingActivationId === id) set({ pendingActivationId: null });
    };
    // `activeId` alone is not proof the plugin is still live: a deactivation
    // interrupted before it cleared the registry flag can leave a stale id.
    // Only a matching `active` entry makes a re-click a genuine no-op.
    const isLive = () =>
      get().activeId === id && get().registry.some((e) => e.id === id && e.active);
    if (isLive()) {
      // Already active, but a queued deactivate may still be waiting: the
      // generation bump above invalidated it, so simply settle the claim.
      clearPending();
      return;
    }
    // Every checkpoint below bails when a newer transition (another activate,
    // a deactivate from mode switching, an unload) bumped the generation, so
    // an RPC that resolves late can never publish a superseded activeId.
    const run = async () => {
      try {
        if (gen !== activationGen) return;
        if (isLive()) return;
        await deactivateCurrentPlugin();
        if (gen !== activationGen) return;
        // Mid-activation window: open the canvas gate for this plugin across
        // createContext → activate() → render() → param restore, because
        // `activeId` is published only at the very end of runActivation. The
        // window must always close (finally) — a leaked id would let a
        // background plugin paint into the shared canvas forever.
        activatingIds.add(id);
        try {
          await runActivation();
        } finally {
          activatingIds.delete(id);
        }
      } finally {
        // The claim must be released on every exit, including a superseded
        // attempt that returns at one of the generation checkpoints.
        clearPending();
      }
    };

    const runActivation = async () => {
      // Once plugin.activate() has resolved, the plugin owns live resources
      // (RAF loops, canvas listeners, 3-D surfaces). If this attempt is
      // superseded *after* that point, the queued newer transition cannot
      // tear them down (activeId was never published), so we must compensate
      // with an explicit deactivate() here.
      let acquired = false;
      const bailIfStale = async (): Promise<boolean> => {
        if (gen === activationGen) return false;
        if (acquired) {
          try {
            await plugin.deactivate?.();
          } catch (err) {
            logger.warn('plugin', 'compensating deactivate failed', { id }, err);
          }
          hostContainers?.setThreeVisible?.(false);
          hostContainers?.clearCanvas2d?.();
        }
        return true;
      };
      try {
        // Surface visibility is a host concern, decided here centrally: a 3D
        // coordinate system must never bleed into a 2D viewport and vice
        // versa. Only plugins that declare renderToScene get the 3D surface.
        const is3D = typeof plugin.renderToScene === 'function';
        if (is3D) {
          // B1: three is a lazy chunk — materialize the WebGL scene *before*
          // building the render context so ctx.container.three is populated.
          await hostContainers?.ensureThree?.();
          if (gen !== activationGen) return;
        }
        const ctx = createContext(id);
        if (is3D) {
          hostContainers?.setThreeVisible?.(true);
          // Clear any stale 2D frame that would otherwise cover the scene.
          hostContainers?.clearCanvas2d?.();
        } else {
          hostContainers?.setThreeVisible?.(false);
        }
        await plugin.activate?.(ctx);
        acquired = true;
        if (await bailIfStale()) return;
        await plugin.render?.(ctx.container);
      } catch (err) {
        logger.error('plugin', 'plugin activate failed', { id }, err);
        useAppStore.getState().setError(`plugin:${id}`);
        return;
      }
      if (await bailIfStale()) return;
      // The plugin may have been unloaded while its activate RPC was in
      // flight — never re-publish it or subscribe on a dead registry entry.
      if (!usePluginStore.getState().registry.some((e) => e.id === id)) return;
      // Restore persisted params for this plugin from the current project so
      // re-activating a previously-inactive plugin picks up its stored values.
      // `updateParams` may be async (sandboxed plugins answer over RPC) — an
      // unchecked rejection here surfaced as an unhandled promise rejection.
      const stored = useProjectStore.getState().project?.state.parameters[id];
      if (stored && Object.keys(stored).length > 0) {
        try {
          assertPluginParamUnits((await plugin.getParams?.()) ?? [], stored);
          await plugin.updateParams?.(stored);
        } catch (err) {
          logger.warn('plugin', 'failed to restore params', { id }, err);
          useAppStore.getState().notify('error', err instanceof Error ? err.message : String(err));
        }
      }
      if (await bailIfStale()) return;
      if (!usePluginStore.getState().registry.some((e) => e.id === id)) return;
      // receive parameter updates
      const sub = on(`plugin:${id}:params`, (params: Record<string, unknown>) => {
        // Merge into the pending payload: single-key emits ({key: value})
        // accumulate so a drag that changes several keys while an update is
        // in flight is applied as ONE consistent state, newest value wins.
        const merged = { ...(pendingParamUpdates.get(id) ?? {}), ...params };
        pendingParamUpdates.set(id, merged);
        flushParamUpdates(id, plugin);
      });
      const existing = paramSubscriptions.get(id) ?? [];
      paramSubscriptions.set(id, [...existing, sub]);
      set((s) => ({
        activeId: id,
        registry: s.registry.map((e) => (e.id === id ? { ...e, active: true } : e)),
      }));
      // An explicit switch is the new canvas-tab restore target, so a later
      // suite visit brings this plugin back rather than an older one.
      useAppStore.setState({ lastActivePluginId: id });
      // Persist the switch into the project snapshot immediately (debounced via
      // setDirty). The previous code relied on the next *edit* to save the
      // active plugin — a plain activation+refresh therefore dropped the plugin
      // selection and restored back to "尚未激活插件".
      useProjectStore.getState().setActivePlugin(id);
      // Opening a plugin should surface its parameter panel: the right panel
      // may still be collapsed from a previous session or plugin.
      useAppStore.getState().setRightPanelOpen(true);
      // notify host to render params into right panel
      try {
        const params = await plugin.getParams();
        if (gen !== activationGen) return;
        emit('host:params:changed', { pluginId: id, params });
      } catch (err) {
        // A rejecting getParams() used to reject the whole lifecycle chain and
        // every caller awaiting it, leaving an inconsistent activeId.
        logger.warn('plugin', 'getParams failed', { id }, err);
      }
    };
    await enqueueLifecycle(run);
  },

  deactivate: async () => {
    restoreGen += 1;
    // Joining the same lifecycle chain as activate (rather than acting
    // immediately on the current snapshot) closes the window in which an
    // activate() still awaiting its RPCs would finish afterwards and
    // re-publish activeId — previously the plugin kept animating on detached
    // DOM after a mode switch and could never be re-activated.
    const gen = ++activationGen;
    await enqueueLifecycle(async () => {
      if (gen !== activationGen) return;
      await deactivateCurrentPlugin();
    });
  },

  isLoaded: (id) => get().registry.some((e) => e.id === id && e.loaded),
  getActive: () => {
    const id = get().activeId;
    return get().registry.find((e) => e.id === id)?.plugin ?? null;
  },
  getAllParams: async () => {
    const params: Record<string, Record<string, unknown>> = {};
    for (const entry of get().registry) {
      // One misbehaving plugin must not abort the whole snapshot: this runs
      // on every project save, so a throwing `getParams` previously made the
      // project unsaveable with no indication of which plugin was at fault.
      let defs: Awaited<ReturnType<Plugin['getParams']>> = [];
      try {
        defs = (await entry.plugin?.getParams()) ?? [];
      } catch (err) {
        logger.warn('plugin', 'getParams failed during snapshot', { id: entry.id }, err);
        continue;
      }
      const values: Record<string, unknown> = {};
      for (const def of defs) {
        const value = 'value' in def ? def.value : null;
        values[def.key] = value;
      }
      params[entry.id] = values;
    }
    return params;
  },

  restoreState: async (projectState) => {
    const gen = ++restoreGen;
    // Stop an activation belonging to the previous restoration immediately.
    activationGen += 1;
    const isCurrent = () => gen === restoreGen;
    const activeId = projectState?.state?.activePlugin ?? null;
    const params = projectState?.state?.parameters ?? {};
    // Start the catalogue load at restore entry, but don't await it yet: the
    // priority plugin activates in parallel. Awaiting later keeps this promise
    // meaningful for callers that need a fully settled restore, while the
    // workbench caller (which does not await) still paints immediately.
    const builtinsLoading = get().ensureBuiltinsLoaded();
    void builtinsLoading.catch((err) =>
      logger.warn('plugin', 'builtin catalogue load failed', err),
    );
    try {
      // FAST PATH — the canvas no longer waits for the whole sidebar
      // catalogue. Warm all modules in parallel, register ONLY the last-used
      // plugin, and activate it so the figure paints immediately. The rest of
      // the list is filled in the background below.
      if (activeId) {
        await get().activatePriorityPlugin(activeId);
      }
      if (!isCurrent()) return;
      // Await activation BEFORE pushing stored params. The previous code
      // fired `void activate()` then emitted immediately — the emit ran
      // before activate() registered its param subscription, so restored
      // values for the active plugin were broadcast into the void.
      if (activeId && get().isLoaded(activeId)) {
        // render() during activation republishes stored metrics as well.
        await withAuditSuppressed(async () => {
          await get().activate(activeId);
        });
      } else {
        // Do not call public deactivate(): that would invalidate this restore.
        await enqueueLifecycle(async () => {
          if (isCurrent()) await deactivateCurrentPlugin();
        });
      }
      if (!isCurrent()) return;
      // Fill in the remaining built-ins for the sidebar. The workbench caller
      // does not await restoreState(), so the canvas is already interactive;
      // awaiting here only keeps THIS promise meaningful for callers that do
      // need the catalogue and parameter replay to have fully settled.
      // Non-active plugins' stored params can only be replayed once they are
      // registered, so chain that work onto the catalogue load. The active
      // plugin's params were already restored inside activate() above.
      await builtinsLoading;
      if (!isCurrent()) return;
      // Apply stored params directly to every loaded plugin rather than via
      // the bus: non-active plugins have no subscription to receive them.
      // A plugin RPC already in flight cannot be undone. Serialize parameter
      // writes with lifecycle transitions so a newer restore applies last.
      await enqueueLifecycle(async () => {
        await withAuditSuppressed(async () => {
          for (const [pluginId, values] of Object.entries(params)) {
            if (!isCurrent()) return;
            if (!values || Object.keys(values).length === 0) continue;
            const entry = get().registry.find((e) => e.id === pluginId);
            try {
              // updateParams() usually calls setScienceOutputs() — replaying
              // stored defaults must not mint a fresh research result.
              await entry?.plugin?.updateParams?.(values);
            } catch (err) {
              logger.warn('plugin', 'failed to restore params', { id: pluginId }, err);
            }
          }
          // Only now is the project fully restored for plugins.
          if (isCurrent()) get().notifyProjectLifecycle('load');
        });
      });
    } catch (err) {
      logger.error('plugin', 'restoreState failed', err);
    }
  },

  activatePriorityPlugin: async (id) => {
    if (get().isLoaded(id)) return true;
    try {
      // Load ONLY this one module — the canvas must not wait for the parallel
      // warm of the whole catalogue. The full registration later skips this
      // id via its isLoaded() guard, so the extra instance is simply dropped.
      const { BUILTIN_PLUGINS } = await import('@/core/plugin-host/pack-registry');
      const info = BUILTIN_PLUGINS.find((p) => p.manifest.id === id);
      const plugin: Plugin | null | undefined = info ? await info.load() : undefined;
      if (!plugin) return false;
      await get().load(plugin);
      // load() may be a no-op if a concurrent full registration already
      // claimed this id (its loadingIds guard). Wait briefly for that other
      // path to finish publishing the entry before deciding the canvas can't
      // activate — otherwise a fast restore could miss a plugin that is
      // milliseconds from appearing in the registry.
      if (get().isLoaded(id)) return true;
      for (let i = 0; i < 30 && !get().isLoaded(id); i++) {
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
      }
      return get().isLoaded(id);
    } catch (err) {
      logger.warn('plugin', 'failed to preload priority builtin', { id }, err);
      return false;
    }
  },

  ensureBuiltinsLoaded: async () => {
    // Caching the in-flight promise (instead of only an `initialized` flag)
    // makes concurrent callers await the same load: previously the flag was
    // set before the first `await`, so a second caller returned immediately
    // with a half-populated registry and silently skipped the built-ins.
    if (builtinsPromise) return builtinsPromise;
    builtinsPromise = (async () => {
      try {
        const warmed = await warmBuiltins();
        // Register in declared order (list order is UI order). Yield one frame
        // per BATCH so the browser paints and the sidebar fills progressively,
        // without spending one frame per plugin (~156 frames ≈ 2.6 s before).
        // A batch of 8 keeps registration responsive but drops the cost to a
        // couple of dozen frames. `document.hidden` falls back to a macrotask
        // (rAF never fires in a hidden tab).
        const BATCH = 8;
        const paint = () =>
          new Promise<void>((resolve) => {
            if (typeof document !== 'undefined' && document.hidden) {
              setTimeout(resolve, 0);
              return;
            }
            requestAnimationFrame(() => resolve());
          });
        let sincePaint = 0;
        for (const plugin of warmed) {
          if (!plugin) continue; // module failed to load — skip, stay degraded
          if (get().isLoaded(plugin.manifest.id)) continue; // priority path already did it
          try {
            await get().load(plugin);
          } catch (err) {
            logger.warn('plugin', 'failed to register builtin', { id: plugin.manifest.id }, err);
          }
          if (++sincePaint >= BATCH) {
            sincePaint = 0;
            await paint();
          }
        }
        // Mark ready only once the registry is actually populated.
        set({ initialized: true });
      } catch (err) {
        logger.error('plugin', 'failed to resolve builtin plugins', err);
        // Release the cached promise so a later call retries instead of the
        // registry staying permanently empty for the rest of the session.
        builtinsPromise = null;
      }
    })();
    return builtinsPromise;
  },

  getFormats: () =>
    get().registry.map((e) => ({ pluginId: e.id, formats: e.formats })),

  setInitialized: () => set({ initialized: true }),

  beginRun: (input) => {
    runSeq += 1;
    const entry = usePluginStore.getState().registry.find((e) => e.id === input.pluginId);
    const record: PluginRunRecord = {
      id: `run-${runSeq}`,
      pluginId: input.pluginId,
      pluginVersion: entry?.version,
      kind: input.kind,
      label: input.label,
      startedAt: Date.now(),
      detail: input.detail,
    };
    set((s) => ({
      // Bounded history: a long session must not grow the array unboundedly.
      runHistory: [...s.runHistory.slice(-(RUN_HISTORY_CAP - 1)), record],
    }));
    return record.id;
  },

  finishRun: (id, ok, error) => {
    set((s) => ({
      runHistory: s.runHistory.map((r) => {
        if (r.id !== id) return r;
        const endedAt = Date.now();
        return {
          ...r,
          endedAt,
          durationMs: endedAt - r.startedAt,
          ok,
          error: ok ? undefined : error,
        };
      }),
    }));
  },

  cancelActiveTask: () => {
    const { activeId } = get();
    if (activeId) {
      for (const handler of cancelHandlers.get(activeId) ?? []) {
        // One misbehaving plugin must not abort the fan-out to the others.
        try {
          handler();
        } catch (err) {
          logger.warn('plugin', 'cancel handler failed', { id: activeId }, err);
        }
      }
    }
    // Block-run mode still listens for the broadcast.
    emit('host:cancel-task', {});
    // A plugin that ignores cancellation must not leave the host stuck on
    // "computing"/"loading" — reset it (same semantics as the api's
    // setStatus, which syncs useAppStore) and release the compute attribution.
    const status = useAppStore.getState().status;
    if (status === 'computing' || status === 'loading') {
      useAppStore.getState().setStatus('ready');
      usePluginStore.setState({ computingId: null, canCancelActive: false });
    }
  },

  exportParameterSnapshot: async () => {
    // Live values from the plugin instances: project state only holds what
    // the last save happened to capture, which is not what a run actually
    // used. `getAllParams` already skips plugins whose getParams() throws.
    const values = await get().getAllParams();
    const plugins: ParameterSnapshot['plugins'] = {};
    for (const entry of get().registry) {
      plugins[entry.id] = { version: entry.version, params: values[entry.id] ?? {} };
    }
    return { generatedAt: new Date().toISOString(), plugins };
  },

  exportDiagnostics: async () => {
    const snapshot = await get().exportParameterSnapshot();
    return JSON.stringify(
      {
        generatedAt: snapshot.generatedAt,
        plugins: get().registry.map((e) => ({ id: e.id, version: e.version, active: e.active })),
        parameters: snapshot.plugins,
        runs: get().runHistory,
        logs: logger.entries(),
      },
      null,
      2,
    );
  },

  notifyProjectLifecycle: (phase) => {
    const method = phase === 'save' ? 'onProjectSave' : 'onProjectLoad';
    for (const entry of get().registry) {
      const hook = entry.plugin?.[method];
      if (typeof hook !== 'function') continue;
      // Best-effort: a plugin failing to react must never abort the save or
      // the load that triggered it.
      void Promise.resolve()
        .then(() => (hook as () => unknown).call(entry.plugin))
        .catch((err: unknown) => logger.warn('plugin', `${method} failed`, { id: entry.id }, err));
    }
  },
}));

/**
 * Run an action as a tracked experiment step.
 *
 * Wraps the host's data-import path so every import is recorded with its
 * plugin version, byte count, duration and outcome — and so a throwing
 * `loadData()` reports to the user instead of surfacing as an unhandled
 * rejection inside a React event handler.
 */
export async function runTracked<T>(
  input: BeginRunInput,
  action: () => Promise<T>,
): Promise<T> {
  const store = usePluginStore.getState();
  const runId = store.beginRun(input);
  try {
    const value = await action();
    usePluginStore.getState().finishRun(runId, true);
    return value;
  } catch (err) {
    usePluginStore.getState().finishRun(runId, false, err instanceof Error ? err.message : String(err));
    throw err;
  }
}

/**
 * Ask the host UI to re-read a plugin's parameter definitions.
 *
 * `loadData()` routinely discovers options that did not exist before the
 * import — a GeoJSON file contributes the numeric property list behind the
 * choropleth selector, a network file changes the achievable node count.
 * The param panel only refreshes on `plugin:<id>:defs`, which used to fire
 * solely when the *user* edited a control, so freshly-imported options
 * stayed invisible until an unrelated edit happened to poke it (the classic
 * "the property only shows up after I switch the projection" report).
 */
export function refreshParamDefs(pluginId: string): void {
  emit(`plugin:${pluginId}:defs`, undefined);
}

export function pluginName(id: string): string {
  const entry = usePluginStore.getState().registry.find((e) => e.id === id);
  return entry?.name ?? id;
}

export { buildPluginApi };
export type { PluginManifest };
