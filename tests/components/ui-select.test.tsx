// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Select, extractOptionDefs, needsNativeSelect } from '@ergalics/ui';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  // Some cases mount a native <select>; unmount through React either way.
  const { act } = await import('react');
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('extractOptionDefs', () => {
  it('reads literal and mapped <option> children', () => {
    const items = ['a', 'b', 'c'];
    const node = createElement(
      'div',
      null,
      createElement('option', { value: 'zero' }, 'Zero'),
      items.map((v) => createElement('option', { key: v, value: v }, v.toUpperCase())),
    );
    expect(extractOptionDefs(node.props.children)).toEqual([
      { value: 'zero', label: 'Zero', disabled: undefined },
      { value: 'a', label: 'A', disabled: undefined },
      { value: 'b', label: 'B', disabled: undefined },
      { value: 'c', label: 'C', disabled: undefined },
    ]);
  });

  it('uses option text as the value when no value prop is set', () => {
    const node = createElement('option', null, 'Fallback');
    expect(extractOptionDefs(node)).toEqual([
      { value: 'Fallback', label: 'Fallback', disabled: undefined },
    ]);
  });
});

describe('needsNativeSelect', () => {
  it('routes multi-select, sized listbox and keyboard-driven inline editors to native', () => {
    expect(needsNativeSelect({ multiple: true })).toBe(true);
    expect(needsNativeSelect({ size: 4 })).toBe(true);
    expect(needsNativeSelect({ unstyled: true, onKeyDown: () => {} })).toBe(true);
    expect(needsNativeSelect({ defaultValue: 'filter' })).toBe(true);
  });

  it('keeps ordinary controlled selects custom-rendered', () => {
    expect(needsNativeSelect({ value: 'a', onChange: () => {} })).toBe(false);
    expect(needsNativeSelect({ nativeArrow: true, className: 'input-sm' })).toBe(false);
  });
});

describe('Select rendering', () => {
  it('renders a custom trigger with the selected label and keeps native options for edge cases', async () => {
    const { act } = await import('react');
    await act(async () => root.render(
      createElement(
        Select,
        { value: 'b', onChange: () => {} },
        createElement('option', { value: 'a' }, 'Alpha'),
        createElement('option', { value: 'b' }, 'Beta'),
      ) as ReactNode,
    ));
    expect(host.querySelector('.ui-select-trigger')).not.toBeNull();
    expect(host.querySelector('.ui-select-value')?.textContent).toBe('Beta');

    await act(async () => root.render(
      createElement(
        Select,
        { multiple: true, onChange: () => {} },
        createElement('option', { value: 'a' }, 'Alpha'),
      ),
    ));
    expect(host.querySelector('select[multiple]')).not.toBeNull();
  });
});
