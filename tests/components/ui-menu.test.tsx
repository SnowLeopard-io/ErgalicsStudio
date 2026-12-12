// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dropdown, type DropdownProps } from '@ergalics/ui';

describe('Studio dropdowns', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  async function renderMenu(props: Partial<DropdownProps> = {}) {
    await act(async () => {
      root.render(
        <Dropdown
          ariaLabel="主题"
          trigger={<span title="切换主题">◐</span>}
          items={[{ key: 'light', label: '浅色' }]}
          {...props}
        />,
      );
    });
    return host.querySelector<HTMLButtonElement>('.menu-wrap > button')!;
  }

  async function click(element: HTMLElement) {
    await act(async () => element.click());
  }

  async function press(key: string) {
    await act(async () => {
      for (const type of ['keydown', 'keyup']) {
        document.activeElement!.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true }));
      }
    });
  }

  it('keeps the trigger inert while there is no source for conversion', async () => {
    const changed = vi.fn();
    const trigger = await renderMenu({ disabled: true, onOpenChange: changed });
    expect(trigger.disabled).toBe(true);
    await click(trigger);
    expect(changed).not.toHaveBeenCalled();
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it('dismisses an open conversion menu when its source disappears', async () => {
    const trigger = await renderMenu();
    await click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const disabled = await renderMenu({ disabled: true });
    expect(disabled.getAttribute('aria-expanded')).toBe('false');
    const enabled = await renderMenu();
    expect(enabled.getAttribute('aria-expanded')).toBe('false');
  });

  it('updates the Studio locale, translated trigger and persisted theme through the shared menus', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduced-motion') }));
    const { LanguageSwitcher } = await import('@/components/LanguageSwitcher');
    const { ThemeSwitcher } = await import('@/components/ThemeSwitcher');
    const { getLocale, setLocale, t } = await import('@/i18n');
    const { getResolvedTheme, setThemePreference } = await import('@/theme');
    const initialLocale = getLocale();
    const initialTheme = getResolvedTheme();
    const locale = initialLocale === 'en-US' ? 'zh-CN' : 'en-US';
    const theme = initialTheme === 'light' ? 'dark' : 'light';
    await act(async () => {
      root.render(<div className="cluster-icons"><LanguageSwitcher /><ThemeSwitcher /></div>);
    });
    try {
      const [languages, themes] = host.querySelectorAll<HTMLButtonElement>('.menu-wrap > button');
      await click(languages!);
      await click(host.querySelector<HTMLButtonElement>(`.cluster-icons .menu [data-menu-key="${locale}"]`)!);
      expect(getLocale()).toBe(locale);
      expect(themes!.getAttribute('aria-label')).toBe(t('settings.theme'));
      await click(themes!);
      await click(host.querySelector<HTMLButtonElement>(`[data-menu-key="${theme}"]`)!);
      expect(getResolvedTheme()).toBe(theme);
      expect(document.documentElement.dataset.theme).toBe(theme);
      expect(localStorage.getItem('ergalics:theme')).toBe(theme);
    } finally {
      await act(async () => {
        setLocale(initialLocale);
        setThemePreference(initialTheme);
      });
    }
  });

  it('preserves trigger and panel styling, groups, disabled actions and one callback per selection', async () => {
    const changed = vi.fn();
    const selected = vi.fn();
    const trigger = await renderMenu({
      triggerClassName: 'project-name',
      align: 'left',
      panelClassName: 'project-panel',
      onOpenChange: changed,
      items: [
        { key: 'recent', label: '最近', header: true },
        { key: 'current', label: '当前项目', active: true, disabled: true, onClick: selected },
        { key: 'sep-projects', label: '' },
        { key: 'delete', label: '删除', danger: true, icon: '×', description: '项目', badge: '!', onClick: selected },
      ],
    });
    expect(trigger.classList.contains('project-name')).toBe(true);
    expect(trigger.getAttribute('aria-label')).toBe('主题');
    expect(trigger.querySelector('[title="切换主题"]')).not.toBeNull();
    await click(trigger);
    const menu = host.querySelector('.menu.left.project-panel[role="menu"]')!;
    expect(menu.querySelector('.menu-group-label')?.textContent).toBe('最近');
    expect(menu.querySelector('[role="separator"]')).not.toBeNull();
    expect(menu.querySelectorAll('[role="menuitem"]')).toHaveLength(2);
    await click(menu.querySelector<HTMLButtonElement>('.menu-item.active')!);
    expect(selected).not.toHaveBeenCalled();
    const action = menu.querySelector<HTMLButtonElement>('.menu-item-danger[data-menu-key="delete"]')!;
    expect(action.querySelector('.menu-item-desc')?.textContent).toBe('项目');
    await click(action);
    expect(selected).toHaveBeenCalledTimes(1);
    expect(changed.mock.calls).toEqual([[true], [false]]);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('dismisses on Escape and restores focus to the trigger', async () => {
    const trigger = await renderMenu();
    trigger.focus();
    await click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    await press('Escape');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });

  it('filters rich labels by search text and keeps keyboard selection in the visible group', async () => {
    const selected = vi.fn();
    const trigger = await renderMenu({
      filterable: true,
      filterPlaceholder: '搜索工具',
      emptyText: '未找到',
      items: [
        { key: 'a', label: '物理', header: true },
        { key: 'gravity', label: '重力' },
        { key: 'separator', label: '' },
        { key: 'b', label: '光谱', header: true },
        { key: 'fit', label: <span>拟合</span>, searchText: 'line fit' },
        { key: 'blocked', label: 'line', disabled: true },
        { key: 'plot', label: 'Line plot', onClick: selected },
      ],
    });
    await click(trigger);
    const input = host.querySelector<HTMLInputElement>('.menu-filter-input')!;
    expect(document.activeElement).toBe(input);
    const type = async (value: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    await type('missing');
    expect(host.querySelector('.menu-empty')?.textContent).toContain('未找到');
    await type('LINE');
    const labels = host.querySelectorAll('[role="group"]:not([hidden]) > .menu-group-label');
    expect(Array.from(labels, (el) => el.textContent)).toEqual(['光谱']);
    expect(host.querySelector('.menu-item-kbd')?.getAttribute('data-menu-key')).toBe('fit');
    await press('ArrowDown');
    expect(host.querySelector('.menu-item-kbd')?.getAttribute('data-menu-key')).toBe('plot');
    await press('Enter');
    expect(selected).toHaveBeenCalledTimes(1);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    await click(trigger);
    expect(host.querySelector<HTMLInputElement>('.menu-filter-input')?.value).toBe('');
  });
});
