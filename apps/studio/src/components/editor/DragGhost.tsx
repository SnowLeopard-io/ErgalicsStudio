// ==========================================================================
// Ergalics Studio — live drag ghost for canvas tab drags
//
// The browser's native HTML5 drag image is a static raster: it cannot grow
// when a split zone lights up, shrink when the pointer leaves the canvas, or
// play a landing animation on drop. This component renders a live DOM card
// instead. It is portalled to <body>, purely visual (`pointer-events: none`),
// and driven imperatively — pointer moves write `transform` straight to the
// node inside a rAF, so dragging never re-renders the workbench or changes a
// drop hit region.
// ==========================================================================

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/i18n';

export interface DragGhostHandle {
  /** Show the card with its new contents, anchored at the pointer. */
  start: (label: string, glyph: string, x: number, y: number) => void;
  /** Re-show after the pointer re-enters the canvas mid-drag. */
  resume: () => void;
  /** Highlight the card while a valid landing zone is hovered. */
  overZone: (active: boolean) => void;
  /** Shrink to the file glyph and fade as the pointer leaves the canvas. */
  exit: () => void;
  /** Pop-and-fade at the drop point. */
  land: () => void;
  /** Release animation: shrink and fade even when the drop was rejected. */
  finish: () => void;
  /** True while a tab / explorer drag owns the ghost — stays true across a
   *  canvas exit so a sibling drop surface can resume the same card. */
  isActive: () => boolean;
}

/**
 * Imperative facade shared by the canvas and the file explorer. The ghost is
 * portalled to <body> and driven without React state, so every drag source
 * can reach the same instance through this module-level handle. Calls are
 * no-ops until the ghost mounts.
 */
let activeHandle: DragGhostHandle | null = null;
export const dragGhost: DragGhostHandle = {
  start: (label, glyph, x, y) => activeHandle?.start(label, glyph, x, y),
  resume: () => activeHandle?.resume(),
  overZone: (active) => activeHandle?.overZone(active),
  exit: () => activeHandle?.exit(),
  land: () => activeHandle?.land(),
  finish: () => activeHandle?.finish(),
  isActive: () => activeHandle?.isActive() ?? false,
};

/** Custom MIME type for internal canvas-tab drags.
 *  Never put internal tab keys in `text/plain`: a drop that misses a split
 *  band lands on Monaco (or any text input), which would insert the raw key
 *  straight into the document. A custom type still satisfies Firefox's
 *  `setData` requirement while being invisible to text editors. */
export const TAB_DRAG_MIME = 'application/x-ergalics-tab';

/** 1x1 transparent image used to suppress the browser's static drag image;
 *  the live DragGhost renders the pointer-following preview instead. */
let transparentDragImage: HTMLImageElement | null = null;
export function hideNativeDragImage(dt: DataTransfer): void {
  if (typeof Image === 'undefined') return;
  if (!transparentDragImage) {
    transparentDragImage = new Image();
    transparentDragImage.src =
      'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  }
  try {
    dt.setDragImage(transparentDragImage, 0, 0);
  } catch {
    /* drag image is a progressive enhancement */
  }
}

export const DragGhost = forwardRef<DragGhostHandle>(function DragGhost(_props, ref) {
  const t = useT();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const labelRef = useRef<HTMLSpanElement | null>(null);
  const glyphRef = useRef<HTMLSpanElement | null>(null);
  const posRef = useRef({ x: 0, y: 0 });
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  // `owned` stays true from start() until finish()/land(): a real drag still
  // owns the ghost. `active` only means "the card is currently shown" — exit()
  // hides the card on canvas-leave while the drag is still owned, so a sibling
  // drop zone (the file explorer) can resume it. `busy` means an exit/land/
  // release animation owns teardown and a later dragend must not cut it short.
  const ownedRef = useRef(false);
  const activeRef = useRef(false);
  const busyRef = useRef(false);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const paint = useCallback(() => {
    rafRef.current = null;
    const el = rootRef.current;
    if (!el) return;
    const { x, y } = posRef.current;
    // Small offset keeps the card clear of the pointer without covering the
    // tab under it; the node itself never participates in hit testing.
    el.style.transform = `translate3d(${x + 14}px, ${y + 14}px, 0)`;
  }, []);

  const queueMove = useCallback(
    (x: number, y: number) => {
      posRef.current = { x, y };
      if (rafRef.current === null) rafRef.current = window.requestAnimationFrame(paint);
    },
    [paint],
  );

  // One capture-phase listener for the whole drag. Capture guarantees we see
  // the coordinates even over the split zone / secondary group that stop
  // propagation for their own drop handling.
  useEffect(() => {
    const onOver = (e: DragEvent) => {
      if (!activeRef.current || busyRef.current) return;
      queueMove(e.clientX, e.clientY);
    };
    window.addEventListener('dragover', onOver, true);
    return () => {
      window.removeEventListener('dragover', onOver, true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    };
  }, [queueMove]);

  // The ghost owns no React state during a drag; the imperative handle is
  // published to the module facade so the sidebar can start the same ghost.
  const handleRef = useRef<DragGhostHandle | null>(null);
  useEffect(
    () => () => {
      if (activeHandle === handleRef.current) activeHandle = null;
    },
    [],
  );

  useImperativeHandle(
    ref,
    () => {
      const resetVisual = (el: HTMLDivElement) => {
        el.classList.remove(
          'is-visible', 'is-exiting', 'is-landing', 'is-over-zone', 'is-releasing',
        );
      };

      const handle: DragGhostHandle = {
        isActive: () => ownedRef.current,
        start(label, glyph, x, y) {
          const el = rootRef.current;
          if (!el) return;
          clearTimer();
          if (rafRef.current !== null) {
            window.cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
          }
          busyRef.current = false;
          ownedRef.current = true;
          activeRef.current = true;
          if (labelRef.current) labelRef.current.textContent = label;
          if (glyphRef.current) glyphRef.current.textContent = glyph;
          el.classList.remove('is-exiting', 'is-landing', 'is-releasing', 'is-over-zone');
          el.classList.add('is-visible');
          posRef.current = { x, y };
          paint();
        },
        resume() {
          const el = rootRef.current;
          if (!el || !ownedRef.current) return;
          // Already fully shown: idempotent, so dragover can call this freely.
          if (activeRef.current && !busyRef.current) return;
          clearTimer();
          busyRef.current = false;
          activeRef.current = true;
          el.classList.remove('is-exiting', 'is-landing', 'is-releasing');
          el.classList.add('is-visible');
        },
        overZone(active) {
          rootRef.current?.classList.toggle('is-over-zone', active);
        },
        exit() {
          // Leaving the canvas only collapses the card; the drag is still
          // owned, so entering another drop surface (the file explorer) can
          // resume the same ghost via resume().
          const el = rootRef.current;
          if (!el || !ownedRef.current || busyRef.current || !activeRef.current) return;
          busyRef.current = true;
          el.classList.remove('is-over-zone');
          el.classList.add('is-exiting');
          clearTimer();
          timerRef.current = window.setTimeout(() => {
            timerRef.current = null;
            el.classList.remove('is-visible', 'is-exiting');
            activeRef.current = false;
            busyRef.current = false;
          }, 260);
        },
        land() {
          const el = rootRef.current;
          if (!el || !ownedRef.current) return;
          clearTimer();
          busyRef.current = true;
          activeRef.current = true;
          el.classList.remove('is-over-zone', 'is-exiting', 'is-releasing');
          el.classList.add('is-visible', 'is-landing');
          timerRef.current = window.setTimeout(() => {
            timerRef.current = null;
            el.classList.remove('is-visible', 'is-landing');
            activeRef.current = false;
            busyRef.current = false;
            ownedRef.current = false;
          }, 300);
        },
        finish() {
          const el = rootRef.current;
          if (!el) return;
          if (!ownedRef.current) {
            clearTimer();
            if (rafRef.current !== null) {
              window.cancelAnimationFrame(rafRef.current);
              rafRef.current = null;
            }
            resetVisual(el);
            activeRef.current = false;
            return;
          }
          // A land()/exit() animation already owns teardown — never cut it
          // short, but end ownership so no later event can resurrect the card.
          if (busyRef.current) {
            ownedRef.current = false;
            return;
          }
          if (activeRef.current) {
            // Pointer released: play a fade-out so the card never just blinks
            // away. Successful drops already called land() and set `busy`.
            busyRef.current = true;
            el.classList.remove('is-over-zone', 'is-exiting', 'is-landing');
            el.classList.add('is-releasing');
            clearTimer();
            timerRef.current = window.setTimeout(() => {
              timerRef.current = null;
              el.classList.remove('is-visible', 'is-releasing');
              activeRef.current = false;
              busyRef.current = false;
              ownedRef.current = false;
            }, 220);
            return;
          }
          clearTimer();
          ownedRef.current = false;
          resetVisual(el);
        },
      };
      handleRef.current = handle;
      activeHandle = handle;
      return handle;
    },
    [clearTimer, paint],
  );

  return createPortal(
    <div ref={rootRef} className="drag-ghost" aria-hidden="true">
      <div className="drag-ghost-card">
        <span ref={glyphRef} className="drag-ghost-glyph">▧</span>
        <span className="drag-ghost-meta">
          <span ref={labelRef} className="drag-ghost-label" />
          <span className="drag-ghost-hint">{t('ux.drag.split_hint')}</span>
        </span>
      </div>
    </div>,
    document.body,
  );
});
