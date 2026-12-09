import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/i18n';
import { usePresence } from '@/hooks/usePresence';
import { CloseIcon } from './icons';

interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  /** Preferred width in px. The viewport width always wins (see `.modal`). */
  width?: number;
  /**
   * Let a dialog stacked on top handle Escape alone. Without this the lower
   * dialog's document listener also fires (stopPropagation does not stop
   * sibling listeners), so one Escape closed both windows.
   */
  closeOnEscape?: boolean;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Number of open modals that currently hold the body scroll lock. Restoring a
 * mount-time snapshot broke with stacked dialogs: closing the inner one wrote
 * back "hidden" (its own snapshot) and the page stayed frozen.
 */
let scrollLocks = 0;
let savedOverflow = '';

function lockScroll(): void {
  if (scrollLocks === 0) {
    savedOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  scrollLocks += 1;
}

function unlockScroll(): void {
  scrollLocks = Math.max(0, scrollLocks - 1);
  if (scrollLocks === 0) document.body.style.overflow = savedOverflow;
}

export function Modal({ open, title, onClose, children, footer, width, closeOnEscape = true }: ModalProps) {
  const t = useT();
  // Keep the handler in a ref so the effect below doesn't re-subscribe on
  // every parent render when `onClose` is an inline arrow (new identity).
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const overlayRef = useRef<HTMLDivElement>(null);
  // Text selection inside the dialog ends with a click on the overlay (the
  // press started on the card). Only close when the press itself began on
  // the overlay, so drag-selecting body text never discards the dialog.
  const mouseDownOnOverlay = useRef(false);
  // The overlay must escape every ancestor stacking context (embedded tool
  // views cap their subtree at z-index 20, below the panel edge buttons at
  // 45 — in-place rendering let the collapse buttons bleed through the
  // overlay). Portal to the body; inside a fullscreen element, portal there
  // instead so the dialog stays visible while fullscreen.
  const [portalTarget, setPortalTarget] = useState<HTMLElement>(
    () => (document.fullscreenElement as HTMLElement | null) ?? document.body,
  );
  useEffect(() => {
    if (!open) return;
    const sync = () => setPortalTarget((document.fullscreenElement as HTMLElement | null) ?? document.body);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!closeOnEscape) return;
        // Stop the event here so window/document-level Escape handlers on
        // lower layers (AI assistant overlay, shortcuts popover) do not close
        // at the same time as the modal.
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      // Minimal focus trap: keep Tab cycling inside the dialog so keyboard /
      // assistive-tech users can't reach the page behind it.
      if (e.key !== 'Tab') return;
      const overlay = overlayRef.current;
      if (!overlay) return;
      const focusables = overlay.querySelectorAll<HTMLElement>(FOCUSABLE);
      if (focusables.length === 0) return;
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (active === first || active === overlay) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || active === overlay) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    // Lock background scroll while the dialog is open (ref-counted so stacked
    // dialogs release it only when the last one closes).
    lockScroll();
    // Move focus into the dialog.
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const timer = window.setTimeout(() => {
      overlayRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    }, 0);
    return () => {
      document.removeEventListener('keydown', onKey);
      unlockScroll();
      window.clearTimeout(timer);
      previouslyFocused?.focus?.();
    };
  }, [open, closeOnEscape]);

  // Hold the dialog for its exit animation; focus/scroll effects above still
  // key off `open` so they release the moment the user closes it.
  const { mounted, leaving } = usePresence(open);
  if (!mounted) return null;

  // The size goes through custom properties so `.modal` can still cap it to
  // the viewport in CSS — inline `max-width` cannot be overridden by a media
  // query, so it made wide dialogs unusable on narrow screens.
  const sizeVars = width
    ? ({
        '--modal-width': `${width}px`,
        '--modal-min-width': `${width}px`,
        '--modal-max-width': `${width}px`,
      } as CSSProperties)
    : undefined;

  return createPortal(
    <div
      ref={overlayRef}
      className={`modal-overlay${leaving ? ' leaving' : ''}`}
      onMouseDown={(e) => {
        mouseDownOnOverlay.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        // Ignore clicks during the exit window: focus/scroll locks are already
        // released and a second onClose could double-fire a confirm action.
        if (!leaving && mouseDownOnOverlay.current && e.target === e.currentTarget) {
          onCloseRef.current();
        }
        mouseDownOnOverlay.current = false;
      }}
    >
      <div
        className="modal"
        style={sizeVars}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="modal-header">
          <h2 className="modal-title">{title}</h2>
          <button type="button" className="icon-btn" aria-label={t('common.close')} title={t('common.close')} onClick={() => onCloseRef.current()}>
            <CloseIcon size={15} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-footer">{footer}</footer>}
      </div>
    </div>,
    portalTarget,
  );
}