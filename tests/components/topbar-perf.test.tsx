// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';

const dialogs = vi.hoisted(() => vi.fn((_props: { dialog: string | null }) => null));
vi.mock('@/pages/workbench/TopBarDialogs', () => ({ TopBarDialogs: dialogs }));

it('updates the FPS warning and open menu without rendering workbench dialogs on every sample', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', (media: string) => ({
    media, matches: false, addEventListener() {}, removeEventListener() {},
  }));
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const { useAppStore } = await import('@/stores/appStore');
  const { TopBar } = await import('@/pages/workbench/TopBar');
  const { perf, setFps } = useAppStore.getState();
  try {
    await act(async () => root.render(<MemoryRouter><TopBar /></MemoryRouter>));
    expect(dialogs).toHaveBeenCalled();
    dialogs.mockClear();
    await act(async () => setFps(60, 16.67));
    expect(host.querySelector('.perf-warn')).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('.topbar-overflow')!.click());
    const item = () => document.querySelector('[data-menu-key="perf"]');
    expect(item()?.textContent).toContain('60 FPS');
    await act(async () => setFps(24, 41.67));
    expect(item()?.textContent).toContain('24 FPS');
    expect(host.querySelector('.perf-warn')?.getAttribute('aria-label')).toContain('24 FPS');
    await act(async () => setFps(59, 16.95));
    expect(host.querySelector('.perf-warn')).toBeNull();
    expect(dialogs).not.toHaveBeenCalled();
    await act(async () => (item() as HTMLButtonElement).click());
    expect(dialogs.mock.calls.at(-1)?.[0]).toMatchObject({ dialog: 'perf' });
  } finally {
    await act(async () => root.unmount());
    useAppStore.setState({ perf });
    host.remove();
    vi.unstubAllGlobals();
  }
});
