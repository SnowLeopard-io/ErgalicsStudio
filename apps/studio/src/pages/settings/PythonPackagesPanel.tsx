import { Button, Input } from '@ergalics/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useT, type TranslationKey } from '@/i18n';
import { useAppStore } from '@/stores/appStore';
import { Modal } from '@/components/Modal';
import {
  VENDORED_PYTHON_PACKAGES,
  getPinnedPythonPackageEntries,
  parsePackageSpec,
  upsertPinnedPythonPackages,
  removePinnedPythonPackage,
  subscribePinnedPythonPackages,
  type PinnedPythonPackage,
} from '@/core/pyodide/python-packages';
import {
  abortPythonBoot,
  installPythonPackages,
  isPythonRuntimeWarm,
  listPythonPackages,
  warmPythonRuntime,
} from '@/core/pyodide/code-runtime';
import { usePythonRuntimeStatus } from '@/core/pyodide/runtime-status';
import { UNSUPPORTED_STDLIB_PREFIX } from '@/core/pyodide/pyodide-error';

interface LoadedPackage {
  name: string;
  version: string;
}

const BOOT_TIMEOUT_MS = 90_000;

type Translator = (key: TranslationKey, params?: Record<string, string | number>) => string;

/** Turn worker install errors into short, actionable messages (no tracebacks). */
function describeInstallError(error: string, name: string, tr: Translator): string {
  if (error.startsWith(UNSUPPORTED_STDLIB_PREFIX)) {
    return tr('store2.py_err_unsupported', {
      name: error.slice(UNSUPPORTED_STDLIB_PREFIX.length).trim(),
    });
  }
  if (/can't fetch metadata for|could not find a package named|no matching distribution/i.test(error)) {
    return tr('store2.py_err_not_found', { name });
  }
  return tr('store2.py_err_generic', { detail: error });
}

/**
 * Settings → Python 环境。
 *
 * Two lists: the pinned set (persisted, restored at every interpreter boot)
 * and what the live interpreter currently holds in memory. Pyodide cannot
 * unload a wheel from a running interpreter, so uninstalling drops the pin
 * and takes effect at the next restart.
 *
 * Both vendored wheels (offline) and arbitrary PyPI specs (micropip, pure
 * Python / WASM wheels only) can be installed.
 */
export default function PythonPackagesPanel() {
  const t = useT();
  const notify = useAppStore((s) => s.notify);
  const [pinned, setPinned] = useState<PinnedPythonPackage[]>(() => getPinnedPythonPackageEntries());
  const [loaded, setLoaded] = useState<LoadedPackage[] | null>(null);
  const [spec, setSpec] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [restartOpen, setRestartOpen] = useState(false);
  /** True once the user cancelled the boot — its `false` result must not be
   *  reported as a startup failure. */
  const cancelledRef = useRef(false);
  /**
   * The shared boot signal. The interpreter may be booting in another
   * surface (code editor, terminal, a plugin) and it may already be warm
   * when this panel mounts — without subscribing, the table only appeared
   * after a manual page refresh.
   */
  const phase = usePythonRuntimeStatus((s) => s.phase);

  const refresh = useCallback(async () => {
    if (!isPythonRuntimeWarm()) {
      setLoaded(null);
      return;
    }
    const result = await listPythonPackages();
    setLoaded(
      result.ok
        ? Object.entries(result.packages)
            .map(([name, version]) => ({ name, version }))
            .sort((a, b) => a.name.localeCompare(b.name))
        : null,
    );
  }, []);

  // Re-read whenever the runtime changes state (booting → ready, restart,
  // failure). A boot in flight resolves here, so the table fills itself in
  // as soon as the interpreter is up — no refresh, no second click.
  useEffect(() => {
    void refresh();
  }, [phase, refresh]);

  // A `pip install` in the terminal (or a boot restore) updates the pinned
  // list and the live interpreter without remounting this panel. Subscribe so
  // both tables stay in sync across surfaces.
  useEffect(() => subscribePinnedPythonPackages(() => {
    setPinned(getPinnedPythonPackageEntries());
    void refresh();
  }), [refresh]);

  const boot = async () => {
    cancelledRef.current = false;
    setBusy(true);
    try {
      const ok = await Promise.race([
        warmPythonRuntime(),
        new Promise<false>((resolve) => setTimeout(() => resolve(false), BOOT_TIMEOUT_MS)),
      ]);
      if (cancelledRef.current) return;
      if (ok) {
        notify('success', t('store2.py_boot_ok'));
        await refresh();
      } else {
        notify('error', t('store2.py_boot_failed'));
      }
    } catch (err) {
      if (!cancelledRef.current) notify('error', err instanceof Error ? err.message : String(err));
    } finally {
      if (!cancelledRef.current) setBusy(false);
    }
  };

  /** Escape hatch while booting: never leave the panel locked behind a
   *  spinner — abort the worker and hand control straight back. */
  const cancelBoot = () => {
    cancelledRef.current = true;
    abortPythonBoot();
    setBusy(false);
    notify('info', t('store2.py_boot_cancelled'));
  };

  const doInstall = async () => {
    const raw = spec.trim();
    if (!raw) return;
    const parsed = parsePackageSpec(raw);
    if (!parsed) {
      notify('error', t('store2.py_invalid_spec'));
      return;
    }
    setBusy(true);
    try {
      const result = await installPythonPackages([parsed.spec]);
      if (result.ok) {
        setPinned(upsertPinnedPythonPackages([parsed], result.versions));
        setSpec('');
        notify('success', t('store2.py_installed', { name: parsed.name }));
        await refresh();
      } else {
        notify('error', describeInstallError(result.error || t('store2.py_install_failed'), parsed.name, t));
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const doUnpin = (name: string) => {
    removePinnedPythonPackage(name);
    setPinned(getPinnedPythonPackageEntries());
    notify('info', t('store2.py_unpinned', { name }));
  };

  const doRestart = async () => {
    setRestartOpen(false);
    setBusy(true);
    try {
      await warmPythonRuntime({ restart: true });
      notify('success', t('store2.py_restarted'));
      await refresh();
    } catch {
      notify('error', t('store2.py_restart_failed'));
    } finally {
      setBusy(false);
    }
  };

  const pinnedNames = new Set(pinned.map((p) => p.name));
  const loadedNames = new Set((loaded ?? []).map((p) => p.name));
  const loadedVersion = (name: string): string =>
    loaded?.find((p) => p.name === name)?.version ?? '';
  // Packages the live interpreter still holds although they are no longer
  // pinned/restored at boot. A restart is the only way to unload a wheel, so
  // this is what enables the restart button (auto-imported packages qualify
  // too — restarting frees them and is never wrong).
  const pendingRemoval = (loaded ?? []).filter(
    (p) => p.name !== 'numpy' && !pinnedNames.has(p.name),
  );
  /** A boot is in flight — ours or one started by another surface. */
  const booting = busy || phase === 'loading';

  return (
    <section className="card settings-section python-packages">
      <h2 className="settings-section-title">{t('store2.py_title')}</h2>
      <p className="settings-hint">{t('store2.py_intro')}</p>

      {/* 已安装（持久） */}
      <div className="py-block">
        <div className="py-block-head">
          <span className="settings-label">{t('store2.py_installed_title')}</span>
          <span className="settings-hint">{t('store2.py_installed_hint')}</span>
        </div>
        {pinned.length === 0 ? (
          <p className="settings-hint">{t('store2.py_installed_empty')}</p>
        ) : (
          <table className="sweep-table">
            <thead>
              <tr>
                <th>{t('store2.py_col_name')}</th>
                <th>{t('store2.py_col_version')}</th>
                <th>{t('store2.py_col_source')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {pinned.map((p) => (
                <tr key={p.name}>
                  <td className="py-name">
                    {p.name}
                    {p.spec !== p.name && (
                      <span className="settings-hint"> {p.spec}</span>
                    )}
                    {/* The boot installs pinned wheels before announcing
                        "ready", so once the list is loaded a missing entry
                        means the install genuinely failed at boot (a failed
                        install used to be swallowed as a console warning). */}
                    {loaded !== null && !loadedNames.has(p.name) && (
                      <span className="settings-hint py-missing">{t('store2.py_missing')}</span>
                    )}
                  </td>
                  <td>{(p.version ?? loadedVersion(p.name)) || '—'}</td>
                  <td>
                    {p.source === 'vendored'
                      ? t('store2.py_src_vendored')
                      : t('store2.py_src_pypi')}
                  </td>
                  <td className="py-action">
                    <Button size="sm" onClick={() => doUnpin(p.name)}>
                      {t('store2.py_uninstall')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* 安装 */}
      <div className="settings-row">
        <label className="settings-label">{t('store2.py_install')}</label>
        <div className="py-inline">
          <Input
            className="settings-control"
            value={spec}
            onChange={(e) => setSpec(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !busy && spec.trim()) void doInstall();
            }}
            placeholder={t('store2.py_spec_placeholder')}
            aria-label={t('store2.py_install')}
          />
          <Button
            disabled={busy || !spec.trim()}
            onClick={() => void doInstall()}
          >
            {t('store2.py_install_btn')}
          </Button>
        </div>
        <p className="settings-hint">{t('store2.py_vendored_hint', { names: VENDORED_PYTHON_PACKAGES.join(', ') })}</p>
      </div>

      {/* 当前会话已加载 */}
      <div className="py-block">
        <div className="py-block-head">
          <span className="settings-label">{t('store2.py_session_title')}</span>
          {loaded === null ? (
            <div className="py-inline">
              <Button disabled={booting} onClick={() => void boot()}>
                {booting ? t('store2.py_booting') : t('store2.py_boot')}
              </Button>
              {busy && (
                <Button onClick={cancelBoot}>
                  {t('common.cancel')}
                </Button>
              )}
            </div>
          ) : pendingRemoval.length > 0 ? (
            <Button disabled={busy} onClick={() => setRestartOpen(true)}>
              {t('store2.py_restart')}
            </Button>
          ) : null}
        </div>

        {loaded === null ? (
          <p className="settings-hint">
            {booting ? t('store2.py_session_loading') : t('store2.py_session_hint')}
          </p>
        ) : loaded.length === 0 ? (
          <p className="settings-hint">{t('store2.py_none')}</p>
        ) : (
          <table className="sweep-table">
            <thead>
              <tr>
                <th>{t('store2.py_col_name')}</th>
                <th>{t('store2.py_col_version')}</th>
                <th>{t('store2.py_col_source')}</th>
              </tr>
            </thead>
            <tbody>
              {loaded.map((p) => (
                <tr key={p.name}>
                  <td className="py-name">{p.name}</td>
                  <td>{p.version}</td>
                  <td>
                    {p.name === 'numpy'
                      ? t('store2.py_src_core')
                      : pinnedNames.has(p.name)
                        ? t('store2.py_src_pinned')
                        : t('store2.py_src_auto')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <p className="settings-hint">{t('store2.py_cache_note')}</p>

      <Modal
        open={restartOpen}
        onClose={() => setRestartOpen(false)}
        title={t('store2.py_restart')}
        width={420}
        footer={
          <>
            <Button onClick={() => setRestartOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={() => void doRestart()}>
              {t('common.confirm')}
            </Button>
          </>
        }
      >
        <p>{t('store2.py_restart_confirm')}</p>
      </Modal>
    </section>
  );
}
