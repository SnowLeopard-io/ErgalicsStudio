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
}

export const DragGhost = forwardRef<DragGhostHandle>(function DragGhost(_props, ref) {
  const t = useT();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const labelRef = useRef<HTMLSpanElement | null>(null);
  const glyphRef = useRef<HTMLSpanElement | null>(null);
  const posRef = useRef({ x: 0, y: 0 });
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  // `busy` means an exit/land animation owns the teardown, so a later dragend
  // must not cut it short. `active` means a tab drag is currently in flight.
  const busyRef = useRef(false);
  const activeRef = useRef(false);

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

  useImperativeHandle(
    ref,
    () => ({
      start(label, glyph, x, y) {
        const el = rootRef.current;
        if (!el) return;
        clearTimer();
        if (rafRef.current !== null) {
          window.cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
        busyRef.current = false;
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
        if (!el) return;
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
        const el = rootRef.current;
        if (!el || !activeRef.current || busyRef.current) return;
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
        if (!el || !activeRef.current) return;
        clearTimer();
        busyRef.current = true;
        el.classList.remove('is-over-zone', 'is-exiting');
        el.classList.add('is-landing');
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          el.classList.remove('is-visible', 'is-landing');
          activeRef.current = false;
          busyRef.current = false;
        }, 300);
      },
      finish() {
        const el = rootRef.current;
        if (!el || busyRef.current) return;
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
          }, 220);
          return;
        }
        clearTimer();
        if (rafRef.current !== null) {
          window.cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
        el.classList.remove('is-visible', 'is-exiting', 'is-landing', 'is-over-zone', 'is-releasing');
      },
    }),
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
