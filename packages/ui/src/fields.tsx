import { Input as BaseInput } from '@base-ui/react/input';
import type { ComponentPropsWithRef } from 'react';

type StyledControl = { unstyled?: boolean };
export type InputProps = ComponentPropsWithRef<'input'> & StyledControl;
export type TextareaProps = ComponentPropsWithRef<'textarea'> & StyledControl;
export type SelectProps = ComponentPropsWithRef<'select'> & StyledControl & {
  /** Use the OS arrow when a control shares the plain input surface. */
  nativeArrow?: boolean;
};

function controlClass(base: string, className: string | undefined, unstyled?: boolean) {
  return unstyled ? className : className ? `${base} ${className}` : base;
}

/** Text and numeric drafts keep the DOM change event and the original input ref. */
export function Input({ unstyled, className, ...props }: InputProps) {
  return <BaseInput {...props} className={controlClass('input', className, unstyled)} />;
}

export function Textarea({ unstyled, className, ...props }: TextareaProps) {
  return <textarea {...props} className={controlClass('input', className, unstyled)} />;
}

/** Preserve native option/optgroup, keyboard, form, and mobile picker semantics. */
export function Select({ unstyled, nativeArrow, className, ...props }: SelectProps) {
  return <select {...props} className={controlClass(nativeArrow ? 'input' : 'select', className, unstyled)} />;
}

// Keep a single native, focusable input. Studio labels, touch input, and range
// handlers rely on checked/valueAsNumber and the original event target.
export type CheckboxProps = Omit<ComponentPropsWithRef<'input'>, 'type'>;
export type SliderProps = Omit<ComponentPropsWithRef<'input'>, 'type'>;

export function Checkbox(props: CheckboxProps) {
  return <input {...props} type="checkbox" />;
}

export function Slider(props: SliderProps) {
  return <input {...props} type="range" />;
}
