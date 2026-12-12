import { Button } from '@ergalics/ui';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useT } from '@/i18n';
import { layoutDag } from '@/core/lineage/graph';
import type { LineageGraph } from '@/core/lineage/graph';

const NODE_W = 200;
const NODE_H = 44;

const MAX_LABEL = 26;
const MIN_SCALE = 0.3;
const MAX_SCALE = 3;

function clip(label: string): string {
  return label.length > MAX_LABEL ? `${label.slice(0, MAX_LABEL - 1)}…` : label;
}

/** Result labels read `plugin · id`; split them into a main and a sub line so
 *  the id stays readable instead of being truncated away. */
function splitLabel(label: string): [string, string | null] {
  const at = label.indexOf(' · ');
  if (at <= 0) return [clip(label), null];
  return [clip(label.slice(0, at)), label.slice(at + 3)];
}

const clampScale = (k: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, k));

interface ViewState {
  k: number;
  x: number;
  y: number;
}

interface LineageCanvasProps {
  graph: LineageGraph;
  /**
   * Optional node id to mark as selected (e.g. the last node clicked in an
   * impact-analysis interaction). Purely additive styling hook.
   */
  selectedId?: string | null;
  /** Optional upstream (data source) highlight set of node ids. */
  highlightUpstream?: ReadonlySet<string> | null;
  /** Optional downstream (affected output) highlight set of node ids. */
  highlightDownstream?: ReadonlySet<string> | null;
  /** Optional node click callback (receives the node id). */
  onNodeClick?: (id: string) => void;
}

/**
 * React SVG rendering of the lineage DAG (structure ≠ statistical plot, so
 * the plot engine is intentionally not used). Layout comes from the core
 * `layoutDag`; colors/typography ride on global.css design tokens.
 *
 * The drawing sits in a pan/zoom viewport: wheel or pinch zooms around the
 * cursor, drag pans (mouse, pen and touch all go through pointer events), and
 * the drawing is fitted on first paint so nothing hugs the panel edges.
 */
export function LineageCanvas({
  graph,
  selectedId = null,
  highlightUpstream = null,
  highlightDownstream = null,
  onNodeClick,
}: LineageCanvasProps) {
  const t = useT();
  const markerId = useId();
  const viewportRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<ViewState>({ k: 1, x: 0, y: 0 });
  const [autoFit, setAutoFit] = useState(true);

  const layout = useMemo(
    () =>
      layoutDag(graph, {
        nodeWidth: NODE_W,
        nodeHeight: NODE_H,
        colWidth: 252,
        rowHeight: 62,
        padding: 32,
      }),
    [graph],
  );

  /** Centre the drawing (scaled down if needed) inside the viewport. */
  const fit = useCallback(() => {
    const el = viewportRef.current;
    if (!el || layout.width === 0) return;
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (w === 0 || h === 0) return;
    const k = clampScale(Math.min(1, (w - 8) / layout.width, (h - 8) / layout.height));
    setView({ k, x: (w - layout.width * k) / 2, y: (h - layout.height * k) / 2 });
  }, [layout.width, layout.height]);

  // Re-fit when the drawing changes; keep the user's view on plain resizes.
  useEffect(() => {
    if (autoFit) fit();
  }, [autoFit, fit]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (autoFit) fit();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [autoFit, fit]);

  // Wheel zoom is bound natively: React's synthetic wheel listener is
  // passive, so preventDefault() there would be ignored.
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      setAutoFit(false);
      setView((prev) => {
        const k = clampScale(prev.k * Math.exp(-event.deltaY * 0.0015));
        const ratio = k / prev.k;
        return { k, x: px - (px - prev.x) * ratio, y: py - (py - prev.y) * ratio };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // Pointer gesture state (one finger pans, two fingers pinch).
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const panStart = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);
  const pinchStart = useRef<{
    dist: number;
    k: number;
    cx: number;
    cy: number;
    vx: number;
    vy: number;
  } | null>(null);
  const dragged = useRef(false);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const el = viewportRef.current;
    if (!el) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 1) {
      dragged.current = false;
      panStart.current = { x: event.clientX, y: event.clientY, vx: view.x, vy: view.y };
      pinchStart.current = null;
      el.setPointerCapture?.(event.pointerId);
    } else if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinchStart.current = {
        dist: Math.hypot(a!.x - b!.x, a!.y - b!.y) || 1,
        k: view.k,
        cx: (a!.x + b!.x) / 2,
        cy: (a!.y + b!.y) / 2,
        vx: view.x,
        vy: view.y,
      };
      panStart.current = null;
    }
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const el = viewportRef.current;
    if (!el || !pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointers.current.size >= 2 && pinchStart.current) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y) || 1;
      const start = pinchStart.current;
      const k = clampScale(start.k * (dist / start.dist));
      const rect = el.getBoundingClientRect();
      const cx = (a!.x + b!.x) / 2 - rect.left;
      const cy = (a!.y + b!.y) / 2 - rect.top;
      const ratio = k / start.k;
      setAutoFit(false);
      setView({
        k,
        x: cx - (start.cx - rect.left - start.vx) * ratio,
        y: cy - (start.cy - rect.top - start.vy) * ratio,
      });
      dragged.current = true;
      return;
    }

    const start = panStart.current;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragged.current = true;
    setAutoFit(false);
    setView((prev) => ({ k: prev.k, x: start.vx + dx, y: start.vy + dy }));
  };

  const endPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size === 1) {
      const [point] = [...pointers.current.values()];
      panStart.current = { x: point!.x, y: point!.y, vx: view.x, vy: view.y };
      pinchStart.current = null;
    } else if (pointers.current.size === 0) {
      panStart.current = null;
      pinchStart.current = null;
    }
  };

  const zoomBy = (factor: number) => {
    const el = viewportRef.current;
    if (!el) return;
    const px = el.clientWidth / 2;
    const py = el.clientHeight / 2;
    setAutoFit(false);
    setView((prev) => {
      const k = clampScale(prev.k * factor);
      const ratio = k / prev.k;
      return { k, x: px - (px - prev.x) * ratio, y: py - (py - prev.y) * ratio };
    });
  };

  const resetView = () => {
    setAutoFit(true);
    fit();
  };

  if (graph.nodes.length === 0) return null;

  const byId = new Map(graph.nodes.map((n) => [n.id, n]));

  return (
    <div
      ref={viewportRef}
      className="lineage-viewport"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endPointer}
      onPointerCancel={endPointer}
    >
      {/* Only translate the stage: the zoom lives in the SVG width/height
          attributes so the browser rasterizes the vectors at the final size.
          Scaling with a CSS transform made zoomed-in text blurry. */}
      <div
        className="lineage-stage"
        style={{
          transform: `translate(${Math.round(view.x)}px, ${Math.round(view.y)}px)`,
        }}
      >
        <svg
          className="lineage-svg"
          width={Math.round(layout.width * view.k)}
          height={Math.round(layout.height * view.k)}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          role="img"
          aria-label={t('lineage.graph_label')}
        >
          <defs>
            <marker
              id={markerId}
              viewBox="0 0 8 8"
              refX="7"
              refY="4"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path className="lineage-arrow-head" d="M 0 0 L 8 4 L 0 8 z" />
            </marker>
          </defs>
          {/* edges under nodes */}
          {graph.edges.map((e) => {
            const a = layout.positions[e.from];
            const b = layout.positions[e.to];
            if (!a || !b) return null;
            const x1 = a.x + NODE_W;
            const y1 = a.y + NODE_H / 2;
            const x2 = b.x - 3;
            const y2 = b.y + NODE_H / 2;
            const mx = (x1 + x2) / 2;
            return (
              <path
                key={`${e.from}->${e.to}`}
                className="lineage-edge"
                markerEnd={`url(#${markerId})`}
                d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
              />
            );
          })}

          {graph.nodes.map((n) => {
            const p = layout.positions[n.id];
            if (!p) return null;
            const cls =
              n.kind === 'file'
                ? 'lineage-node lineage-node-file'
                : `lineage-node lineage-node-run${n.failed ? ' lineage-node-failed' : ''}`;
            const classes = [
              cls,
              selectedId === n.id ? 'lineage-node-selected' : '',
              highlightUpstream?.has(n.id) ? 'lineage-node-upstream' : '',
              highlightDownstream?.has(n.id) ? 'lineage-node-downstream' : '',
            ]
              .filter(Boolean)
              .join(' ');
            const [primary, secondary] = splitLabel(byId.get(n.id)?.label ?? n.id);
            return (
              <g
                key={n.id}
                className={classes}
                transform={`translate(${p.x}, ${p.y})`}
                onClick={
                  onNodeClick
                    ? () => {
                        // A pan that ends on a node must not also "click" it.
                        if (dragged.current) return;
                        onNodeClick(n.id);
                      }
                    : undefined
                }
                style={onNodeClick ? { cursor: 'pointer' } : undefined}
              >
                <rect width={NODE_W} height={NODE_H} rx={6} ry={6} />
                {secondary ? (
                  <text>
                    <tspan x={NODE_W / 2} y={19} textAnchor="middle">
                      {primary}
                    </tspan>
                    <tspan
                      x={NODE_W / 2}
                      y={33}
                      textAnchor="middle"
                      className="lineage-node-sub"
                    >
                      {secondary}
                    </tspan>
                  </text>
                ) : (
                  <text x={NODE_W / 2} y={NODE_H / 2 + 4} textAnchor="middle">
                    {primary}
                  </text>
                )}
                <title>{n.label}</title>
              </g>
            );
          })}
        </svg>
      </div>
      <div
        className="lineage-zoom"
        role="group"
        aria-label={t('lineage.zoom')}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <Button unstyled onClick={() => zoomBy(1.25)} aria-label={t('lineage.zoom_in')}>
          +
        </Button>
        <Button unstyled onClick={() => zoomBy(0.8)} aria-label={t('lineage.zoom_out')}>
          −
        </Button>
        <Button unstyled onClick={resetView} aria-label={t('lineage.zoom_reset')}>
          ⟲
        </Button>
      </div>
    </div>
  );
}
