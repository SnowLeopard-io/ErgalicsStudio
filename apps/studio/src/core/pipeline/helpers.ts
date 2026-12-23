// ==========================================================================
// Ergalics Studio — shared helpers for pipeline executors
// ==========================================================================

import type { ArtifactKind, ResearchArtifact } from '@ergalics/plugin-sdk/types';
import type {
  PipelinePrimitive,
  PipelineStepContext,
} from './types';

export function numberOf(
  params: Readonly<Record<string, PipelinePrimitive>>,
  key: string,
  fallback: number,
): number {
  const v = params[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

export function emit(
  ctx: PipelineStepContext,
  port: string,
  kind: ArtifactKind,
  data: unknown,
  options: {
    label?: { en: string; zh: string };
    warnings?: Array<{ en: string; zh: string }>;
    extraParams?: Record<string, PipelinePrimitive>;
  } = {},
): ResearchArtifact {
  const upstream = Object.values(ctx.inputs).map((a) => a.id);
  return {
    id: `art_${ctx.stepId}_${port}`,
    kind,
    payload: { kind, data } as ResearchArtifact['payload'],
    ...(options.label ? { title: options.label } : {}),
    ...(options.warnings?.length ? { warnings: options.warnings } : {}),
    provenance: {
      producerId: ctx.pluginId,
      params: { ...ctx.params, ...(options.extraParams ?? {}) },
      upstream,
    },
  };
}

/** Regularized incomplete beta I_x(a,b) via continued fraction (Lentz). */
function betacf(x: number, a: number, b: number): number {
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < 1e-30) d = 1e-30;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 200; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 3e-12) break;
  }
  return h;
}

const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028,
  771.32342877765313, -176.61502916214059, 12.507343278686905,
  -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
];

/** Lanczos approximation of log Γ(z), needed for the beta function. */
function logGamma(z: number): number {
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  const x = z - 1;
  let sum = LANCZOS[0]!;
  for (let i = 1; i < LANCZOS.length; i += 1) sum += LANCZOS[i]! / (x + i);
  const t = x + LANCZOS.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(sum);
}

export function regularizedBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b)
    + a * Math.log(x) + b * Math.log(1 - x),
  );
  return x < (a + 1) / (a + b + 2)
    ? (bt * betacf(x, a, b)) / a
    : 1 - (bt * betacf(1 - x, b, a)) / b;
}
