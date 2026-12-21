// @vitest-environment jsdom
import { act, createRef, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Button, IconButton, Input, NumField, Textarea } from '@ergalics/ui';
import type { PluginApi } from '@ergalics/plugin-sdk';
import { ParamPanel } from '@/components/ParamPanel';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render(content: ReactNode) {
  await act(async () => root.render(content));
}

// Use the browser setter rather than React's own value tracker.
function typeValue(input: HTMLInputElement, text: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('shared controls in Studio', () => {
  it('keeps native refs, event targets, button variants and disabled semantics', async () => {
    const button = createRef<HTMLButtonElement>();
    const input = createRef<HTMLInputElement>();
    const clicked = vi.fn();
    await render(
      <>
        <Button ref={button} variant="primary" size="sm" fullWidth className="run" onClick={(e) => clicked(e.currentTarget)}>Run</Button>
        <IconButton disabled onClick={clicked} aria-label="Remove" />
        <Button unstyled className="tile" type="submit">Save</Button>
        <Input ref={input} aria-label="Name" />
        <Textarea aria-label="Notes" className="notes" />
      </>,
    );
    expect(button.current?.className).toBe('btn btn-sm btn-primary btn-block run');
    expect(button.current?.type).toBe('button');
    expect(input.current).toBe(host.querySelector('input.input'));
    expect(host.querySelector('textarea.input.notes')).not.toBeNull();
    expect(host.querySelector('button.tile[type=submit]')?.classList.contains('btn')).toBe(false);
    await act(async () => {
      button.current!.click();
      host.querySelector<HTMLButtonElement>('.icon-btn:disabled')!.click();
    });
    expect(clicked).toHaveBeenCalledExactlyOnceWith(button.current);
  });

  it('preserves numeric drafts, finite changes, caret input mode and blur recovery', async () => {
    const emit = vi.fn();
    function Example() {
      const [n, setN] = useState(3);
      return <NumField value={n} ariaLabel="Error" onChange={v => { setN(v); emit(v); }} />;
    }
    await render(<Example />);
    const field = host.querySelector<HTMLInputElement>('input[inputmode=decimal]')!;
    await act(async () => field.focus());
    for (const s of ['-', '1.', '1e-', '1e-4', '']) {
      await act(async () => typeValue(field, s));
      expect(field.value).toBe(s);
    }
    expect(emit.mock.calls).toEqual([[1], [0.0001]]);
    await act(async () => field.blur());
    expect(field.value).toBe('0.0001');
  });

  it('retains unit conversion, checkbox events and one slider update per frame', async () => {
    const emit = vi.fn();
    const frame = () => act(async () => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
    await render(
      <ParamPanel api={{ locale: 'zh-CN' } as PluginApi} onChange={emit} params={[
        { type: 'number', key: 'delay', label: '时间', value: 120, unit: 's' },
        { type: 'range', key: 'level', label: '等级', value: 1, min: 0, max: 10, step: 1 },
        { type: 'checkbox', key: 'fit', label: '拟合', value: false },
      ]} />,
    );
    // The unit dropdown is now a custom Base UI select: open its trigger and
    // pick the `min` option rather than setting a native select's value.
    const units = host.querySelector<HTMLButtonElement>('.param-unit-select.ui-select-trigger')!;
    await act(async () => units.click());
    const minItem = [...document.querySelectorAll('.ui-select-item')]
      .find((el) => el.textContent?.trim() === 'min') as HTMLElement | undefined;
    expect(minItem).toBeDefined();
    await act(async () => minItem!.click());
    const field = host.querySelector<HTMLInputElement>('input[type=text]')!;
    expect(field.value).toBe('2');
    expect(emit).not.toHaveBeenCalled();
    await act(async () => field.focus());
    await act(async () => typeValue(field, '1.5'));
    await frame();
    expect(emit.mock.calls).toEqual([['delay', 90]]);
    const slider = host.querySelector<HTMLInputElement>('.param-range input[type=range]')!;
    await act(async () => {
      typeValue(slider, '3');
      typeValue(slider, '8');
    });
    await frame();
    // The value readout is now an editable NumField (plain-text input), so
    // its number lives in `value`, not in `textContent`.
    expect(host.querySelector<HTMLInputElement>('.param-value')?.value).toBe('8');
    await act(async () => host.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
    expect(emit.mock.calls).toEqual([['delay', 90], ['level', 8], ['fit', true]]);
  });
});
