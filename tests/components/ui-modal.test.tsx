// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Modal } from '@/components/Modal';
import { t } from '@/i18n';

let host: HTMLDivElement;
let root: Root;
let opener: HTMLButtonElement;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  opener = document.createElement('button');
  document.body.append(opener, host);
  opener.focus();
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  opener.remove();
  Reflect.deleteProperty(document, 'fullscreenElement');
  vi.unstubAllGlobals();
});

async function render(content: ReactNode) {
  await act(async () => root.render(content));
  // Base UI schedules initial focus on the next frame so child inputs
  // requesting focus in layout effects can keep it.
  await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
}

function escape() {
  document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Escape', bubbles: true, cancelable: true,
  }));
}

describe('Studio Modal', () => {
  it('portals the labelled dialog, focuses the localized close button and respects controlled open', async () => {
    const close = vi.fn();
    const panel = (open: boolean) => (
      <Modal open={open} title="参数" onClose={close} width={860} footer="保存">正文</Modal>
    );
    await render(panel(true));
    const popup = document.querySelector<HTMLElement>('.modal[role="dialog"]')!;
    expect(host.contains(popup)).toBe(false);
    expect(popup.getAttribute('aria-modal')).toBe('true');
    expect(popup.querySelector('.modal-title')?.textContent).toBe('参数');
    expect(popup.querySelector('.modal-footer')?.textContent).toBe('保存');
    expect(popup.style.getPropertyValue('--modal-width')).toBe('860px');
    const closeButton = popup.querySelector<HTMLButtonElement>('.icon-btn')!;
    expect(closeButton.getAttribute('aria-label')).toBe(t('common.close'));
    expect(document.activeElement).toBe(closeButton);
    await act(async () => closeButton.click());
    expect(close).toHaveBeenCalledOnce();
    expect(popup.isConnected).toBe(true);
    await render(panel(false));
    expect(document.activeElement).toBe(opener);
    expect(popup.closest('.modal-overlay')?.classList.contains('leaving')).toBe(true);
    await render(panel(true));
    expect(document.querySelectorAll('.modal-overlay')).toHaveLength(1);
    expect(document.querySelector('.modal-overlay.leaving')).toBeNull();
  });

  it('dismisses only when the press and click both land on the overlay', async () => {
    const close = vi.fn();
    await render(<Modal open title="Notes" onClose={close}>Selectable text</Modal>);
    const overlay = document.querySelector<HTMLElement>('.modal-overlay')!;
    const body = overlay.querySelector<HTMLElement>('.modal-body')!;
    await act(async () => {
      body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      overlay.click();
    });
    expect(close).not.toHaveBeenCalled();
    await act(async () => {
      overlay.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      overlay.click();
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it('keeps the underlying dialog open when the picker above it takes Escape', async () => {
    const lower = vi.fn();
    const upper = vi.fn();
    const stack = (picker: boolean) => (
      <>
        <Modal open title="Panel" onClose={lower} closeOnEscape={!picker}>Editor</Modal>
        <Modal open={picker} title="Source" onClose={upper}>Picker</Modal>
      </>
    );
    await render(stack(false));
    const editorFocus = document.activeElement;
    expect(document.body.style.overflowY).toBe('hidden');
    await render(stack(true));
    await act(async () => escape());
    expect(lower).not.toHaveBeenCalled();
    expect(upper).toHaveBeenCalledOnce();
    await render(stack(false));
    expect(document.activeElement).toBe(editorFocus);
    expect(document.body.style.overflowY).toBe('hidden');
    await act(async () => escape());
    expect(lower).toHaveBeenCalledOnce();
    expect(upper).toHaveBeenCalledOnce();
    await render(null);
    expect(document.body.style.overflowY).toBe('');
    expect(document.activeElement).toBe(opener);
  });

  it('honors an Escape veto and ignores Escape during text composition', async () => {
    const close = vi.fn();
    await render(<Modal open title="Input" onClose={close} closeOnEscape={false}>Draft</Modal>);
    await act(async () => escape());
    expect(close).not.toHaveBeenCalled();
    await render(<Modal open title="Input" onClose={close}>Draft</Modal>);
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Escape', isComposing: true, bubbles: true, cancelable: true,
      }));
    });
    expect(close).not.toHaveBeenCalled();
    await act(async () => escape());
    expect(close).toHaveBeenCalledOnce();
  });

  it('tracks fullscreen on first open and when the target changes', async () => {
    const panel = (open: boolean) => <Modal open={open} title="Data" onClose={vi.fn()}>Table</Modal>;
    await render(panel(false));
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: host });
    await render(panel(true));
    expect(host.querySelector('.modal')).toBeTruthy();
    Reflect.deleteProperty(document, 'fullscreenElement');
    await act(async () => { document.dispatchEvent(new Event('fullscreenchange')); });
    expect(host.querySelector('.modal')).toBeNull();
    expect(document.querySelectorAll('.modal')).toHaveLength(1);
  });
});
