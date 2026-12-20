import { Input as BaseInput } from '@base-ui/react/input';
import type { ComponentPropsWithRef } from 'react';

type StyledControl = { unstyled?: boolean };
export type InputProps = ComponentPropsWithRef<'input'> & StyledControl;
export type TextareaProps = ComponentPropsWithRef<'textarea'> & StyledControl;
// `Select` and `SelectProps` now live in ./select (a Base UI-powered custom
// dropdown). Re-exported below so existing `@ergalics/ui` imports are stable.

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

export { Select, extractOptionDefs, needsNativeSelect } from './select';
export type { SelectProps, SelectOptionDef } from './select';

// Keep a single native, focusable input. Studio labels, touch input, and range
// handlers rely on checked/valueAsNumber and the original event target.
export type CheckboxProps = Omit<ComponentPropsWithRef<'input'>, 'type'> & StyledControl;
export type SliderProps = Omit<ComponentPropsWithRef<'input'>, 'type'>;

export function Checkbox({ className, unstyled, ...props }: CheckboxProps) {
  // Single native, focusable input — checked / event.target stay intact for
  // callers — but styled with the toolkit checkbox skin (see controls.css).
  // `unstyled` opts out for custom controls (e.g. the ambience switch).
  return <input {...props} type="checkbox" className={controlClass('checkbox', className, unstyled)} />;
}

export function Slider(props: SliderProps) {
  return <input {...props} type="range" />;
}
