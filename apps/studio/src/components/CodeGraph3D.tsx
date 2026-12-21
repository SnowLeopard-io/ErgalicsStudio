// ==========================================================================
// Settings → About easter egg: the project as a slowly turning constellation.
//
// Every exported function is a node; every import that references one of
// those exports is an edge. The graph itself is generated offline by
// scripts/build-code-graph.mjs (TypeScript AST, no compiler in the bundle),
// and the rendering reuses the host's Scene3DHandle — the same camera,
// orbit controls, keyboard navigation and GPU lifecycle as the 3D plugins.
//
// Everything heavy (JSON, three, scene3d) is imported only while the overlay
// is open, so the ordinary Settings page pays none of the cost.
// ==========================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/i18n';
import { CloseIcon } from './icons';
import type { Scene3DHandle } from '@ergalics/plugin-sdk';
import type * as THREE from 'three';

// Exit animations must be skipped when motion is disabled, otherwise the
// deferred unmount would leave an invisible delay before the overlay closes.
function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  const motion = document.documentElement.dataset.motion;
  return motion === 'off' || motion === 'reduced' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

type NodeTuple = [name: string, file: number, pkg: number, line: number];
type EdgeTuple = [source: number, dependent: number];

interface CodeGraph {
  version: number;
  generatedAt: string;
  files: string[];
  packages: string[];
  nodes: NodeTuple[];
  edges: EdgeTuple[];
}

interface SceneState {
  handle: Scene3DHandle;
  nodeColors: THREE.BufferAttribute;
  edgeColors: THREE.InterleavedBufferAttribute;
  baseNodeColors: Float32Array;
  baseEdgeColors: Float32Array;
  positions: Float32Array;
}

interface Traversal {
  nodes: Set<number>;
  edges: Set<number>;
  direct: number[];
}

const PACKAGE_COLORS: Record<string, number> = {
  studio: 0x67e8f9,
  plugins: 0xa78bfa,
  ui: 0xfbbf24,
  'sci-kernels': 0x34d399,
  'plugin-sdk': 0x60a5fa,
  'plugin-signing': 0xfb7185,
  website: 0x5eead4,
};
const FALLBACK_COLOR = 0x94a3b8;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/** Walk every directed edge reachable from the node, breadth first. The
 *  graph is sparse (median reachable set is a handful of functions), so a
 *  click can honestly show *all* paths without a depth cap. */
function traverse(start: number, outward: Map<number, Array<[number, number]>>): Traversal {
  const nodes = new Set<number>([start]);
  const edges = new Set<number>();
  const direct = (outward.get(start) ?? []).map(([to]) => to);
  let frontier = [start];
  while (frontier.length > 0) {
    const next: number[] = [];
    for (const current of frontier) {
      for (const [to, edgeIndex] of outward.get(current) ?? []) {
        edges.add(edgeIndex);
        if (!nodes.has(to)) {
          nodes.add(to);
          next.push(to);
        }
      }
    }
    frontier = next;
  }
  return { nodes, edges, direct };
}

/** Index directed steps once, instead of scanning every edge on each click. */
function directedEdges(graph: CodeGraph, reverse: boolean) {
  const outward = new Map<number, Array<[number, number]>>();
  graph.edges.forEach(([source, dependent], edgeIndex) => {
    const from = reverse ? dependent : source;
    const to = reverse ? source : dependent;
    const list = outward.get(from) ?? [];
    list.push([to, edgeIndex]);
    outward.set(from, list);
  });
  return outward;
}

export function CodeGraph3D({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [graph, setGraph] = useState<CodeGraph | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [sceneReady, setSceneReady] = useState(false);
  const [expandedCount, setExpandedCount] = useState(0);
  // Deferred unmount so enter/exit animations can play before React removes
  // the node. `closing` covers the whole overlay; `panelClosing` covers the
  // floating detail card so its own exit animation is not cut short.
  const [closing, setClosing] = useState(false);
  const [panelClosing, setPanelClosing] = useState(false);
  const closeTimerRef = useRef<number | null>(null);
  const panelTimerRef = useRef<number | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<SceneState | null>(null);
  const focusRef = useRef<[number, number, number] | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const layoutRef = useRef<{
    display: Float32Array;
    from: Float32Array;
    to: Float32Array;
    start: number;
    duration: number;
    edgePositions: Float32Array;
    edgeAttr: THREE.InterleavedBufferAttribute;
    nodeAttr: THREE.BufferAttribute;
  } | null>(null);
  const flowRef = useRef<{
    points: THREE.Points;
    geometry: THREE.BufferGeometry;
    positions: Float32Array;
    attr: THREE.BufferAttribute;
    edges: number[];
  } | null>(null);
  const expandedRef = useRef<Map<number, number[]>>(new Map());
  const collapseAllRef = useRef<() => void>(() => {});
  // Fired by selection / expansion to emit an expanding energy ripple at a
  // node. Implemented inside the scene effect, called from outside React's
  // scene lifecycle.
  const pulseRef = useRef<(index: number, color: number, big?: boolean) => void>(() => {});
  // Nodes whose labels must always show: the selection plus its direct
  // upstream/downstream. Updated from the paths effect, consumed by the
  // label scanner so selected functions are never left unmarked.
  const pinnedLabelsRef = useRef<Set<number>>(new Set());

  // Load the generated graph and the 3D kernel only while the overlay is up.
  useEffect(() => {
    let cancelled = false;
    void import('@/data/code-graph.json').then((mod) => {
      if (!cancelled) setGraph(mod.default as unknown as CodeGraph);
    });
    return () => { cancelled = true; };
  }, []);

  // Play the exit animation, then really unmount. Under reduced motion the
  // CSS animation is disabled, so we skip the wait entirely.
  const requestClose = useCallback(() => {
    if (closeTimerRef.current !== null) return;
    if (prefersReducedMotion()) {
      onClose();
      return;
    }
    setClosing(true);
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      onClose();
    }, 300);
  }, [onClose]);

  // Close the detail card with its exit animation before dropping selection.
  const requestClosePanel = useCallback(() => {
    if (panelTimerRef.current !== null) return;
    if (prefersReducedMotion()) {
      setSelected(null);
      return;
    }
    setPanelClosing(true);
    panelTimerRef.current = window.setTimeout(() => {
      panelTimerRef.current = null;
      setSelected(null);
      setPanelClosing(false);
    }, 220);
  }, []);

  // Clear any pending close timer if the component unmounts mid-animation.
  useEffect(() => () => {
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    if (panelTimerRef.current !== null) window.clearTimeout(panelTimerRef.current);
  }, []);

  // Re-selecting a node while the card is animating out cancels the close.
  useEffect(() => {
    if (selected !== null && panelTimerRef.current !== null) {
      window.clearTimeout(panelTimerRef.current);
      panelTimerRef.current = null;
      setPanelClosing(false);
    }
  }, [selected]);

  useEffect(() => {
    searchRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Esc closes the detail card first when it is open, otherwise the stage.
      if (selected !== null && panelTimerRef.current === null) requestClosePanel();
      else requestClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [requestClose, requestClosePanel, selected]);

  const directions = useMemo(() => {
    if (!graph) return null;
    return { usedBy: directedEdges(graph, false), uses: directedEdges(graph, true) };
  }, [graph]);

  // ---------------------------------------------------------------------
  // Scene construction. Positions are deterministic: each package owns a
  // cluster on a fibonacci sphere, and its functions form a fuzzy globe
  // around that centre. No physics tick, no per-frame allocation.
  // ---------------------------------------------------------------------
  useEffect(() => {
    if (!graph || !hostRef.current) return;
    let cancelled = false;
    let cleanup: (() => void) | undefined;

    void (async () => {
      const THREE = await import('three');
      const { createScene3D } = await import('@/core/scene3d');
      const { LineSegments2 } = await import('three/examples/jsm/lines/LineSegments2.js');
      const { LineSegmentsGeometry } = await import('three/examples/jsm/lines/LineSegmentsGeometry.js');
      const { LineMaterial } = await import('three/examples/jsm/lines/LineMaterial.js');
      if (cancelled || !hostRef.current) return;

      const handle = createScene3D(hostRef.current);
      handle.setVisible(true);
      const { camera, controls, scene, renderer } = handle;
      // Immersive view: place the camera *inside* the cloud so functions wrap
      // around the viewer. A wider field of view wraps the periphery instead
      // of framing the map from outside. Orbiting still pivots on the origin,
      // so the viewer stays embedded while rotating.
      camera.position.set(0, 6, 28);
      camera.fov = 72;
      camera.updateProjectionMatrix();
      controls.target.set(0, 0, 0);
      controls.update();

      // The engineering grid/axes are useful for CAD, not for a star map.
      for (const child of [...scene.children]) {
        if (child.type === 'GridHelper' || child.type === 'AxesHelper') child.visible = false;
      }
      // Transparent clear colour lets the CSS nebula behind the canvas show
      // through — a painted background would flatten the depth of the scene.
      scene.background = null;
      renderer.setClearColor(0x000000, 0);
      // The shared kernel uses ACES filmic tone mapping for CAD scenes; that
      // compresses additive glow into mud and makes thin lines vanish at some
      // angles. A constellation wants linear sRGB output so emissive colours
      // and fat lines stay vivid. Restore the previous value on cleanup.
      const previousToneMapping = renderer.toneMapping;
      renderer.toneMapping = THREE.NoToneMapping;

      const reduced =
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
        document.documentElement.dataset.motion === 'off';
      controls.autoRotate = !reduced;
      controls.autoRotateSpeed = 0.35;

      const nodeCount = graph.nodes.length;
      const positions = new Float32Array(nodeCount * 3);
      const baseNodeColors = new Float32Array(nodeCount * 3);
      const counters = new Array<number>(graph.packages.length).fill(0);

      // Each package is a flat, wispy nebula rather than a tight globe. The
      // centres sit on a modest ring and the clouds overlap at their edges, so
      // the map reads as a few drifting sheets instead of isolated balls.
      const centers = graph.packages.map((_, pi) => {
        const theta = GOLDEN_ANGLE * pi;
        const ring = 40;
        return [Math.cos(theta) * ring, Math.sin(pi * 1.7) * 11, Math.sin(theta) * ring] as [number, number, number];
      });

      // Deterministic gaussian deviate — a dense core with a soft, sparse
      // fringe. Spreading nodes through the volume (instead of a shell) keeps
      // them from stacking into a blown-out white disc.
      const hash = (n: number) => {
        const s = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
        return s - Math.floor(s);
      };
      const gauss = (n: number) => {
        const u = Math.max(1e-6, hash(n));
        const v = hash(n + 0.5);
        return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
      };

      // Node degree, so leaf functions (no imports in or out) can be dimmed.
      // Most are plugin default exports aggregated through arrays, which the
      // static function-body scan cannot link — real data, but visually noisy.
      const nodeDegree = new Uint8Array(nodeCount);
      for (const [source, dependent] of graph.edges) {
        if (source < nodeCount && (nodeDegree[source] ?? 0) < 255) nodeDegree[source] = (nodeDegree[source] ?? 0) + 1;
        if (dependent < nodeCount && (nodeDegree[dependent] ?? 0) < 255) nodeDegree[dependent] = (nodeDegree[dependent] ?? 0) + 1;
      }
      const leafTint = 0.42;

      const colorCache = new Map<string, THREE.Color>();
      const colorFor = (pkg: string | undefined) => {
        const key = pkg ?? '';
        let color = colorCache.get(key);
        if (!color) {
          color = new THREE.Color(PACKAGE_COLORS[key] ?? FALLBACK_COLOR);
          colorCache.set(key, color);
        }
        return color;
      };

      for (let i = 0; i < nodeCount; i++) {
        const node = graph.nodes[i];
        if (!node) continue;
        const pkg = Math.min(Math.max(node[2], 0), centers.length - 1);
        const center: [number, number, number] = centers[pkg] ?? [0, 0, 0];
        const index = counters[pkg] ?? 0;
        counters[pkg] = index + 1;
        const seed = i + 1;
        // Flatten along Y into a sheet; rotate X/Z by the package angle so
        // neighbouring clouds do not all align to the same axis.
        const spread = 16;
        const gx = gauss(seed * 3) * spread;
        const gz = gauss(seed * 3 + 1) * spread;
        const gy = gauss(seed * 3 + 2) * spread * 0.32;
        const angle = pkg * 0.9;
        const ca = Math.cos(angle);
        const sa = Math.sin(angle);
        positions[i * 3] = center[0] + gx * ca - gz * sa;
        positions[i * 3 + 1] = center[1] + gy;
        positions[i * 3 + 2] = center[2] + gx * sa + gz * ca;
        const color = colorFor(graph.packages[pkg]);
        const tint = (nodeDegree[i] ?? 0) === 0 ? leafTint : 1;
        baseNodeColors[i * 3] = color.r * tint;
        baseNodeColors[i * 3 + 1] = color.g * tint;
        baseNodeColors[i * 3 + 2] = color.b * tint;
      }

      const nodeGeometry = new THREE.BufferGeometry();
      nodeGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const nodeColors = new THREE.BufferAttribute(baseNodeColors.slice(), 3);
      nodeGeometry.setAttribute('color', nodeColors);
      nodeGeometry.computeBoundingSphere();

      // Crisp filled circles — a particle should read as a particle, not as
      // a soft halo. The small canvas only supplies an anti-aliased outline.
      const dotCanvas = document.createElement('canvas');
      dotCanvas.width = dotCanvas.height = 32;
      const ctx = dotCanvas.getContext('2d');
      if (ctx) {
        ctx.beginPath();
        ctx.arc(16, 16, 13, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
      }
      const dotTexture = new THREE.CanvasTexture(dotCanvas);
      const nodeMaterial = new THREE.PointsMaterial({
        size: 3.0,
        map: dotTexture,
        vertexColors: true,
        transparent: true,
        // Kept well below 1: thousands of additive points overlap in the
        // dense core, so a high opacity saturates the centre to flat white.
        opacity: 0.5,
        alphaTest: 0.08,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
      });
      const points = new THREE.Points(nodeGeometry, nodeMaterial);
      points.frustumCulled = false;
      scene.add(points);

      const edgePositions = new Float32Array(graph.edges.length * 6);
      const baseEdgeColors = new Float32Array(graph.edges.length * 6);
      graph.edges.forEach(([source, dependent], i) => {
        for (let end = 0; end < 2; end++) {
          const node = end === 0 ? source : dependent;
          const offset = i * 6 + end * 3;
          edgePositions[offset] = positions[node * 3] ?? 0;
          edgePositions[offset + 1] = positions[node * 3 + 1] ?? 0;
          edgePositions[offset + 2] = positions[node * 3 + 2] ?? 0;
          baseEdgeColors[offset] = (baseNodeColors[node * 3] ?? 0) * 0.4;
          baseEdgeColors[offset + 1] = (baseNodeColors[node * 3 + 1] ?? 0) * 0.4;
          baseEdgeColors[offset + 2] = (baseNodeColors[node * 3 + 2] ?? 0) * 0.4;
        }
      });
      // Fat lines: LineBasicMaterial's width is clamped to 1px by WebGL on
      // most platforms, so traces were invisible. LineSegments2 draws screen-
      // space quads and honours a real pixel width. It shares our typed arrays
      // through setPositions/setColors, so the existing animation + highlight
      // code (which writes straight into those arrays) keeps working.
      const edgeGeometry = new LineSegmentsGeometry();
      edgeGeometry.setPositions(edgePositions);
      const edgeColorArray = baseEdgeColors.slice();
      edgeGeometry.setColors(edgeColorArray);
      const edgeColors = edgeGeometry.getAttribute('instanceColorStart') as THREE.InterleavedBufferAttribute;
      const edgeMaterial = new LineMaterial({
        vertexColors: true,
        transparent: true,
        // Edges are dimmer than nodes; leftover headroom keeps crossings
        // luminous without blowing the whole core into a white disc.
        opacity: 0.34,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        worldUnits: false,
      });
      // linewidth exists at runtime but is missing from the bundled .d.ts.
      (edgeMaterial as THREE.ShaderMaterial & { linewidth: number }).linewidth = 2.1;
      // LineMaterial needs the viewport to convert width into screen space;
      // LineSegments2.onBeforeRender refreshes it from the renderer each frame.
      const lines = new LineSegments2(edgeGeometry, edgeMaterial);
      lines.frustumCulled = false;
      scene.add(lines);

      // A second, much wider and fainter pass of the same edges fakes a bloom
      // halo: where many paths cross, the additive layers pile into a soft
      // luminous mist. Same geometry/arrays, so animation + highlight carry
      // over for free. ~2k extra triangles — well inside the frame budget.
      const glowMaterial = new LineMaterial({
        vertexColors: true,
        transparent: true,
        // Faint bloom only — the wide 7px quads pile up fast in the core.
        opacity: 0.04,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        worldUnits: false,
      });
      (glowMaterial as THREE.ShaderMaterial & { linewidth: number }).linewidth = 7;
      const glowLines = new LineSegments2(edgeGeometry, glowMaterial);
      glowLines.frustumCulled = false;
      scene.add(glowLines);

      // A faint dust field adds depth to the nebula without competing with
      // the functions themselves.
      const dustCount = 900;
      const dustPositions = new Float32Array(dustCount * 3);
      for (let i = 0; i < dustCount; i++) {
        const u = Math.random() * 2 - 1;
        const theta = Math.random() * Math.PI * 2;
        const ring = Math.sqrt(1 - u * u);
        const radius = 62 + Math.random() * 90;
        dustPositions[i * 3] = Math.cos(theta) * ring * radius;
        dustPositions[i * 3 + 1] = u * radius;
        dustPositions[i * 3 + 2] = Math.sin(theta) * ring * radius;
      }
      const dustGeometry = new THREE.BufferGeometry();
      dustGeometry.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
      const dustMaterial = new THREE.PointsMaterial({
        size: 0.55,
        map: dotTexture,
        color: 0x9fb6d9,
        transparent: true,
        opacity: 0.38,
        depthWrite: false,
        sizeAttenuation: true,
      });
      const dust = new THREE.Points(dustGeometry, dustMaterial);
      dust.frustumCulled = false;
      scene.add(dust);

      // -----------------------------------------------------------------
      // Epic depth: three layers behind the functions.
      //   1. a vast, dim starfield shell (scale)
      //   2. volumetric nebula sprites anchored to each cluster (parallax)
      //   3. a warm galactic core at the origin (visual anchor)
      // All are additive, depthWrite:false and camera-facing, so orbiting
      // reveals real layering without ever hiding the crisp function nodes.
      // -----------------------------------------------------------------
      const makeRadialTexture = (inner: number, mid: number) => {
        const c = document.createElement('canvas');
        c.width = c.height = 256;
        const g = c.getContext('2d');
        if (g) {
          const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
          grad.addColorStop(0, `rgba(255,255,255,${inner})`);
          grad.addColorStop(0.34, `rgba(255,255,255,${mid})`);
          grad.addColorStop(1, 'rgba(255,255,255,0)');
          g.fillStyle = grad;
          g.fillRect(0, 0, 256, 256);
        }
        return new THREE.CanvasTexture(c);
      };
      const makeRingTexture = () => {
        const c = document.createElement('canvas');
        c.width = c.height = 256;
        const g = c.getContext('2d');
        if (g) {
          const grad = g.createRadialGradient(128, 128, 92, 128, 128, 125);
          grad.addColorStop(0, 'rgba(255,255,255,0)');
          grad.addColorStop(0.6, 'rgba(255,255,255,0.95)');
          grad.addColorStop(1, 'rgba(255,255,255,0)');
          g.fillStyle = grad;
          g.fillRect(0, 0, 256, 256);
        }
        return new THREE.CanvasTexture(c);
      };
      const nebulaTexture = makeRadialTexture(0.4, 0.11);
      const coreTexture = makeRadialTexture(0.9, 0.26);
      const ringTexture = makeRingTexture();

      // Layer 1 — distant starfield: a huge, near-static shell that makes the
      // void behind the map feel unbounded.
      const farCount = 1500;
      const farPositions = new Float32Array(farCount * 3);
      for (let i = 0; i < farCount; i++) {
        const u = Math.random() * 2 - 1;
        const theta = Math.random() * Math.PI * 2;
        const ring = Math.sqrt(1 - u * u);
        const radius = 210 + Math.random() * 280;
        farPositions[i * 3] = Math.cos(theta) * ring * radius;
        farPositions[i * 3 + 1] = u * radius;
        farPositions[i * 3 + 2] = Math.sin(theta) * ring * radius;
      }
      const farGeometry = new THREE.BufferGeometry();
      farGeometry.setAttribute('position', new THREE.BufferAttribute(farPositions, 3));
      const farMaterial = new THREE.PointsMaterial({
        size: 1.6,
        map: dotTexture,
        color: 0x93a9d0,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
        sizeAttenuation: true,
      });
      const farStars = new THREE.Points(farGeometry, farMaterial);
      farStars.frustumCulled = false;
      scene.add(farStars);

      // Layer 2 — volumetric nebulae: two additive sprites per cluster, tinted
      // by the package colour. They face the camera and drift slowly, so the
      // haze gains parallax instead of reading as a flat painted backdrop.
      const nebulae: THREE.Sprite[] = [];
      graph.packages.forEach((pkg, pi) => {
        const center = centers[pi] ?? [0, 0, 0];
        for (let layer = 0; layer < 2; layer++) {
          const material = new THREE.SpriteMaterial({
            map: nebulaTexture,
            color: colorFor(pkg),
            transparent: true,
            opacity: layer === 0 ? 0.24 : 0.13,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
          });
          const sprite = new THREE.Sprite(material);
          // The camera sits inside the cloud now, so keep the haze sheets
          // smaller than the camera's orbit radius — otherwise they wrap the
          // viewer and wash out the nodes instead of sitting behind them.
          const scale = (layer === 0 ? 62 : 42) * (0.85 + hash(pi * 7 + layer) * 0.4);
          sprite.scale.set(scale, scale * 0.7, 1);
          sprite.position.set(
            center[0] + (hash(pi * 13 + layer) - 0.5) * 14,
            center[1] + (hash(pi * 17 + layer) - 0.5) * 10,
            center[2] + (hash(pi * 19 + layer) - 0.5) * 14,
          );
          sprite.userData.phase = hash(pi * 23 + layer) * Math.PI * 2;
          sprite.userData.baseOpacity = material.opacity;
          scene.add(sprite);
          nebulae.push(sprite);
        }
      });

      // Layer 3 — the galactic core: stacked warm halos at the origin give
      // the constellation a gravitational anchor and a cold/warm counterpoint.
      // Shrunk to stay inside the camera's orbit radius (28): a large core
      // would engulf an embedded viewer in flat warm light.
      // The white innermost halo is the main culprit behind the blown-out
      // centre when the camera sits inside the cloud. Keep a warm anchor but
      // drop the white core's intensity and trim the warm layers.
      const coreLayers: Array<[number, number, number]> = [
        [0xfff2dc, 10, 0.22],
        [0xffd9a0, 22, 0.12],
        [0xffb45e, 40, 0.06],
      ];
      const coreSprites: THREE.Sprite[] = [];
      coreLayers.forEach(([color, size, opacity], i) => {
        const material = new THREE.SpriteMaterial({
          map: coreTexture,
          color,
          transparent: true,
          opacity,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        const sprite = new THREE.Sprite(material);
        sprite.scale.set(size, size, 1);
        sprite.userData.index = i;
        scene.add(sprite);
        coreSprites.push(sprite);
      });

      // A small pool of additive ring sprites reused as expanding energy
      // ripples on selection and expansion. Animate by scale + opacity only.
      const ripples: Array<{
        sprite: THREE.Sprite;
        start: number;
        duration: number;
        from: number;
        to: number;
        strength: number;
      }> = [];
      for (let i = 0; i < 6; i++) {
        const material = new THREE.SpriteMaterial({
          map: ringTexture,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        const sprite = new THREE.Sprite(material);
        sprite.visible = false;
        scene.add(sprite);
        ripples.push({ sprite, start: 0, duration: 0, from: 0, to: 0, strength: 0 });
      }
      let rippleCursor = 0;
      pulseRef.current = (index, color, big) => {
        const layout = layoutRef.current;
        if (!layout || reduced) return;
        const ripple = ripples[rippleCursor % ripples.length]!;
        rippleCursor++;
        ripple.sprite.position.set(
          layout.display[index * 3] ?? 0,
          layout.display[index * 3 + 1] ?? 0,
          layout.display[index * 3 + 2] ?? 0,
        );
        (ripple.sprite.material as THREE.SpriteMaterial).color.setHex(color);
        ripple.start = performance.now();
        ripple.duration = big ? 1100 : 820;
        ripple.from = big ? 2 : 1.5;
        ripple.to = big ? 32 : 19;
        ripple.strength = big ? 0.95 : 0.7;
        ripple.sprite.visible = true;
      };

      // Small warm sparks that travel along the highlighted paths.
      const flowPositions = new Float32Array(220 * 3);
      const flowGeometry = new THREE.BufferGeometry();
      const flowAttr = new THREE.BufferAttribute(flowPositions, 3);
      flowGeometry.setAttribute('position', flowAttr);
      const flowMaterial = new THREE.PointsMaterial({
        // Information sparks must read as fine tracers, not as nodes — keep
        // them clearly smaller than the function particles they travel between.
        size: 1.35,
        map: dotTexture,
        color: 0xffd8a8,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
      });
      const flowPoints = new THREE.Points(flowGeometry, flowMaterial);
      flowPoints.visible = false;
      flowPoints.frustumCulled = false;
      scene.add(flowPoints);
      flowRef.current = { points: flowPoints, geometry: flowGeometry, positions: flowPositions, attr: flowAttr, edges: [] };

      const display = positions.slice();
      const nodeAttr = nodeGeometry.getAttribute('position') as THREE.BufferAttribute;
      const edgeAttr = edgeGeometry.getAttribute('instanceStart') as THREE.InterleavedBufferAttribute;
      layoutRef.current = {
        display,
        from: display.slice(),
        to: display.slice(),
        start: 0,
        duration: 0,
        edgePositions,
        edgeAttr,
        nodeAttr,
      };

      // Entry rite: the constellation blooms outward from a compact seed at
      // the core. Reuse the existing layout interpolation — no extra loop.
      if (!reduced) {
        const seed = 0.06;
        for (let i = 0; i < display.length; i++) display[i] = (positions[i] ?? 0) * seed;
        nodeAttr.needsUpdate = true;
        const refreshEntryEdges = () => {
          graph.edges.forEach(([source, dependent], i) => {
            for (let end = 0; end < 2; end++) {
              const node = end === 0 ? source : dependent;
              const offset = i * 6 + end * 3;
              edgePositions[offset] = display[node * 3] ?? 0;
              edgePositions[offset + 1] = display[node * 3 + 1] ?? 0;
              edgePositions[offset + 2] = display[node * 3 + 2] ?? 0;
            }
          });
          edgeAttr.needsUpdate = true;
        };
        refreshEntryEdges();
        layoutRef.current.from = display.slice();
        layoutRef.current.to = positions.slice();
        layoutRef.current.start = performance.now() + 120;
        layoutRef.current.duration = 1900;
        // A single genesis shockwave from the core as the field unfolds.
        setTimeout(() => {
          if (sceneRef.current) {
            const sel = 0;
            const node = graph.nodes[sel];
            const pkg = graph.packages[node?.[2] ?? 0] ?? '';
            pulseRef.current(sel, PACKAGE_COLORS[pkg] ?? 0xffd9a0, true);
          }
        }, 200);
      }

      const refreshEdges = () => {
        graph.edges.forEach(([source, dependent], i) => {
          for (let end = 0; end < 2; end++) {
            const node = end === 0 ? source : dependent;
            const offset = i * 6 + end * 3;
            edgePositions[offset] = display[node * 3] ?? 0;
            edgePositions[offset + 1] = display[node * 3 + 1] ?? 0;
            edgePositions[offset + 2] = display[node * 3 + 2] ?? 0;
          }
        });
        edgeAttr.needsUpdate = true;
      };

      const collapseNode = (index: number, affected: Set<number>) => {
        for (const child of expandedRef.current.get(index) ?? []) {
          if (affected.has(child)) continue;
          affected.add(child);
          collapseNode(child, affected);
        }
        expandedRef.current.delete(index);
      };

      const resetPositions = (indices: Set<number>) => {
        const layout = layoutRef.current;
        if (!layout) return;
        for (const index of indices) {
          layout.to[index * 3] = positions[index * 3] ?? 0;
          layout.to[index * 3 + 1] = positions[index * 3 + 1] ?? 0;
          layout.to[index * 3 + 2] = positions[index * 3 + 2] ?? 0;
        }
      };

      const startAnimation = () => {
        const layout = layoutRef.current;
        if (!layout) return;
        layout.from = layout.display.slice();
        layout.start = performance.now();
        layout.duration = 680;
      };

      collapseAllRef.current = () => {
        const affected = new Set<number>();
        for (const index of [...expandedRef.current.keys()]) {
          affected.add(index);
          collapseNode(index, affected);
        }
        if (affected.size === 0) return;
        resetPositions(affected);
        startAnimation();
        setExpandedCount(0);
      };

      const toggleExpand = (index: number) => {
        const layout = layoutRef.current;
        if (!layout) return;
        // Snap an in-flight animation before computing new targets.
        if (layout.duration > 0) {
          layout.display.set(layout.to);
          nodeAttr.needsUpdate = true;
          refreshEdges();
          layout.duration = 0;
        }
        const expanded = expandedRef.current;
        if (expanded.has(index)) {
          const affected = new Set<number>([index]);
          collapseNode(index, affected);
          resetPositions(affected);
        } else {
          const neighbours = [...new Set([
            ...(directions?.usedBy.get(index) ?? []).map(([to]) => to),
            ...(directions?.uses.get(index) ?? []).map(([to]) => to),
          ])].slice(0, 42);
          if (neighbours.length === 0) return;
          // Collapse an already-expanded neighbour so its children do not
          // stay anchored to a node that is about to move.
          for (const neighbour of neighbours) {
            if (!expanded.has(neighbour)) continue;
            const affected = new Set<number>([neighbour]);
            collapseNode(neighbour, affected);
            resetPositions(affected);
          }
          const cx = layout.display[index * 3] ?? 0;
          const cy = layout.display[index * 3 + 1] ?? 0;
          const cz = layout.display[index * 3 + 2] ?? 0;
          neighbours.forEach((neighbour, k) => {
            const y = neighbours.length === 1 ? 0 : 1 - (k / (neighbours.length - 1)) * 2;
            const ring = Math.sqrt(Math.max(0, 1 - y * y));
            const theta = GOLDEN_ANGLE * k;
            layout.to[neighbour * 3] = cx + Math.cos(theta) * ring * 18;
            layout.to[neighbour * 3 + 1] = cy + y * 18;
            layout.to[neighbour * 3 + 2] = cz + Math.sin(theta) * ring * 18;
          });
          expanded.set(index, neighbours);
        }
        startAnimation();
        setExpandedCount(expanded.size);
      };

      sceneRef.current = {
        handle,
        nodeColors,
        edgeColors,
        baseNodeColors,
        baseEdgeColors,
        positions,
      };

      // One render hook drives everything that changes over time: expansion
      // animation, breathing, path sparks, camera focus and near-field labels.
      const previousBeforeRender = scene.onBeforeRender;
      const projected = new THREE.Vector3();
      const labelElements = new Map<number, HTMLDivElement>();
      // Labels about to disappear: keep the DOM node alive for the CSS fade
      // instead of removing it instantly. Value is the pending removal timer.
      const leavingLabels = new Map<number, number>();
      // Which labels are currently shown. Membership is re-scanned on a
      // throttle, but positions are refreshed every frame so they glide with
      // the camera instead of jumping at the throttled interval.
      let activeLabels: number[] = [];
      let lastLabelsAt = 0;
      const LABEL_RANGE = 68;

      scene.onBeforeRender = () => {
        const now = performance.now();
        const layout = layoutRef.current;

        if (layout && layout.duration > 0) {
          const p = Math.max(0, Math.min(1, (now - layout.start) / layout.duration));
          const eased = 1 - Math.pow(1 - p, 3);
          for (let i = 0; i < layout.display.length; i++) {
            const from = layout.from[i] ?? 0;
            layout.display[i] = from + ((layout.to[i] ?? 0) - from) * eased;
          }
          nodeAttr.needsUpdate = true;
          refreshEdges();
          if (p >= 1) layout.duration = 0;
        }

        // A slow shared breathing keeps the field alive without flicker.
        nodeMaterial.size = 3.0 + Math.sin(now * 0.0011) * 0.22;

        // The nebulae breathe at offset phases; the core pulses as a whole.
        // Amplitudes are deliberately tiny — atmosphere, not strobing.
        // Low-motion users get the still mid-phase instead of a pulse.
        const clock = reduced ? 0 : now;
        for (const sprite of nebulae) {
          const phase = sprite.userData.phase as number;
          const base = sprite.userData.baseOpacity as number;
          (sprite.material as THREE.SpriteMaterial).opacity =
            base * (0.82 + 0.18 * Math.sin(clock * 0.00028 + phase));
        }
        coreSprites.forEach((sprite, i) => {
          const base = coreLayers[i]?.[1] ?? 12;
          const pulse = 1 + 0.05 * Math.sin(clock * 0.00062 + i * 0.9);
          sprite.scale.set(base * pulse, base * pulse, 1);
        });

        // Expanding energy ripples: scale out and fade, then park off-screen.
        for (const ripple of ripples) {
          if (!ripple.sprite.visible) continue;
          const p = (now - ripple.start) / ripple.duration;
          if (p >= 1) {
            ripple.sprite.visible = false;
            continue;
          }
          const eased = 1 - Math.pow(1 - p, 3);
          const size = ripple.from + (ripple.to - ripple.from) * eased;
          ripple.sprite.scale.set(size, size, 1);
          (ripple.sprite.material as THREE.SpriteMaterial).opacity =
            ripple.strength * Math.pow(1 - p, 1.6);
        }

        const flow = flowRef.current;
        if (flow && flow.points.visible && flow.edges.length > 0 && layout) {
          for (let i = 0; i < flow.edges.length; i++) {
            const edge = graph.edges[flow.edges[i] ?? 0];
            if (!edge) continue;
            const [source, dependent] = edge;
            const t = (now * 0.00032 + i * 0.137) % 1;
            for (let axis = 0; axis < 3; axis++) {
              const a = layout.display[source * 3 + axis] ?? 0;
              const b = layout.display[dependent * 3 + axis] ?? 0;
              flow.positions[i * 3 + axis] = a + (b - a) * t;
            }
          }
          flow.attr.needsUpdate = true;
        }

        // Ease the orbit target toward a clicked node without fighting the
        // user's own navigation: both camera and target move by the same delta.
        const focus = focusRef.current;
        if (focus) {
          const target = controls.target;
          const dx = focus[0] - target.x;
          const dy = focus[1] - target.y;
          const dz = focus[2] - target.z;
          if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) < 0.15) {
            focusRef.current = null;
          } else {
            target.x += dx * 0.07;
            target.y += dy * 0.07;
            target.z += dz * 0.07;
            camera.position.x += dx * 0.07;
            camera.position.y += dy * 0.07;
            camera.position.z += dz * 0.07;
          }
        }

        // Names fade in only once the camera is close enough to read them.
        // Two distinct jobs, split for smoothness:
        //   - every frame: re-project the *already active* labels to their
        //     current screen positions. Only ≤24 DOM writes, so labels glide
        //     with the camera instead of jumping at a throttled interval.
        //   - throttled (~120ms): re-scan the whole graph to decide which
        //     nodes deserve a label (the expensive sort + overlap pass).
        if (layout && hostRef.current) {
          const width = hostRef.current.clientWidth;
          const height = hostRef.current.clientHeight;

          if (activeLabels.length > 0) {
            const pinned = pinnedLabelsRef.current;
            for (const index of activeLabels) {
              const el = labelElements.get(index);
              if (!el) continue;
              const x = layout.display[index * 3] ?? 0;
              const y = layout.display[index * 3 + 1] ?? 0;
              const z = layout.display[index * 3 + 2] ?? 0;
              const dx = x - camera.position.x;
              const dy = y - camera.position.y;
              const dz = z - camera.position.z;
              const d2 = dx * dx + dy * dy + dz * dz;
              projected.set(x, y, z).project(camera);
              if (projected.z > 1) {
                el.style.opacity = '0';
                continue;
              }
              const sx = (projected.x * 0.5 + 0.5) * width;
              const sy = (-projected.y * 0.5 + 0.5) * height;
              el.style.transform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -150%)`;
              el.style.opacity = pinned.has(index)
                ? '1'
                : String(Math.min(1, (LABEL_RANGE - Math.sqrt(d2)) / 18));
            }
          }

          if (now - lastLabelsAt > 120) {
            lastLabelsAt = now;
            const pinned = pinnedLabelsRef.current;
            const near: Array<{ index: number; x: number; y: number; d2: number }> = [];
            const range2 = LABEL_RANGE * LABEL_RANGE;
            for (let i = 0; i < graph.nodes.length; i++) {
              const isPinned = pinned.has(i);
              const x = layout.display[i * 3] ?? 0;
              const y = layout.display[i * 3 + 1] ?? 0;
              const z = layout.display[i * 3 + 2] ?? 0;
              const dx = x - camera.position.x;
              const dy = y - camera.position.y;
              const dz = z - camera.position.z;
              const d2 = dx * dx + dy * dy + dz * dz;
              // Pinned nodes ignore the distance cutoff (but still must be
              // in front of the camera after projection).
              if (!isPinned && d2 > range2) continue;
              projected.set(x, y, z).project(camera);
              if (projected.z > 1) continue;
              near.push({
                index: i,
                x: (projected.x * 0.5 + 0.5) * width,
                y: (-projected.y * 0.5 + 0.5) * height,
                d2,
              });
            }
            near.sort((a, b) => a.d2 - b.d2);
            // Pinned labels go first and bypass overlap rejection, so a
            // clicked function and its direct neighbours are always marked.
            const visible: Array<{ index: number; x: number; y: number; d2: number }> = [];
            for (const item of near) {
              if (pinned.has(item.index)) visible.push(item);
            }
            for (const item of near) {
              if (visible.length >= 26) break;
              if (pinned.has(item.index)) continue;
              const tooClose = visible.some((v) => Math.abs(v.x - item.x) < 116 && Math.abs(v.y - item.y) < 22);
              if (!tooClose) visible.push(item);
            }
            const wanted = new Set(visible.map((item) => item.index));
            for (const [index, el] of labelElements) {
              if (wanted.has(index)) {
                // Re-entered before the fade-out finished — revive it.
                const timer = leavingLabels.get(index);
                if (timer !== undefined) {
                  window.clearTimeout(timer);
                  leavingLabels.delete(index);
                  el.classList.remove('codegraph-label-out');
                }
                continue;
              }
              if (leavingLabels.has(index)) continue;
              // Fade out first; only drop the node once the animation ends.
              // Reduced motion has no fade, so remove immediately instead of
              // leaving a frozen label hanging for the full delay.
              el.classList.add('codegraph-label-out');
              const delay = prefersReducedMotion() ? 0 : 240;
              const timer = window.setTimeout(() => {
                el.remove();
                labelElements.delete(index);
                leavingLabels.delete(index);
              }, delay);
              leavingLabels.set(index, timer);
            }
            for (const item of visible) {
              let el = labelElements.get(item.index);
              if (!el) {
                el = document.createElement('div');
                // Start transparent; CSS transitions opacity/transform to the
                // target set below, producing the fade-in.
                el.className = 'codegraph-label codegraph-label-in';
                labelsRef.current?.appendChild(el);
                labelElements.set(item.index, el);
              }
              const node = graph.nodes[item.index];
              const pkg = graph.packages[node?.[2] ?? 0] ?? '';
              el.textContent = node?.[0] ?? '';
              el.style.color = `#${(PACKAGE_COLORS[pkg] ?? FALLBACK_COLOR).toString(16).padStart(6, '0')}`;
              el.style.transform = `translate3d(${item.x}px, ${item.y}px, 0) translate(-50%, -150%)`;
              // Pinned labels stay fully opaque regardless of camera distance.
              el.style.opacity = pinned.has(item.index)
                ? '1'
                : String(Math.min(1, (LABEL_RANGE - Math.sqrt(item.d2)) / 18));
              el.classList.toggle('codegraph-label-pinned', pinned.has(item.index));
            }
            activeLabels = visible.map((item) => item.index);
          }
        }
      };

      const raycaster = new THREE.Raycaster();
      raycaster.params.Points.threshold = 1.1;
      const pointer = new THREE.Vector2();
      const canvas = renderer.domElement;
      const pick = (clientX: number, clientY: number) => {
        const rect = canvas.getBoundingClientRect();
        pointer.set(
          ((clientX - rect.left) / rect.width) * 2 - 1,
          -((clientY - rect.top) / rect.height) * 2 + 1,
        );
        raycaster.setFromCamera(pointer, camera);
        return raycaster.intersectObject(points, false)[0]?.index;
      };
      let downX = 0;
      let downY = 0;
      const onPointerDown = (e: PointerEvent) => { downX = e.clientX; downY = e.clientY; };
      const onPointerUp = (e: PointerEvent) => {
        if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;
        const index = pick(e.clientX, e.clientY);
        if (typeof index === 'number') setSelected(index);
      };
      const onDoubleClick = (e: MouseEvent) => {
        const index = pick(e.clientX, e.clientY);
        if (typeof index === 'number') toggleExpand(index);
      };
      canvas.addEventListener('pointerdown', onPointerDown);
      canvas.addEventListener('pointerup', onPointerUp);
      canvas.addEventListener('dblclick', onDoubleClick);

      cleanup = () => {
        canvas.removeEventListener('pointerdown', onPointerDown);
        canvas.removeEventListener('pointerup', onPointerUp);
        canvas.removeEventListener('dblclick', onDoubleClick);
        scene.onBeforeRender = previousBeforeRender;
        renderer.toneMapping = previousToneMapping;
        for (const timer of leavingLabels.values()) window.clearTimeout(timer);
        leavingLabels.clear();
        for (const el of labelElements.values()) el.remove();
        labelElements.clear();
        scene.remove(points, lines, glowLines, dust, farStars, flowPoints, ...nebulae, ...coreSprites, ...ripples.map((r) => r.sprite));
        nodeGeometry.dispose();
        nodeMaterial.dispose();
        dotTexture.dispose();
        edgeGeometry.dispose();
        edgeMaterial.dispose();
        glowMaterial.dispose();
        dustGeometry.dispose();
        dustMaterial.dispose();
        farGeometry.dispose();
        farMaterial.dispose();
        nebulaTexture.dispose();
        coreTexture.dispose();
        ringTexture.dispose();
        for (const sprite of nebulae) (sprite.material as THREE.SpriteMaterial).dispose();
        for (const sprite of coreSprites) (sprite.material as THREE.SpriteMaterial).dispose();
        for (const ripple of ripples) (ripple.sprite.material as THREE.SpriteMaterial).dispose();
        flowGeometry.dispose();
        flowMaterial.dispose();
        sceneRef.current = null;
        layoutRef.current = null;
        flowRef.current = null;
        expandedRef.current.clear();
        collapseAllRef.current = () => {};
        pulseRef.current = () => {};
        focusRef.current = null;
        handle.dispose();
      };
      setSceneReady(true);
    })();

    return () => {
      cancelled = true;
      cleanup?.();
      setSceneReady(false);
    };
  }, [graph, directions]);

  // ---------------------------------------------------------------------
  // Highlighting. All path discovery happens here and in the info panel;
  // the scene only receives precomputed index sets.
  // ---------------------------------------------------------------------
  const paths = useMemo(() => {
    if (selected === null || !graph || !directions) return null;
    const usedBy = traverse(selected, directions.usedBy);
    const uses = traverse(selected, directions.uses);
    const nodes = new Set([...usedBy.nodes, ...uses.nodes, selected]);
    const edges = new Set([...usedBy.edges, ...uses.edges]);
    return { usedBy, uses, nodes, edges };
  }, [selected, graph, directions]);

  // Pin the selected node and its direct neighbours into the label set so a
  // clicked function is always marked, even when the camera focus is still
  // easing toward it (or the user has orbited away).
  useEffect(() => {
    const pinned = pinnedLabelsRef.current;
    pinned.clear();
    if (selected !== null && paths) {
      pinned.add(selected);
      for (const index of paths.usedBy.direct) pinned.add(index);
      for (const index of paths.uses.direct) pinned.add(index);
    }
  }, [selected, paths]);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s || !graph) return;
    const nodeArray = s.nodeColors.array as Float32Array;
    const edgeArray = s.edgeColors.array as Float32Array;
    nodeArray.set(s.baseNodeColors);
    edgeArray.set(s.baseEdgeColors);
    if (paths) {
      for (let i = 0; i < graph.nodes.length; i++) {
        if (paths.nodes.has(i)) continue;
        nodeArray[i * 3] = (nodeArray[i * 3] ?? 0) * 0.1;
        nodeArray[i * 3 + 1] = (nodeArray[i * 3 + 1] ?? 0) * 0.1;
        nodeArray[i * 3 + 2] = (nodeArray[i * 3 + 2] ?? 0) * 0.1;
      }
      for (let i = 0; i < graph.edges.length; i++) {
        if (paths.edges.has(i)) continue;
        for (let end = 0; end < 6; end++) {
          edgeArray[i * 6 + end] = (edgeArray[i * 6 + end] ?? 0) * 0.06;
        }
      }
      for (const edgeIndex of paths.edges) {
        for (let end = 0; end < 6; end++) {
          edgeArray[edgeIndex * 6 + end] = Math.min(1, (edgeArray[edgeIndex * 6 + end] ?? 0) * 2.6);
        }
      }
      const node = graph.nodes[selected ?? 0];
      if (node) {
        nodeArray[(selected ?? 0) * 3] = 1;
        nodeArray[(selected ?? 0) * 3 + 1] = 1;
        nodeArray[(selected ?? 0) * 3 + 2] = 1;
        // Selection rite: an energy ripple marks the illuminated node.
        pulseRef.current(selected ?? 0, 0xffe0a8, false);
      }
      const source = layoutRef.current?.display ?? s.positions;
      focusRef.current = [
        source[(selected ?? 0) * 3] ?? 0,
        source[(selected ?? 0) * 3 + 1] ?? 0,
        source[(selected ?? 0) * 3 + 2] ?? 0,
      ];
    }
    const flow = flowRef.current;
    if (flow) {
      flow.edges = paths ? [...paths.edges].slice(0, 220) : [];
      flow.points.visible = Boolean(paths);
      // The spark buffer is a fixed 220 slots; only the first `edges.length`
      // are rewritten each frame. Without clamping the draw range, switching
      // to a node with fewer paths leaves stale sparks frozen on the old
      // links. Draw exactly the live slots (0 hides all).
      flow.geometry.setDrawRange(0, flow.edges.length);
    }
    s.nodeColors.needsUpdate = true;
    s.edgeColors.needsUpdate = true;
    s.handle.render();
  }, [paths, graph, sceneReady, selected]);

  const matches = useMemo(() => {
    if (!graph || query.trim().length < 2) return [];
    const needle = query.trim().toLowerCase();
    const result: number[] = [];
    for (let i = 0; i < graph.nodes.length && result.length < 12; i++) {
      const node = graph.nodes[i];
      if (!node) continue;
      const file = graph.files[node[1]] ?? '';
      if (node[0].toLowerCase().includes(needle) || file.toLowerCase().includes(needle)) result.push(i);
    }
    return result;
  }, [graph, query]);

  const selectedNode = selected !== null ? graph?.nodes[selected] : undefined;
  const nodeLabel = (index: number) => graph?.nodes[index]?.[0] ?? String(index);

  return createPortal(
    <div
      className={`codegraph-overlay${closing ? ' codegraph-closing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={t('about.graph_title')}
    >
      <header className="codegraph-header">
        <div className="codegraph-brand">
          <span className="codegraph-title">{t('about.graph_title')}</span>
          {graph && (
            <span className="codegraph-stats">
              {t('about.graph_nodes', { count: graph.nodes.length })}
              {' · '}
              {t('about.graph_edges', { count: graph.edges.length })}
              {' · '}
              {t('about.graph_generated', { date: graph.generatedAt.slice(0, 10) })}
            </span>
          )}
        </div>
        {expandedCount > 0 && (
          <button type="button" className="codegraph-collapse" onClick={() => collapseAllRef.current()}>
            {t('about.graph_collapse')}
          </button>
        )}
        <div className="codegraph-search-wrap">
          <input
            ref={searchRef}
            className="codegraph-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('about.graph_search')}
            aria-label={t('about.graph_search')}
          />
          {query.trim().length >= 2 && (
            <div className="codegraph-results">
              {matches.length === 0 && <div className="codegraph-result-empty">{t('about.graph_no_match')}</div>}
              {matches.map((index) => {
                const node = graph?.nodes[index];
                return (
                  <button
                    type="button"
                    key={index}
                    className="codegraph-result"
                    onClick={() => {
                      setSelected(index);
                      setQuery('');
                    }}
                  >
                    <span>{node?.[0]}</span>
                    <small>{graph?.files[node?.[1] ?? 0] ?? ''}</small>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <button type="button" className="codegraph-close" onClick={requestClose} aria-label={t('common.close')}>
          <CloseIcon size={17} />
        </button>
      </header>

      <div className="codegraph-body">
        <div className="codegraph-host" ref={hostRef} />
        <div className="codegraph-labels" ref={labelsRef} />
        {!graph && <div className="codegraph-loading">{t('about.graph_loading')}</div>}

        <div className="codegraph-legend">
          {graph?.packages.map((pkg, i) => (
            <span key={pkg} className="codegraph-legend-item">
              <i style={{ background: `#${(PACKAGE_COLORS[pkg] ?? FALLBACK_COLOR).toString(16).padStart(6, '0')}` }} />
              {pkg}
              <small>{graph.nodes.filter((n) => n[2] === i).length}</small>
            </span>
          ))}
        </div>

        {selected !== null && selectedNode && paths && (
          <aside className={`codegraph-panel${panelClosing ? ' codegraph-panel-out' : ''}`}>
            <button type="button" className="codegraph-panel-close" onClick={requestClosePanel} aria-label={t('common.close')}>
              <CloseIcon size={14} />
            </button>
            <div className="codegraph-panel-name">{selectedNode[0]}</div>
            <div className="codegraph-panel-meta">
              {graph?.files[selectedNode[1]]}:{selectedNode[3]}
            </div>
            <div className="codegraph-panel-meta">{graph?.packages[selectedNode[2]]}</div>
            <div className="codegraph-panel-count">
              {t('about.graph_paths', { count: paths.nodes.size, edges: paths.edges.size })}
            </div>
            <div className="codegraph-panel-group">
              <h4>{t('about.graph_upstream')}</h4>
              {paths.usedBy.direct.length === 0 && <span className="codegraph-panel-empty">—</span>}
              {paths.usedBy.direct.slice(0, 14).map((index) => (
                <button type="button" key={index} onClick={() => setSelected(index)}>{nodeLabel(index)}</button>
              ))}
            </div>
            <div className="codegraph-panel-group">
              <h4>{t('about.graph_downstream')}</h4>
              {paths.uses.direct.length === 0 && <span className="codegraph-panel-empty">—</span>}
              {paths.uses.direct.slice(0, 14).map((index) => (
                <button type="button" key={index} onClick={() => setSelected(index)}>{nodeLabel(index)}</button>
              ))}
            </div>
          </aside>
        )}

        <div className="codegraph-hint">{t('about.graph_hint_controls')}</div>
        <div className="codegraph-expand-hint">{t('about.graph_expand_hint')}</div>
      </div>
    </div>,
    document.body,
  );
}
