import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { IconButton } from './button';

export interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  /** Host-specific layout on the popup, scoped to this dialog. */
  className?: string;
  /** Preferred width in px. The viewport width always wins (see `.modal`). */
  width?: number;
  /** A separate picker stacked above the dialog can own Escape. */
  closeOnEscape?: boolean;
  closeLabel: string;
  closeIcon: ReactNode;
}

function portalTarget() {
  return (document.fullscreenElement as HTMLElement | null) ?? document.body;
}

function subscribeToFullscreen(notify: () => void) {
  document.addEventListener('fullscreenchange', notify);
  return () => document.removeEventListener('fullscreenchange', notify);
}

function ModalPortal({ children }: { children: ReactNode }) {
  // Read on mount so entering fullscreen while closed never mounts a form
  // in the wrong container first. The body escapes lower stacking contexts.
  const container = useSyncExternalStore(subscribeToFullscreen, portalTarget, () => null);
  return <Dialog.Portal container={container} keepMounted>{children}</Dialog.Portal>;
}

export function Modal({
  open, title, onClose, children, footer, className, width, closeOnEscape = true, closeLabel, closeIcon,
}: ModalProps) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const pressedOverlay = useRef(false);

  // Keep the exit animation visible while Base UI releases modal interactions.
  // A quick reopen cancels the pending removal and reuses the same contents.
  const [present, setPresent] = useState(open);
  useEffect(() => {
    if (open) {
      setPresent(true);
    } else if (present) {
      const timer = window.setTimeout(() => setPresent(false), 180);
      return () => window.clearTimeout(timer);
    }
  }, [open, present]);
  if (!open && !present) return null;

  // Inline min/max-width would override the narrow viewport media query.
  const size = width ? {
    '--modal-width': `${width}px`,
    '--modal-min-width': `${width}px`,
    '--modal-max-width': `${width}px`,
  } as CSSProperties : undefined;

  return (
    <Dialog.Root
      open={open}
      disablePointerDismissal
      onOpenChange={(next, details) => {
        if (next || !open || (details.reason === 'escape-key' && !closeOnEscape)) {
          details.cancel();
          return;
        }
        onClose();
      }}
    >
      <ModalPortal>
        <Dialog.Viewport
          className={open ? 'modal-overlay' : 'modal-overlay leaving'}
          hidden={false}
          inert={!open}
          onMouseDown={(event) => {
            pressedOverlay.current = event.target === event.currentTarget;
          }}
          onClick={(event) => {
            // Dragging a text selection out of the popup must never dismiss it.
            const dismiss = pressedOverlay.current && event.target === event.currentTarget;
            pressedOverlay.current = false;
            if (open && dismiss) onClose();
          }}
        >
          <Dialog.Popup
            className={className ? `modal ${className}` : 'modal'}
            style={size}
            aria-modal="true"
            aria-label={title}
            hidden={false}
            initialFocus={closeButton}
            onClick={(event) => event.stopPropagation()}
          >
            <header className="modal-header">
              <Dialog.Title className="modal-title">{title}</Dialog.Title>
              <Dialog.Close
                ref={closeButton}
                render={<IconButton type="button" aria-label={closeLabel} title={closeLabel} />}
              >
                {closeIcon}
              </Dialog.Close>
            </header>
            <div className="modal-body">{children}</div>
            {footer && <footer className="modal-footer">{footer}</footer>}
          </Dialog.Popup>
        </Dialog.Viewport>
      </ModalPortal>
    </Dialog.Root>
  );
}
