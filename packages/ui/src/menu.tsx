import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Menu } from '@base-ui/react/menu';

export interface MenuItemDef {
  key: string;
  label: ReactNode;
  active?: boolean;
  disabled?: boolean;
  /** Leading glyph. */
  icon?: ReactNode;
  /** Second line under the label (rich launchers). */
  description?: ReactNode;
  /** Trailing badge (e.g. "recent"). */
  badge?: ReactNode;
  /** Non-interactive group heading (filters out with its neighbours). */
  header?: boolean;
  /** Destructive action styling (red text / red hover surface). */
  danger?: boolean;
  /** Text matched by the filter box (label is often a ReactNode). */
  searchText?: string;
  onClick?: () => void;
}

export interface DropdownProps {
  trigger: ReactNode;
  items: MenuItemDef[];
  align?: 'left' | 'right';
  className?: string;
  /** Class for the popup panel itself (rich launchers set their own width). */
  panelClassName?: string;
  ariaLabel?: string;
  /** Class applied to the trigger button (default: icon-btn). */
  triggerClassName?: string;
  /** Show a filter input at the top of the menu. */
  filterable?: boolean;
  filterPlaceholder?: string;
  /** Message shown when the filter matches no items. */
  emptyText?: string;
  /** Controlled open callback (used to reset transient state). */
  onOpenChange?: (open: boolean) => void;
  /** Grey out the trigger and refuse to open — for menus whose actions need a
   *  context (e.g. a conversion menu with no source file open). */
  disabled?: boolean;
}

// Project and conversion menus use named separators as well as the legacy key.
function isSeparator(item: MenuItemDef) {
  return item.key === 'separator' ||
    (item.label === '' && !item.onClick && (item.key.startsWith('sep-') || item.key.endsWith('-sep')));
}

function MenuAction({ item, filterable }: { item: MenuItemDef; filterable: boolean }) {
  const rich = Boolean(item.icon || item.description || item.badge);
  const label = typeof item.label === 'string' ? item.label : '';
  return (
    <Menu.Item
      nativeButton
      render={<button type="button" />}
      disabled={item.disabled}
      data-menu-key={item.key}
      aria-current={item.active || undefined}
      label={item.searchText ? `${item.searchText} ${label}` : label || undefined}
      className={({ highlighted }) => [
        'menu-item',
        rich && 'menu-item-rich',
        item.active && 'active',
        item.danger && 'menu-item-danger',
        filterable && highlighted && 'menu-item-kbd',
      ].filter(Boolean).join(' ')}
      onClick={item.onClick}
    >
      {rich ? (
        <>
          {item.icon && <span className="menu-item-icon">{item.icon}</span>}
          <span className="menu-item-text">
            <span className="menu-item-label">{item.label}</span>
            {item.description && <span className="menu-item-desc">{item.description}</span>}
          </span>
          {item.badge && <span className="menu-item-badge">{item.badge}</span>}
        </>
      ) : item.label}
    </Menu.Item>
  );
}

// Keep group labels associated with their rows so Base UI can hide empty groups.
function MenuRows({ items, filterable }: { items: MenuItemDef[]; filterable: boolean }) {
  const rows: ReactNode[] = [];
  const action = (item: MenuItemDef) => (
    <MenuAction key={item.key} item={item} filterable={filterable} />
  );
  for (let index = 0; index < items.length; index++) {
    const item = items[index]!;
    if (isSeparator(item)) {
      rows.push(<Menu.Separator key={`separator-${index}`} className="menu-separator" />);
    } else if (item.header) {
      const group: ReactNode[] = [];
      while (index + 1 < items.length) {
        const next = items[index + 1]!;
        if (next.header || isSeparator(next)) break;
        group.push(action(next));
        index++;
      }
      rows.push(
        <Menu.Group key={item.key}>
          <Menu.GroupLabel className="menu-group-label" data-menu-key={item.key}>
            {item.label}
          </Menu.GroupLabel>
          {group}
        </Menu.Group>,
      );
    } else {
      rows.push(action(item));
    }
  }
  return <>{rows}</>;
}

const matches = (text: string, query: string) => text.toLowerCase().includes(query.toLowerCase());

export function Dropdown({
  trigger,
  items,
  align = 'right',
  className,
  panelClassName,
  ariaLabel,
  triggerClassName = 'icon-btn',
  filterable = false,
  filterPlaceholder,
  emptyText,
  onOpenChange,
  disabled = false,
}: DropdownProps) {
  // Keep the popup under its trigger for scoped toolbar styles and fullscreen.
  const container = useRef<HTMLDivElement>(null);
  const actions = useRef<Menu.Root.Actions>(null);
  const [filtering, setFiltering] = useState(false);

  // Disabling the trigger alone would leave an already open popup on screen.
  useEffect(() => {
    if (disabled) actions.current?.close();
  }, [disabled]);

  const rows = (
    <MenuRows
      items={filterable && filtering ? items.filter((item) => !item.disabled && !isSeparator(item)) : items}
      filterable={filterable}
    />
  );
  const menu = (
    <Menu.Root
      actionsRef={actions}
      modal={false}
      disabled={disabled}
      onOpenChange={(open) => onOpenChange?.(open)}
    >
      <Menu.Trigger className={triggerClassName} aria-label={ariaLabel}>
        {trigger}
      </Menu.Trigger>
      <Menu.Portal container={container}>
        <Menu.Positioner
          className="ui-menu-positioner"
          align={align === 'left' ? 'start' : 'end'}
          sideOffset={6}
          collisionPadding={8}
        >
          <Menu.Popup
            className={({ transitionStatus }) => [
              'menu',
              align === 'left' && 'left',
              panelClassName,
              className,
              transitionStatus === 'ending' && 'leaving',
            ].filter(Boolean).join(' ')}
          >
            {filterable ? (
              <>
                <div className="menu-filter">
                  <Menu.Input
                    type="search"
                    className="input menu-filter-input"
                    placeholder={filterPlaceholder}
                    aria-label={filterPlaceholder ?? ariaLabel}
                  />
                </div>
                <Menu.Empty className="menu-empty">{emptyText ?? filterPlaceholder}</Menu.Empty>
                <Menu.List aria-label={ariaLabel}>{rows}</Menu.List>
              </>
            ) : rows}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
  return (
    <div className="menu-wrap" ref={container}>
      {filterable ? (
        <Menu.FilterProvider
          autoHighlight="always"
          filter={matches}
          onValueChange={(value) => setFiltering(Boolean(value.trim()))}
        >
          {menu}
        </Menu.FilterProvider>
      ) : menu}
    </div>
  );
}
