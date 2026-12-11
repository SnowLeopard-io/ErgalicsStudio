// ==========================================================================
// Ergalics Studio — touch → HTML5 drag shim
//
// Touch browsers never fire the native `dragstart` / `dragover` / `drop` trio,
// so a tablet cannot move a tab into a split or drag a workspace file at all.
// This shim watches a long-press on any `[draggable]` element and replays the
// same events with a real DataTransfer. Everything downstream — the live
// DragGhost, split bands, tab reorder, file routing — keeps its existing
// handlers; no drop logic is duplicated.
//
// A short move before the long-press completes is treated as scrolling and
// cancels the gesture. Once armed, `touchmove` is prevented so the list does
// not scroll under the finger, and pointer samples are coalesced into one
// event per animation frame to avoid jank on high-rate touch panels.
// ==========================================================================

const LONG_PRESS_MS = 200;
const MOVE_TOLERANCE = 10;

interface TouchDragState {
  pointerId: number;
  source: HTMLElement;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  timer: number | null;
  active: boolean;
  dataTransfer: DataTransfer;
  /** Elements currently "entered", so dragleave can be replayed faithfully. */
  entered: Set<EventTarget>;
}

let state: TouchDragState | null = null;
let frame = 0;

function dragEvent(
  type: string,
  x: number,
  y: number,
  dataTransfer: DataTransfer,
): DragEvent {
  return new DragEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    dataTransfer,
  });
}

/** Ancestor chain from the hit element up to (but excluding) the document. */
function chainOf(el: Element): HTMLElement[] {
  const chain: HTMLElement[] = [];
  for (let node: Element | null = el; node && node !== document.documentElement; node = node.parentElement) {
    chain.push(node as HTMLElement);
  }
  return chain;
}

function emitDragOver(s: TouchDragState): void {
  const hit = document.elementFromPoint(s.lastX, s.lastY);
  if (!hit) return;
  const chain = chainOf(hit);
  const next = new Set<EventTarget>(chain);

  // Leave elements that are no longer under the finger so onDragLeave can
  // clear split bands / drop targets exactly as it does for a mouse.
  for (const el of Array.from(s.entered)) {
    if (!next.has(el)) {
      el.dispatchEvent(dragEvent('dragleave', s.lastX, s.lastY, s.dataTransfer));
    }
  }
  for (const el of chain) {
    if (!s.entered.has(el)) {
      el.dispatchEvent(dragEvent('dragenter', s.lastX, s.lastY, s.dataTransfer));
    }
  }
  s.entered = next;
  hit.dispatchEvent(dragEvent('dragover', s.lastX, s.lastY, s.dataTransfer));
}

function flush(): void {
  frame = 0;
  if (state?.active) emitDragOver(state);
}

function scheduleOver(_s: TouchDragState): void {
  if (frame === 0) frame = window.requestAnimationFrame(flush);
}

function arm(s: TouchDragState): void {
  if (state !== s) return;
  s.timer = null;
  s.active = true;
  // beginTabDrag / explorer dragstart add this class themselves; the shim's
  // own marker only exists to make the touch-state easy to inspect.
  s.source.classList.add('is-touch-dragging');
  s.source.dispatchEvent(
    dragEvent('dragstart', s.startX, s.startY, s.dataTransfer),
  );
  scheduleOver(s);
}

function reset(s: TouchDragState, kind: 'drop' | 'cancel'): void {
  if (s.timer !== null) window.clearTimeout(s.timer);
  if (frame !== 0) {
    window.cancelAnimationFrame(frame);
    frame = 0;
  }
  if (!s.active) return;
  if (kind === 'drop') {
    const hit = document.elementFromPoint(s.lastX, s.lastY);
    if (hit) hit.dispatchEvent(dragEvent('drop', s.lastX, s.lastY, s.dataTransfer));
  }
  s.source.dispatchEvent(dragEvent('dragend', s.lastX, s.lastY, s.dataTransfer));
  s.source.classList.remove('is-touch-dragging');
}

/** Install once for the workbench; returns a cleanup that ends any live drag. */
export function installTouchDrag(): () => void {
  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType !== 'touch' || !e.isPrimary || state) return;
    const target = e.target;
    if (!(target instanceof Element)) return;
    const source = target.closest<HTMLElement>('[draggable="true"]');
    if (!source || typeof DataTransfer === 'undefined') return;

    const s: TouchDragState = {
      pointerId: e.pointerId,
      source,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      timer: window.setTimeout(() => arm(s), LONG_PRESS_MS),
      active: false,
      dataTransfer: new DataTransfer(),
      entered: new Set(),
    };
    state = s;
  };

  const onPointerMove = (e: PointerEvent) => {
    const s = state;
    if (!s || e.pointerId !== s.pointerId) return;
    s.lastX = e.clientX;
    s.lastY = e.clientY;
    if (!s.active) {
      const moved = Math.hypot(e.clientX - s.startX, e.clientY - s.startY);
      if (moved > MOVE_TOLERANCE) {
        // A swipe, not a drag: let the browser scroll the list.
        if (s.timer !== null) window.clearTimeout(s.timer);
        state = null;
      }
      return;
    }
    scheduleOver(s);
  };

  const onPointerUp = (e: PointerEvent) => {
    const s = state;
    if (!s || e.pointerId !== s.pointerId) return;
    reset(s, 'drop');
    state = null;
    // A long-press drag must not also fire the row's onClick (which would
    // open the file in addition to the drop). Swallow exactly one click.
    if (s.active) {
      const swallow = (ev: MouseEvent) => {
        ev.preventDefault();
        ev.stopPropagation();
      };
      document.addEventListener('click', swallow, { capture: true, once: true });
      window.setTimeout(
        () => document.removeEventListener('click', swallow, true),
        350,
      );
    }
  };

  const onPointerCancel = (e: PointerEvent) => {
    const s = state;
    if (!s || e.pointerId !== s.pointerId) return;
    reset(s, 'cancel');
    state = null;
  };

  // pointermove's preventDefault only suppresses compatibility mouse events;
  // scrolling is governed by touchmove, which must be non-passive.
  const onTouchMove = (e: TouchEvent) => {
    if (state?.active) e.preventDefault();
  };

  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('pointermove', onPointerMove, true);
  document.addEventListener('pointerup', onPointerUp, true);
  document.addEventListener('pointercancel', onPointerCancel, true);
  document.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });

  return () => {
    if (state) {
      reset(state, 'cancel');
      state = null;
    }
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('pointermove', onPointerMove, true);
    document.removeEventListener('pointerup', onPointerUp, true);
    document.removeEventListener('pointercancel', onPointerCancel, true);
    document.removeEventListener('touchmove', onTouchMove, true);
  };
}
