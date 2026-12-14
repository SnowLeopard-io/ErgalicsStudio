// ==========================================================================
// Ergalics Studio — tab-strip motion & transient tab states
//
// Owns every animation concern of the workbench tab strip:
//   • reorder FLIP (slide a tab from its old slot to the new one),
//   • landing highlight (a dropped tab briefly settles into place),
//   • close animation (keep a tab mounted while it shrinks/fades),
//   • strip panning via wheel / drag and auto-scroll of the active tab.
//
// All timers live here and are cleared on unmount, so a tab close or drag can
// never leave a stale timeout firing into an unmounted workbench.
// ==========================================================================

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

const prefersReducedMotion = () =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const SELECTOR = '.central-tool-tab[data-tab-key]';

export interface TabAnimations {
  /** Key of the tab that just landed (drives the `is-landed` highlight). */
  landedKey: string | null;
  /** Keys kept mounted after a close request until their fade-out finishes. */
  closingKeys: Set<string>;
  /** Ref callback for the strip element; installs/removes its pan listeners. */
  setTabStripEl: (el: HTMLDivElement | null) => void;
  /** Snapshot tab slot positions before a reorder commits. */
  captureTabPositions: () => void;
  /** Remember which tab the user just dropped, for the landing slide. */
  markDropped: (key: string) => void;
  /** Mark a tab as freshly landed (ghost fade-in + strip settle). */
  markLanded: (key: string) => void;
  /** Close a tab after its disappear animation (no-op if already closing). */
  closeTabAnimated: (key: string) => void;
}

export function useTabAnimations({
  tabs,
  activeTab,
  closeTab,
}: {
  /** Ordered tab list — its identity drives the FLIP layout effect. */
  tabs: readonly { key: string }[];
  activeTab: string | null;
  closeTab: (key: string) => void;
}): TabAnimations {
  const [landedKey, setLandedKey] = useState<string | null>(null);
  const landedTimer = useRef<number | null>(null);
  const [closingKeys, setClosingKeys] = useState<Set<string>>(() => new Set());
  const closeTimers = useRef<Map<string, number>>(new Map());

  const tabStripRef = useRef<HTMLDivElement | null>(null);
  const tabStripCleanupRef = useRef<(() => void) | null>(null);
  const tabFlipPrevRef = useRef<Map<string, number> | null>(null);
  const lastDroppedTabRef = useRef<string | null>(null);

  // Clear every pending timer on unmount.
  useEffect(() => {
    const timers = closeTimers.current;
    return () => {
      if (landedTimer.current !== null) window.clearTimeout(landedTimer.current);
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
      tabStripCleanupRef.current?.();
    };
  }, []);

  const captureTabPositions = useCallback(() => {
    const strip = tabStripRef.current;
    if (!strip) return;
    const positions = new Map<string, number>();
    strip.querySelectorAll<HTMLElement>(SELECTOR).forEach((el) => {
      positions.set(el.dataset.tabKey ?? '', el.offsetLeft);
    });
    tabFlipPrevRef.current = positions;
  }, []);

  const markDropped = useCallback((key: string) => {
    lastDroppedTabRef.current = key;
  }, []);

  // FLIP: slide each tab from its previous slot to the committed position.
  useLayoutEffect(() => {
    const before = tabFlipPrevRef.current;
    tabFlipPrevRef.current = null;
    if (!before || before.size === 0 || prefersReducedMotion()) return;
    const strip = tabStripRef.current;
    if (!strip) return;
    const dropped = lastDroppedTabRef.current;
    lastDroppedTabRef.current = null;
    strip.querySelectorAll<HTMLElement>(SELECTOR).forEach((el) => {
      if (typeof el.animate !== 'function') return;
      const prev = before.get(el.dataset.tabKey ?? '');
      if (prev === undefined) return;
      const dx = prev - el.offsetLeft;
      if (Math.abs(dx) < 1) return;
      const isDropped = el.dataset.tabKey === dropped;
      el.animate(
        isDropped
          ? [
              { transform: `translate(${dx}px, -3px) scale(1.02)`, opacity: 0.82 },
              { transform: 'translate(0, 0) scale(1)', opacity: 1 },
            ]
          : [{ transform: `translateX(${dx}px)` }, { transform: 'translateX(0)' }],
        { duration: isDropped ? 260 : 210, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      );
    });
  }, [tabs]);

  // Strip panning: wheel (vertical delta → horizontal) and mouse drag. A small
  // movement threshold keeps tab clicks working while dragging pans the row.
  // Toggle edge-fade classes so the user can tell the strip continues past
  // either edge. Works for wheel, drag and native touch scrolling alike via
  // the scroll event; ResizeObserver covers viewport / panel-width changes.
  const updateOverflow = useCallback(() => {
    const el = tabStripRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    el.classList.toggle('has-overflow-left', el.scrollLeft > 1);
    el.classList.toggle('has-overflow-right', el.scrollLeft < max - 1);
  }, []);

  const setTabStripEl = useCallback((el: HTMLDivElement | null) => {
    tabStripCleanupRef.current?.();
    tabStripCleanupRef.current = null;
    tabStripRef.current = el;
    if (!el) return;
    let dragging = false;
    let moved = false;
    let suppressClick = false;
    let startX = 0;
    let startScroll = 0;
    // Damped wheel panning: a raw wheel notch (~100-120px) is scaled down and
    // glided toward a target with a short rAF ease, so one tick moves the tab
    // strip a small readable distance instead of jumping across several tabs.
    const WHEEL_DAMPING = 0.35;
    let target = el.scrollLeft;
    let raf = 0;
    const glide = () => {
      const distance = target - el.scrollLeft;
      if (Math.abs(distance) < 0.5) {
        el.scrollLeft = target;
        raf = 0;
        return;
      }
      el.scrollLeft += distance * 0.25;
      raf = requestAnimationFrame(glide);
    };
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 1) return;
      const raw = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!raw) return;
      e.preventDefault();
      if (!raf) target = el.scrollLeft;
      const max = el.scrollWidth - el.clientWidth;
      target = Math.max(0, Math.min(max, target + raw * WHEEL_DAMPING));
      if (!raf) raf = requestAnimationFrame(glide);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      // Cancel an in-flight wheel glide and adopt the real position so the
      // drag starts from where the strip actually is, not a stale target.
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      target = el.scrollLeft;
      // A press on a tab starts a native HTML5 drag (tab reorder); capturing
      // the pointer here would suppress it, so leave tab presses to the drag.
      if ((e.target as HTMLElement | null)?.closest?.('.central-tool-tab')) return;
      dragging = true;
      moved = false;
      startX = e.clientX;
      startScroll = el.scrollLeft;
    };
    el.addEventListener('pointerdown', onPointerDown);
    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      if (!moved && Math.abs(dx) > 4) {
        moved = true;
        el.setPointerCapture(e.pointerId);
        el.classList.add('is-dragging');
      }
      if (moved) el.scrollLeft = startScroll - dx;
    };
    el.addEventListener('pointermove', onPointerMove);
    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      el.classList.remove('is-dragging');
      suppressClick = moved; // a drag ending over a tab must not activate it
    };
    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);
    const onClickCapture = (e: MouseEvent) => {
      if (!suppressClick) return;
      suppressClick = false;
      e.stopPropagation();
      e.preventDefault();
    };
    el.addEventListener('click', onClickCapture, true);
    el.addEventListener('scroll', updateOverflow, { passive: true });
    const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(updateOverflow) : null;
    resizeObserver?.observe(el);
    updateOverflow();
    tabStripCleanupRef.current = () => {
      el.removeEventListener('wheel', onWheel);
      if (raf) cancelAnimationFrame(raf);
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerup', endDrag);
      el.removeEventListener('pointercancel', endDrag);
      el.removeEventListener('click', onClickCapture, true);
      el.removeEventListener('scroll', updateOverflow);
      resizeObserver?.disconnect();
    };
  }, [updateOverflow]);

  // Keep the active tab visible when switching tabs or opening beyond the edge.
  useEffect(() => {
    const el = tabStripRef.current;
    if (el) updateOverflow();
    if (!el || !activeTab) return;
    el.querySelector<HTMLElement>('.central-tool-tab.active')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeTab, tabs.length, updateOverflow]);

  const markLanded = useCallback((key: string) => {
    setLandedKey(key);
    if (landedTimer.current !== null) window.clearTimeout(landedTimer.current);
    landedTimer.current = window.setTimeout(() => {
      setLandedKey(null);
      landedTimer.current = null;
    }, 420);
  }, []);

  const closeTabAnimated = useCallback(
    (key: string) => {
      if (prefersReducedMotion() || closeTimers.current.has(key)) {
        if (!closeTimers.current.has(key)) closeTab(key);
        return;
      }
      setClosingKeys((prev) => new Set(prev).add(key));
      const timer = window.setTimeout(() => {
        closeTimers.current.delete(key);
        setClosingKeys((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
        closeTab(key);
      }, 190);
      closeTimers.current.set(key, timer);
    },
    [closeTab],
  );

  return {
    landedKey,
    closingKeys,
    setTabStripEl,
    captureTabPositions,
    markDropped,
    markLanded,
    closeTabAnimated,
  };
}
