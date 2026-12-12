import { Button as BaseButton } from '@base-ui/react/button';
import type { ComponentPropsWithRef } from 'react';

export interface ButtonProps extends ComponentPropsWithRef<'button'> {
  variant?: 'default' | 'primary' | 'danger' | 'ghost';
  size?: 'xs' | 'sm' | 'md';
  fullWidth?: boolean;
  /** Visual treatment for a pressed toggle. The caller owns aria-pressed. */
  active?: boolean;
  /** For controls whose entire appearance is defined by their host (tabs, tiles, etc.). */
  unstyled?: boolean;
}

export type IconButtonProps = ComponentPropsWithRef<'button'> & { unstyled?: boolean };

function classes(...names: (string | false | undefined)[]) {
  return names.filter(Boolean).join(' ') || undefined;
}

export function Button({
  variant = 'default',
  size = 'md',
  fullWidth,
  active,
  unstyled,
  className,
  type = 'button',
  ...props
}: ButtonProps) {
  const styles = unstyled ? className : classes(
    'btn',
    size !== 'md' && `btn-${size}`,
    variant !== 'default' && `btn-${variant}`,
    fullWidth && 'btn-block',
    active && 'btn-toggle-on',
    className,
  );
  return <BaseButton {...props} type={type} className={styles} />;
}

export function IconButton({ className, unstyled, ...props }: IconButtonProps) {
  return <Button {...props} unstyled className={classes(!unstyled && 'icon-btn', className)} />;
}
