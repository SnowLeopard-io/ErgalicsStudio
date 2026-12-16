// ==========================================================================
// Research artifact contract (v2.9)
//
// A research tool does not only draw a picture — it produces *typed results*
// that other tools can consume. This module defines the vocabulary shared by
// plugins, the studio capability registry and the handoff bus:
//
//   ArtifactKind    — what kind of thing travels between tools
//   ResearchArtifact— the envelope that carries it, with full provenance
//
// The envelope is deliberately self-describing: a receiving tool can decide
// whether it understands the payload, and can always show where the data
// came from (which tool, which parameters, which seed, which data hash).
// ==========================================================================

/**
 * The kinds of payload that can travel between research tools.
 *
 * The first five are the original coarse contract (v2.8) and stay valid for
 * compatibility. The rest describe the scientific objects a modern research
 * workflow actually exchanges.
 */
export type ArtifactKind =
  // ---- original coarse kinds -------------------------------------------
  | 'csv'
  | 'mesh'
  | 'field'
  | 'figure'
  | 'result'
  // ---- research-grade kinds --------------------------------------------
  /** A rectangular table with column roles (the generic data handoff). */
  | 'table'
  /** A named collection of x/y point series (a plotted result). */
  | 'series'
  /** A numeric matrix (correlation, confusion, design matrix, …). */
  | 'matrix'
  /** A fitted model: coefficients, parameters and fit diagnostics. */
  | 'model'
  /** Model diagnostics: residuals, convergence, goodness of fit. */
  | 'diagnostics'
  /** A measurement vector (one observation, one variable). */
  | 'measurement'
  /** A reproducible workflow graph (nodes + edges + parameters). */
  | 'workflow';

/** Every artifact kind, in declaration order. */
export const ARTIFACT_KINDS: readonly ArtifactKind[] = [
  'csv', 'mesh', 'field', 'figure', 'result',
  'table', 'series', 'matrix', 'model', 'diagnostics', 'measurement', 'workflow',
];

export function isArtifactKind(value: unknown): value is ArtifactKind {
  return typeof value === 'string' && (ARTIFACT_KINDS as readonly string[]).includes(value);
}

/**
 * Semantic role of a column inside a table artifact.
 *
 * Roles are what make a handoff automatic: a table whose `x` column carries
 * role `x` can be offered to any tool that wants an independent variable,
 * without the user re-picking it.
 */
export type ArtifactColumnRole =
  | 'x'
  | 'y'
  | 'value'
  | 'time'
  | 'group'
  | 'category'
  | 'label'
  | 'weight'
  | 'error'
  | 'predictor'
  | 'response'
  | 'censored';

export const ARTIFACT_COLUMN_ROLES: readonly ArtifactColumnRole[] = [
  'x', 'y', 'value', 'time', 'group', 'category', 'label', 'weight', 'error',
  'predictor', 'response', 'censored',
];

/** One column of a table artifact. */
export interface ArtifactColumn {
  name: string;
  role: ArtifactColumnRole;
  /** Physical unit, when known. */
  unit?: string;
  /** Number of finite values; lower than the row count means missing data. */
  validCount?: number;
}

/** Tabular payload: header + numeric rows, plus the semantic columns. */
export interface TablePayload {
  header: string[];
  rows: number[][];
  columns: ArtifactColumn[];
}

/** One x/y series inside a series payload. */
export interface ArtifactSeries {
  key: string;
  /** Bilingual display name. */
  label: { en: string; zh: string };
  points: Array<{ x: number; y: number }>;
  kind?: 'line' | 'scatter' | 'bars';
  color?: string;
}

/** A collection of plotted series. */
export interface SeriesPayload {
  series: ArtifactSeries[];
}

/** A numeric matrix with optional row / column labels. */
export interface MatrixPayload {
  rows: number[][];
  rowLabels?: string[];
  columnLabels?: string[];
}

/** One estimated coefficient of a fitted model. */
export interface ModelCoefficient {
  name: string;
  estimate: number;
  /** Standard error, when the method produces one. */
  stdError?: number;
  /** Confidence interval bounds at the declared level. */
  ciLower?: number;
  ciUpper?: number;
  pValue?: number;
  unit?: string;
}

/** A fitted model. */
export interface ModelPayload {
  /** Model family, e.g. `ols`, `logistic`, `ridge`, `cubic-spline`. */
  family: string;
  coefficients: ModelCoefficient[];
  /** Predicted values aligned with the input rows. */
  predictions?: number[];
  /** Observed values the model was fitted to. */
  observations?: number[];
  /** Free-form scalar fit quality (R², RMSE, log-likelihood, …). */
  fitMetrics?: Array<{ key: string; label: { en: string; zh: string }; value: number; unit?: string }>;
  /** Confidence level of the intervals, e.g. 0.95. */
  confidenceLevel?: number;
}

/** Model diagnostics: residuals, convergence and goodness-of-fit evidence. */
export interface DiagnosticsPayload {
  /** Residuals in input-row order. */
  residuals?: number[];
  /** Fitted values in input-row order. */
  fitted?: number[];
  /** Leverage / influence values when the method computes them. */
  leverage?: number[];
  /** Convergence report (iterations, tolerance, converged flag). */
  convergence?: {
    iterations: number;
    tolerance: number;
    converged: boolean;
    /** Method-specific gradient or step norm at termination. */
    finalNorm?: number;
  };
  /** Normalised residual quantiles for a QQ plot. */
  qq?: Array<{ theoretical: number; sample: number }>;
  /** Scalar diagnostic entries rendered as a strip. */
  entries?: Array<{
    key: string;
    label: { en: string; zh: string };
    value: number;
    unit?: string;
    severity?: 'ok' | 'warn' | 'error' | 'info';
  }>;
}

/** A single measured observation (one row of a measurement vector). */
export interface MeasurementPayload {
  /** Variable names in order. */
  variables: string[];
  /** One value per variable. */
  values: number[];
  /** Optional unit per variable. */
  units?: string[];
  /** Group this observation belongs to. */
  group?: string;
}

/** A workflow graph: ordered nodes with their parameters, plus edges. */
export interface WorkflowPayload {
  nodes: Array<{
    id: string;
    toolId: string;
    title?: { en: string; zh: string };
    params?: Record<string, string | number | boolean>;
  }>;
  edges: Array<{ from: string; to: string; artifactKind: ArtifactKind }>;
}

/** Payload type of each artifact kind. */
export interface ArtifactPayloadMap {
  table: TablePayload;
  series: SeriesPayload;
  matrix: MatrixPayload;
  model: ModelPayload;
  diagnostics: DiagnosticsPayload;
  measurement: MeasurementPayload;
  workflow: WorkflowPayload;
  csv: unknown;
  mesh: unknown;
  field: unknown;
  figure: unknown;
  result: unknown;
}

/** The payload carried by an artifact, discriminated by its kind. */
export type ArtifactPayload = {
  [K in keyof ArtifactPayloadMap]: { kind: K; data: ArtifactPayloadMap[K] };
}[keyof ArtifactPayloadMap];

/**
 * Where an artifact came from. This is the part that makes a handoff
 * reproducible: the same parameters and seed must reproduce the payload.
 */
export interface ArtifactProvenance {
  /** Tool that produced the artifact. */
  producerId: string;
  /** Human-readable producer label. */
  producerLabel?: { en: string; zh: string };
  /** Result record id in the host, when the producer published one. */
  resultId?: string;
  /** Fingerprint of the input data. */
  dataHash?: string;
  /** Seed used by stochastic steps. */
  seed?: number;
  /** Every parameter that influenced the result. */
  params?: Record<string, string | number | boolean>;
  /** Upstream artifact ids this one was derived from. */
  upstream?: string[];
  /** ISO timestamp of production. */
  createdAt?: string;
}

/** A research artifact travelling between tools. */
export interface ResearchArtifact {
  /** Stable id, unique within a session. */
  id: string;
  /** The payload, discriminated by `payload.kind`. */
  payload: ArtifactPayload;
  /** Convenience accessor for the payload kind. */
  kind: ArtifactKind;
  /** Short bilingual title shown in a send-to menu. */
  title?: { en: string; zh: string };
  /** Where it came from. */
  provenance: ArtifactProvenance;
  /** Non-fatal remarks worth carrying along. */
  warnings?: Array<{ en: string; zh: string }>;
}

/** Narrow an artifact payload to a specific kind. */
export function payloadOf<K extends keyof ArtifactPayloadMap>(
  artifact: ResearchArtifact,
  kind: K,
): ArtifactPayloadMap[K] | undefined {
  if (artifact.payload.kind !== kind) return undefined;
  return (artifact.payload as { kind: K; data: ArtifactPayloadMap[K] }).data;
}

/** True when the artifact carries a table payload. */
export function isTableArtifact(artifact: ResearchArtifact): artifact is ResearchArtifact & {
  payload: Extract<ArtifactPayload, { kind: 'table' }>;
} {
  return artifact.payload.kind === 'table';
}

/**
 * A compatibility question between a producer artifact and a consumer
 * requirement. The handoff bus uses this to explain *why* a target tool is
 * (not) offered, instead of silently dropping it from the list.
 */
export interface ArtifactCompatibility {
  compatible: boolean;
  /** Human-readable reasons, bilingual pairs. */
  reasons: Array<{ en: string; zh: string }>;
  /** Roles the consumer asked for but the artifact does not carry. */
  missingRoles?: ArtifactColumnRole[];
}

/**
 * Check whether an artifact can feed a consumer that requires certain roles.
 * A consumer with no role requirement accepts anything of a matching kind.
 */
export function checkArtifactCompatibility(
  artifact: ResearchArtifact,
  requirement: { kinds?: ArtifactKind[]; requiredRoles?: ArtifactColumnRole[]; minRows?: number },
): ArtifactCompatibility {
  const reasons: Array<{ en: string; zh: string }> = [];
  const missingRoles: ArtifactColumnRole[] = [];

  if (requirement.kinds?.length && !requirement.kinds.includes(artifact.kind)) {
    reasons.push({
      en: `This tool consumes ${requirement.kinds.join(', ')}, not ${artifact.kind}.`,
      zh: `该工具接收 ${requirement.kinds.join('、')}，而不是 ${artifact.kind}。`,
    });
    return { compatible: false, reasons, missingRoles };
  }

  const table = payloadOf(artifact, 'table');
  const available = new Set((table?.columns ?? []).map((c) => c.role));
  for (const role of requirement.requiredRoles ?? []) {
    if (!available.has(role)) missingRoles.push(role);
  }
  if (missingRoles.length) {
    reasons.push({
      en: `Missing column role${missingRoles.length > 1 ? 's' : ''}: ${missingRoles.join(', ')}.`,
      zh: `缺少列角色${missingRoles.length > 1 ? '' : ''}：${missingRoles.join('、')}。`,
    });
  }

  if (requirement.minRows !== undefined && table) {
    if (table.rows.length < requirement.minRows) {
      reasons.push({
        en: `Needs at least ${requirement.minRows} rows, got ${table.rows.length}.`,
        zh: `至少需要 ${requirement.minRows} 行，实际 ${table.rows.length} 行。`,
      });
    }
  }

  return { compatible: reasons.length === 0, reasons, missingRoles };
}
