// ==========================================================================
// Ergalics Studio — 2D viewport pan/zoom gestures
//
// Owns the mouse/touch gestures over the shared plugin canvas: one-pointer
// pan, two-finger pinch-zoom, wheel zoom around the cursor, and double-click
// reset. The host-level viewport store lives outside React; the local `vp2d`
// state exists purely to surface a visible zoom badge / reset affordance.
//
// Extracted from CentralArea so the pan/zoom math — especially the
// multi-pointer pinch handling that used to flicker on tablets — stays in one
// reviewable place instead of interleaving with tab/drag bookkeeping.
// ==========================================================================

import { useEffect, useRef, useState } from 'react';
import type { Scene3DHandle } from '@ergalics/plugin-sdk';
import {
  getViewport2d,
  setViewport2d,
  resetViewport2d,
  type Viewport2D,
} from '@/core/viewport2d';
import { rerenderActivePlugin } from '@/stores/pluginStore';

const IDENTITY: Viewport2D = { x: 0, y: 0, scale: 1 };
const MIN_SCALE = 0.1;
const MAX_SCALE = 12;
const WHEEL_SENSITIVITY = 0.0012;

interface Point {
  x: number;
  y: number;
}

/** Midpoint + separation of the first two active touch points. */
function pinchAnchor(points: Iterable<Point>): { dist: number; cx: number; cy: number } {
  const [a, b] = [...points] as [Point | undefined, Point | undefined];
  return {
    dist: Math.max(1, Math.hypot((a?.x ?? 0) - (b?.x ?? 0), (a?.y ?? 0) - (b?.y ?? 0))),
    cx: ((a?.x ?? 0) + (b?.x ?? 0)) / 2,
    cy: ((a?.y ?? 0) + (b?.y ?? 0)) / 2,
  };
}

const clampScale = (n: number): number => Math.min(MAX_SCALE, Math.max(MIN_SCALE, n));

export interface Viewport2dGestures {
  /** Mirrors the out-of-React viewport store for the zoom badge / reset button. */
  vp2d: Viewport2D;
  /** Direct setter used by the badge reset button. */
  setVp2d: React.Dispatch<React.SetStateAction<Viewport2D>>;
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerEnd: (e: React.PointerEvent<HTMLDivElement>) => void;
  onDoubleClick: (e: React.MouseEvent<HTMLDivElement>) => void;
}

/**
 * @param activeId  Active plugin id — changing it resets pan/zoom so gestures
 *                  never leak between plugins.
 */
export function useViewport2dGestures({
  wrapperRef,
  domRef,
  canvasRef,
  scene3dRef,
  activeId,
}: {
  wrapperRef: React.RefObject<HTMLDivElement | null>;
  domRef: React.RefObject<HTMLDivElement | null>;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  scene3dRef: React.RefObject<Scene3DHandle | null>;
  activeId: string | null;
}): Viewport2dGestures {
  const [vp2d, setVp2d] = useState<Viewport2D>(IDENTITY);

  const drag2d = useRef<{ startX: number; startY: number; baseX: number; baseY: number } | null>(null);
  // One finger pans; two fingers pinch-zoom. Tracking every pointer id avoids
  // reading the second finger's moves as pan deltas against the first.
  const touchPoints = useRef<Map<number, Point>>(new Map());
  const pinch = useRef<{ dist: number; cx: number; cy: number } | null>(null);

  // Pan/zoom only on a bare 2D viewport: the 3D canvas owns its input via
  // OrbitControls, and plugin DOM keeps its own pointer interactions.
  const pan2dAllowed = (target: EventTarget | null) =>
    !scene3dRef.current?.isVisible() && target === domRef.current;

  // Cap pan at 2× the host size — enough for off-frame data, never enough to
  // shift a fully empty bitmap into view ("render is broken" false alarm).
  const clampPan = (x: number, y: number): Point => {
    const host = wrapperRef.current;
    if (!host) return { x, y };
    const r = host.getBoundingClientRect();
    const maxX = r.width * 2;
    const maxY = r.height * 2;
    return { x: Math.min(maxX, Math.max(-maxX, x)), y: Math.min(maxY, Math.max(-maxY, y)) };
  };

  const commit = (vp: Viewport2D) => {
    setViewport2d(vp);
    setVp2d(vp);
    rerenderActivePlugin();
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pan2dAllowed(e.target)) return;
    touchPoints.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touchPoints.current.size === 2) {
      // Second finger down: switch from pan to pinch-zoom.
      pinch.current = pinchAnchor(touchPoints.current.values());
      drag2d.current = null;
    } else if (touchPoints.current.size === 1) {
      const v = getViewport2d();
      drag2d.current = { startX: e.clientX, startY: e.clientY, baseX: v.x, baseY: v.y };
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.style.cursor = 'grabbing';
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const tracked = touchPoints.current.get(e.pointerId);
    if (tracked) {
      tracked.x = e.clientX;
      tracked.y = e.clientY;
    }
    if (pinch.current && touchPoints.current.size >= 2) {
      // Pinch: scale around the finger midpoint and follow its translation.
      const anchor = pinchAnchor(touchPoints.current.values());
      const rect = wrapperRef.current?.getBoundingClientRect();
      if (rect) {
        const v = getViewport2d();
        const mx = pinch.current.cx - rect.left;
        const my = pinch.current.cy - rect.top;
        const nx = anchor.cx - rect.left;
        const ny = anchor.cy - rect.top;
        const next = clampScale(v.scale * (anchor.dist / pinch.current.dist));
        const k = next / v.scale;
        const p = clampPan(nx - (mx - v.x) * k + (nx - mx), ny - (my - v.y) * k + (ny - my));
        commit({ x: p.x, y: p.y, scale: next });
      }
      pinch.current = anchor;
      return;
    }
    const drag = drag2d.current;
    if (drag) {
      const v = getViewport2d();
      const p = clampPan(drag.baseX + (e.clientX - drag.startX), drag.baseY + (e.clientY - drag.startY));
      commit({ x: p.x, y: p.y, scale: v.scale });
    } else {
      e.currentTarget.style.cursor = pan2dAllowed(e.target) ? 'grab' : '';
    }
  };

  const onPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const tracked = touchPoints.current.delete(e.pointerId);
    if (!tracked && !drag2d.current && !pinch.current) return;
    if (touchPoints.current.size >= 2) {
      // A third finger lifted; re-anchor the pinch on the remaining two.
      pinch.current = pinchAnchor(touchPoints.current.values());
      return;
    }
    pinch.current = null;
    if (touchPoints.current.size === 1) {
      // One finger left on the glass: resume pan from its position so the
      // view does not jump back to the stale single-finger origin.
      const [p] = [...touchPoints.current.values()] as [Point | undefined];
      const v = getViewport2d();
      drag2d.current = { startX: p!.x, startY: p!.y, baseX: v.x, baseY: v.y };
      return;
    }
    drag2d.current = null;
    e.currentTarget.style.cursor = '';
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* capture may already be released */
    }
  };

  const onDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!pan2dAllowed(e.target)) return;
    resetViewport2d();
    setVp2d(IDENTITY);
    rerenderActivePlugin();
  };

  // Wheel is attached natively with passive:false so preventDefault works.
  useEffect(() => {
    const host = wrapperRef.current;
    if (!host) return;
    const onWheel = (e: WheelEvent) => {
      if (scene3dRef.current?.isVisible()) return;
      if (e.target !== domRef.current) return;
      e.preventDefault();
      if (!canvasRef.current) return;
      const rect = host.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const v = getViewport2d();
      const next = clampScale(v.scale * Math.exp(-e.deltaY * WHEEL_SENSITIVITY));
      const k = next / v.scale;
      // Keep the point under the cursor stationary while zooming.
      commit({ x: px - (px - v.x) * k, y: py - (py - v.y) * k, scale: next });
    };
    host.addEventListener('wheel', onWheel, { passive: false });
    return () => host.removeEventListener('wheel', onWheel);
    // `commit()` closes over module functions + setState (both stable). The
    // refs are stable objects too — listing them only satisfies exhaustive-deps.
  }, [wrapperRef, domRef, canvasRef, scene3dRef]);

  // Reset when the active plugin changes so pan/zoom never leaks between tools.
  useEffect(() => {
    resetViewport2d();
    setVp2d(IDENTITY);
    rerenderActivePlugin();
  }, [activeId]);

  return { vp2d, setVp2d, onPointerDown, onPointerMove, onPointerEnd, onDoubleClick };
}
