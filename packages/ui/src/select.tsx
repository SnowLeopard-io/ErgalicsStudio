import { Select as BaseSelect } from '@base-ui/react/select';
import {
  Children,
  isValidElement,
  type ChangeEvent,
  type ReactNode,
} from 'react';
import type { ComponentPropsWithRef } from 'react';

// ==========================================================================
// Select — a project-styled dropdown built on Base UI Select.
//
// The original `Select` in fields.tsx was a thin wrapper over the native
// <select>, whose popup and interaction model are drawn by the OS/browser and
// therefore differ across devices. This component renders a single custom
// trigger + popup that follows the Studio UI, while keeping the *native
// authoring API* intact: callers still pass <option> children, `value`, and
// `onChange={(e) => e.target.value}`. All ~130 existing call sites work
// unchanged.
//
// A handful of call sites rely on genuinely native behaviour (multi-select,
// listbox `size`, an inline table editor driven by keyboard/paste events, or
// resetting `e.target.value` inside onChange). Those are detected and routed
// back to the native <select> so nothing regresses.
// ==========================================================================

type StyledControl = { unstyled?: boolean };
export type SelectOptionDef = {
  value: string;
  label: ReactNode;
  disabled?: boolean;
};

export type SelectProps = Omit<ComponentPropsWithRef<'select'>, 'onChange' | 'children' | 'value' | 'defaultValue'> & StyledControl & {
  /** Use the OS arrow when a control shares the plain input surface. */
  nativeArrow?: boolean;
  children?: ReactNode;
  value?: string | number | readonly string[];
  defaultValue?: string | number;
  /** Native-style change event; `target.value` and `target.name` are populated. */
  onChange?: (event: ChangeEvent<HTMLSelectElement>) => void;
};

type OptionElementProps = {
  value?: string | number | readonly string[];
  children?: ReactNode;
  disabled?: boolean;
};

/**
 * Extract <option> definitions from Select children. Children are commonly
 * produced by `{items.map(...)}`, which React.Children.toArray flattens, so
 * both literal and mapped options are handled. Kept pure for node tests.
 */
export function extractOptionDefs(children: ReactNode): SelectOptionDef[] {
  const defs: SelectOptionDef[] = [];
  const visit = (node: ReactNode): void => {
    Children.forEach(node, (child) => {
      if (child === null || child === undefined || typeof child === 'boolean') return;
      if (Array.isArray(child)) {
        child.forEach(visit);
        return;
      }
      if (!isValidElement(child)) return;
      if (child.type === 'option') {
        const props = child.props as OptionElementProps;
        const raw = props.value;
        // An <option> without an explicit value uses its text content.
        const value = raw === undefined || raw === null
          ? (typeof props.children === 'string' || typeof props.children === 'number'
              ? String(props.children)
              : '')
          : String(raw);
        defs.push({ value, label: props.children, disabled: props.disabled || undefined });
        return;
      }
      // Walk through fragments/other wrappers in case options are nested.
      const nested = (child.props as { children?: ReactNode } | null)?.children;
      if (nested !== undefined) visit(nested);
    });
  };
  visit(children);
  return defs;
}

/** Whether a call site needs the genuine native <select> behaviour. */
export function needsNativeSelect(props: SelectProps): boolean {
  if (props.multiple || props.size !== undefined) return true;
  if (props.unstyled && (props.onKeyDown || props.onPaste)) return true;
  // An onChange that writes back to e.target.value only makes sense on the
  // real element (EtlPage resets the step selector that way).
  if (props.defaultValue !== undefined) return true;
  return false;
}

/** Synthesise the minimal event shape call sites read (`target.value/name`). */
function changeEvent(value: string, name: string | undefined): ChangeEvent<HTMLSelectElement> {
  const target = { value, name: name ?? '' } as HTMLSelectElement;
  return { target, currentTarget: target } as ChangeEvent<HTMLSelectElement>;
}

function NativeSelect({
  children,
  unstyled: _unstyled,
  nativeArrow,
  className,
  ...props
}: SelectProps) {
  void _unstyled;
  return (
    <select
      {...props}
      className={className ? (nativeArrow ? `input ${className}` : `select ${className}`) : (nativeArrow ? 'input' : 'select')}
    >
      {children}
    </select>
  );
}

export function Select({ children, className, nativeArrow, disabled, value, onChange, name, id, title, ...rest }: SelectProps) {
  if (needsNativeSelect({ children, className, nativeArrow, disabled, value, onChange, name, id, title, ...rest })) {
    return <NativeSelect {...{ children, className, nativeArrow, disabled, value, onChange, name, id, title, ...rest }} />;
  }

  // Remaining native props (onBlur, onFocus, style, data-*, …) belong on the
  // trigger button, which is the focusable element of the custom control.
  const { 'aria-label': ariaLabel, ...triggerProps } = rest as Record<string, unknown>;
  void ariaLabel;

  const options = extractOptionDefs(children);
  const items = Object.fromEntries(options.map((option) => [option.value, option.label]));
  const stringValue = value === undefined ? undefined : String(value);
  const handleValueChange = (next: string | null) => {
    onChange?.(changeEvent(next ?? '', name));
  };

  return (
    <BaseSelect.Root
      value={stringValue}
      onValueChange={handleValueChange}
      disabled={disabled}
      items={items}
      id={id}
      name={name}
    >
      <BaseSelect.Trigger
        {...triggerProps}
        className={['ui-select-trigger', nativeArrow ? 'ui-select-input' : 'ui-select-button', className]
          .filter(Boolean)
          .join(' ')}
        title={title}
        aria-label={ariaLabel as string | undefined}
      >
        <BaseSelect.Value className="ui-select-value" />
        {/* Base UI renders a literal "▼" as the icon's default child; drop it so
            the CSS chevron below is the only arrow on the trigger. */}
        <BaseSelect.Icon className="ui-select-chevron" aria-hidden="true">{null}</BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        {/* Always drop below the trigger like a native select: never flip to
            the top when the control sits near the viewport bottom, and don't
            overlap the trigger to align the selected item. */}
        <BaseSelect.Positioner
          className="ui-select-positioner"
          side="bottom"
          alignItemWithTrigger={false}
          sideOffset={4}
          collisionPadding={8}
          collisionAvoidance={{ side: 'shift', align: 'shift', fallbackAxisSide: 'none' }}
        >
          <BaseSelect.Popup className={({ transitionStatus }) => [
            'menu',
            'ui-select-popup',
            transitionStatus === 'ending' && 'leaving',
          ].filter(Boolean).join(' ')}>
            <BaseSelect.List className="ui-select-list">
              {options.map((option) => (
                <BaseSelect.Item
                  key={option.value}
                  value={option.value}
                  disabled={option.disabled}
                  className="menu-item ui-select-item"
                >
                  <BaseSelect.ItemText>{option.label}</BaseSelect.ItemText>
                  <BaseSelect.ItemIndicator className="ui-select-check" aria-hidden="true">✓</BaseSelect.ItemIndicator>
                </BaseSelect.Item>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}
