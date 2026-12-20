import { Button, Checkbox, Input, NumField, Select, Slider } from '@ergalics/ui';
import { useEffect, useRef, useState } from 'react';
import { ClipboardIcon, DownloadIcon, PlayIcon, ToolIcon } from './icons';
import {
  isParamVisible,
  type ParamDefinition,
  type PluginApi,
  type NumberParam,
  type RangeParam,
  type SelectOption,
} from '@ergalics/plugin-sdk';
import { useT } from '@/i18n';
import { conversionFactor, dimsMatch, parseUnitExpr, UNIT_NAMES } from '@/core/units/quantity';
import { SEND_TO_SUITE_PREFIX } from './HandoffUI';
import { capabilityRegistry } from '@/core/capabilities/registry';

/** The injected suite buttons reuse the Figure Studio action row styling,
 *  including its leading glyph. Icons come from the capability descriptor so
 *  invoke-only suites (e.g. the FEA solver) are covered too — the legacy
 *  tool registry only lists capabilities with a UI facet. */
function suiteSendIcon(key: string) {
  if (!key.startsWith(SEND_TO_SUITE_PREFIX)) return null;
  const id = key.slice(SEND_TO_SUITE_PREFIX.length);
  const icon = capabilityRegistry.get(id)?.icon;
  return icon ? <ToolIcon kind={icon} size={14} /> : null;
}

interface ParamPanelProps {
  params: ParamDefinition[];
  api: PluginApi;
  onChange: (key: string, value: unknown) => void;
}

export function ParamPanel({ params, api, onChange }: ParamPanelProps) {
  const label = (def: ParamDefinition) =>
    def.labelI18n?.[api.locale] ?? def.label;

  // Bucket params: grouped ones (sharing a `group` id) flow side-by-side inside
  // a wrap container. Rendering keeps the param array's declared order, so each
  // group is laid out at the position of its first member (e.g. the reactant
  // slots right under the mode selector, before the action buttons).
  const visible = params.filter((def) => isParamVisible(def, params));
  const groups = new Map<string, ParamDefinition[]>();
  for (const def of visible) {
    if (!def.group) continue;
    const arr = groups.get(def.group) ?? [];
    arr.push(def);
    groups.set(def.group, arr);
  }
  const renderedGroups = new Set<string>();
  const rendered: Array<
    | { kind: 'single'; def: ParamDefinition }
    | { kind: 'group'; group: string; defs: ParamDefinition[] }
  > = [];
  for (const def of visible) {
    if (def.group) {
      if (renderedGroups.has(def.group)) continue;
      renderedGroups.add(def.group);
      rendered.push({ kind: 'group', group: def.group, defs: groups.get(def.group)! });
    } else {
      rendered.push({ kind: 'single', def });
    }
  }

  const field = (def: ParamDefinition, key: string) => (
    <div className={`field ${def.inline ? 'field-inline' : ''}`} key={key} data-control={def.type}>
      {def.type !== 'button' && def.type !== 'checkbox' && (
        <span className="field-label">{label(def)}</span>
      )}
      <Control def={def} api={api} onChange={onChange} />
      {def.hint && <span className="empty-hint">{def.hint}</span>}
    </div>
  );

  return (
    <div className="param-panel">
      {rendered.map((it) =>
        it.kind === 'single'
          ? field(it.def, it.def.key)
          : (
            <div className="param-group" key={it.group}>
              {it.defs.map((def) => field(def, def.key))}
            </div>
          ),
      )}
    </div>
  );
}

/**
 * Snap a typed number onto the declared range/step. Typed input bypasses the
 * slider's native clamping, so it must be normalised here — otherwise values
 * like 21.3 on a step-2 range would reach the plugin and be clamped there,
 * leaving the field showing a value the engine never accepted.
 */
function clampToStep(n: number, min: number, max: number, step: number): number {
  const bounded = Math.min(max, Math.max(min, n));
  if (!step || step <= 0) return bounded;
  const snapped = min + Math.round((bounded - min) / step) * step;
  // Round-trip through finite precision to drop binary-float tails (e.g. 0.795
  // becoming 0.7950000000000001). Works for any magnitude, including steps
  // written in exponent form such as 1e-6, where String(step).split('.') fails.
  const rounded = Number(snapped.toPrecision(12));
  return Math.min(max, Math.max(min, rounded));
}

/**
 * Emit at most once per animation frame. A `range` input fires `onChange` for
 * every pointer move and a number field for every keystroke; without
 * coalescing a fast drag queues dozens of plugin recomputes (the panel-level
 * merge in pluginStore prevents wrong-order application, but the work still
 * piles up). The newest value always wins; intermediate ones are dropped.
 */
function useCoalescedEmit(
  key: string,
  onChange: (key: string, value: unknown) => void,
): (value: unknown) => void {
  const latest = useRef<unknown>(null);
  const raf = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (raf.current !== null) cancelAnimationFrame(raf.current);
    },
    [],
  );
  return (value: unknown) => {
    latest.current = value;
    if (raf.current !== null) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = null;
      const v = latest.current;
      latest.current = null;
      if (v !== null) onChange(key, v);
    });
  };
}

/**
 * Range slider with an optimistic local value.
 *
 * The panel is controlled by `def.value`, which only refreshes after a full
 * plugin round-trip (`updateParams` → recompute/redraw → `getParams`). A
 * directly-controlled thumb snaps back to the stale value on every re-render
 * while a heavy plugin recomputes — it looks like the slider cannot be
 * dragged at all. Keeping the last pointer position in local state makes the
 * thumb follow the pointer immediately; the authoritative value takes over
 * once the plugin reports back.
 */
function RangeControl({
  def: rangeDef,
  api,
  onChange,
}: {
  def: ParamDefinition;
  api: PluginApi;
  onChange: (key: string, value: unknown) => void;
}) {
  const def = rangeDef as RangeParam;
  const [local, setLocal] = useState<number | null>(null);
  // `editingRef` mirrors the number field's focus WITHOUT being an effect
  // dependency: an echo arriving mid-keystroke must not clobber the draft,
  // and blurring alone (no new def.value) must not snap it back either.
  const editingRef = useRef(false);
  const emit = useCoalescedEmit(def.key, onChange);
  // Adopt the authoritative value when the plugin reports one back (it may
  // clamp the raw input, e.g. the optics focal-length range). Never while the
  // field is focused: a keystroke's round-trip used to reset `local` to the
  // stale pre-edit `def.value`, snapping both the number and the thumb back.
  useEffect(() => {
    if (editingRef.current) return;
    setLocal(Number(def.value));
  }, [def.value, def.min, def.max, def.step]);
  const value = local ?? Number(def.value);
  const commit = (n: number) => {
    const clamped = clampToStep(n, def.min, def.max, def.step);
    setLocal(clamped);
    emit(clamped);
  };
  const fraction = def.max > def.min ? Math.min(1, Math.max(0, (value - def.min) / (def.max - def.min))) : 0;
  const label = def.labelI18n?.[api.locale] ?? def.label;
  return (
    <div className="param-range">
      <Slider
        style={{ '--range-progress': `${fraction * 100}%` } as React.CSSProperties}
        aria-label={label}
        min={def.min}
        max={def.max}
        step={def.step}
        value={value}
        onChange={(e) => commit(Number(e.target.value))}
      />
      <NumField
        className="param-value"
        value={value}
        ariaLabel={label}
        onFocus={() => { editingRef.current = true; }}
        onBlur={() => { editingRef.current = false; }}
        onChange={commit}
      />
    </div>
  );
}

/** Number field with the same per-frame emit coalescing as the slider. */
function NumberControl({
  def,
  api,
  onChange,
}: {
  def: ParamDefinition;
  api: PluginApi;
  onChange: (key: string, value: unknown) => void;
}) {
  const numDef = def as NumberParam;
  const emit = useCoalescedEmit(numDef.key, onChange);
  const label = numDef.labelI18n?.[api.locale] ?? numDef.label;
  const declared = numDef.unit;
  const [unit, setUnit] = useState(declared ?? '');
  const [display, setDisplay] = useState<number | null>(null);
  useEffect(() => { setDisplay(null); }, [numDef.value]);

  // Plugins receive values in the declared unit; the dropdown only changes
  // what the scientist sees and types (R2.3).
  const toDisplay = (value: number, from: string, to: string) =>
    from && to ? value * conversionFactor(from, to) : value;
  const toDeclared = (value: number, from: string, to: string) =>
    from && to ? value * conversionFactor(from, to) : value;
  const shown = display ?? toDisplay(numDef.value, declared ?? '', unit);
  const candidates = !declared ? [] : UNIT_NAMES.filter((name) => {
    try { return dimsMatch(parseUnitExpr(name).dims, parseUnitExpr(declared).dims); }
    catch { return false; }
  });

  if (!declared) {
    return <NumField value={numDef.value} ariaLabel={label} onChange={(n) => emit(n)} />;
  }
  return (
    <span className="param-unit-input">
      <NumField
        value={shown}
        ariaLabel={label}
        onChange={(n) => { setDisplay(n); emit(toDeclared(n, unit, declared)); }}
      />
      <Select
        nativeArrow className="param-unit-select"
        value={unit}
        aria-label={`${label} unit`}
        onChange={(e) => {
          const next = e.target.value;
          setUnit(next);
          setDisplay(toDisplay(numDef.value, declared, next));
        }}
      >
        {candidates.map((name) => <option key={name} value={name}>{name}</option>)}
      </Select>
    </span>
  );
}

function Control({
  def,
  api,
  onChange,
}: {
  def: ParamDefinition;
  api: PluginApi;
  onChange: (key: string, value: unknown) => void;
}) {
  const t = useT();
  const [file, setFile] = useState<string | null>(null);

  const emit = (value: unknown) => onChange(def.key, value);

  const label = (d: ParamDefinition) => d.labelI18n?.[api.locale] ?? d.label;

  switch (def.type) {
    case 'range':
      return <RangeControl def={def} api={api} onChange={onChange} />;
    case 'select':
      return (
        <Select
          aria-label={label(def)}
          value={def.value}
          onChange={(e) => emit(e.target.value)}
        >
          {def.options.map((o: SelectOption) => (
            <option key={o.value} value={o.value}>
              {o.labelI18n?.[api.locale] ?? o.label}
            </option>
          ))}
        </Select>
      );
    case 'number':
      return <NumberControl def={def} api={api} onChange={onChange} />;
    case 'checkbox':
      return (
        <label className="param-checkbox">
          <Checkbox
            aria-label={label(def)}
            checked={def.value}
            onChange={(e) => emit(e.target.checked)}
          />
          <span className="field-label">{label(def)}</span>
        </label>
      );
    case 'text':
      return (
        <Input
          type="text"
          aria-label={label(def)}
          placeholder={def.placeholder}
          value={def.value}
          onChange={(e) => emit(e.target.value)}
        />
      );
    case 'file':
      return (
        <div className="param-file">
          <Input
            type="text"
            readOnly
            aria-label={label(def)}
            value={file ?? ''}
            placeholder={t('plugin.load')}
          />
          <Button
            size="sm"
            onClick={async () => {
              const f = await api.openFile(def.accept);
              if (f) {
                setFile(f.name);
                emit(f);
              }
            }}
          >
            {t('common.load')}
          </Button>
        </div>
      );
    case 'button':
      return (
        <Button
          data-param-key={def.key}
          variant={def.variant === 'danger' || def.variant === 'primary' ? def.variant : 'default'}
          disabled={def.disabled}
          onClick={() => emit({ action: def.action ?? def.key })}
        >
          {def.key === 'detect' && <PlayIcon size={14} />}
          {def.key === 'demo' && <ToolIcon kind="analysis" size={14} />}
          {def.key === 'benchmark' && <ClipboardIcon size={14} />}
          {def.key.startsWith('export') && <DownloadIcon size={14} />}
          {def.key === 'sendToFigure' && <ToolIcon kind="figures" size={14} />}
          {suiteSendIcon(def.key)}
          {label(def)}
        </Button>
      );
    case 'toggle':
      return (
        <Button
          data-param-key={def.key}
          fullWidth
          active={Boolean(def.value)}
          aria-pressed={Boolean(def.value)}
          variant={def.value ? 'default' : 'primary'}
          onClick={() => emit(!def.value)}
        >
          {def.value
            ? def.onLabelI18n?.[api.locale] ?? def.onLabel ?? t('common.stop')
            : def.offLabelI18n?.[api.locale] ?? def.offLabel ?? t('common.start')}
        </Button>
      );
    default:
      return null;
  }
}
