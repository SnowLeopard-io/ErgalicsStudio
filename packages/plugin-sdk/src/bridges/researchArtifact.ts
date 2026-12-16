// ==========================================================================
// researchArtifact — the bus that carries research artifacts between tools.
//
// A research plugin computes something; the host stores it as an immutable
// `ResearchArtifact` and offers it to every compatible tool. Figure Studio is
// just one consumer of a `series` artifact — a table artifact can also feed
// the data editor, the analysis suite, the report builder or another plugin.
//
// Plugins never import host stores: the host registers an implementation of
// `ResearchArtifactHost` at boot (the same IoC pattern as the Figure Studio
// bridge), and the plugin talks to this module only.
// ==========================================================================

import type {
  ArtifactColumn,
  ArtifactColumnRole,
  ArtifactPayload,
  ResearchArtifact,
} from '../types/artifact';

export type { ResearchArtifact };

/**
 * The slice of the host the bus needs. The studio implements it with the
 * result store so an artifact is always anchored to a result record.
 */
export interface ResearchArtifactHost {
  /** Mint (or reuse) an artifact id. */
  createArtifact(
    artifact: Omit<ResearchArtifact, 'id'> & { id?: string },
  ): string | null;
  /** Register a produced artifact so it can be listed and sent. */
  publishArtifact(artifact: ResearchArtifact): void;
  /** Every artifact currently available. */
  listArtifacts(): ResearchArtifact[];
}

let host: ResearchArtifactHost | null = null;

export function setResearchArtifactHost(next: ResearchArtifactHost | null): void {
  host = next;
}

export function getResearchArtifactHost(): ResearchArtifactHost | null {
  return host;
}

/** Deterministic-ish id; the host may replace it with its own. */
let counter = 0;

function nextId(producerId: string): string {
  counter += 1;
  return `${producerId}#${counter}`;
}

/**
 * Build a table artifact from a numeric table plus its semantic columns.
 * This is the most common handoff: "here is my data, with its roles".
 */
export function tableArtifact(args: {
  producerId: string;
  producerLabel?: { en: string; zh: string };
  header: string[];
  rows: number[][];
  columns: ArtifactColumn[];
  resultId?: string;
  dataHash?: string;
  seed?: number;
  params?: Record<string, string | number | boolean>;
  upstream?: string[];
  title?: { en: string; zh: string };
  warnings?: Array<{ en: string; zh: string }>;
}): ResearchArtifact {
  return {
    id: nextId(args.producerId),
    kind: 'table',
    payload: { kind: 'table', data: { header: args.header, rows: args.rows, columns: args.columns } },
    title: args.title,
    provenance: {
      producerId: args.producerId,
      ...(args.producerLabel ? { producerLabel: args.producerLabel } : {}),
      ...(args.resultId ? { resultId: args.resultId } : {}),
      ...(args.dataHash ? { dataHash: args.dataHash } : {}),
      ...(args.seed !== undefined ? { seed: args.seed } : {}),
      ...(args.params ? { params: args.params } : {}),
      ...(args.upstream ? { upstream: args.upstream } : {}),
    },
    ...(args.warnings?.length ? { warnings: args.warnings } : {}),
  };
}

/** Build a series artifact from plotted series. */
export function seriesArtifact(args: {
  producerId: string;
  producerLabel?: { en: string; zh: string };
  series: Extract<ArtifactPayload, { kind: 'series' }>['data']['series'];
  resultId?: string;
  dataHash?: string;
  seed?: number;
  params?: Record<string, string | number | boolean>;
  upstream?: string[];
  title?: { en: string; zh: string };
}): ResearchArtifact {
  return {
    id: nextId(args.producerId),
    kind: 'series',
    payload: { kind: 'series', data: { series: args.series } },
    title: args.title,
    provenance: {
      producerId: args.producerId,
      ...(args.producerLabel ? { producerLabel: args.producerLabel } : {}),
      ...(args.resultId ? { resultId: args.resultId } : {}),
      ...(args.dataHash ? { dataHash: args.dataHash } : {}),
      ...(args.seed !== undefined ? { seed: args.seed } : {}),
      ...(args.params ? { params: args.params } : {}),
      ...(args.upstream ? { upstream: args.upstream } : {}),
    },
  };
}

/**
 * Publish an artifact to the host. Returns false when no host is registered
 * (e.g. a plugin running outside the studio), never throws — a missing
 * handoff target must not break the computation that produced the result.
 */
export function publishArtifact(artifact: ResearchArtifact): boolean {
  if (!host) return false;
  try {
    host.publishArtifact(artifact);
    return true;
  } catch {
    return false;
  }
}

/** Every artifact the host currently offers. */
export function listArtifacts(): ResearchArtifact[] {
  if (!host) return [];
  try {
    return host.listArtifacts();
  } catch {
    return [];
  }
}

/**
 * Derive the semantic columns of a numeric table. Columns whose role is
 * unknown are reported as `value`, which is the safe default: it never
 * promises a structure the data does not have.
 */
export function inferColumns(
  header: readonly string[],
  roles: Record<string, ArtifactColumnRole> = {},
  units: Record<string, string> = {},
  rows: readonly number[][] = [],
): ArtifactColumn[] {
  return header.map((name, index) => {
    const role = roles[name] ?? 'value';
    let validCount = 0;
    for (const row of rows) {
      const v = row[index];
      if (v !== undefined && Number.isFinite(v)) validCount += 1;
    }
    return {
      name,
      role,
      ...(units[name] ? { unit: units[name] } : {}),
      ...(rows.length ? { validCount } : {}),
    };
  });
}
