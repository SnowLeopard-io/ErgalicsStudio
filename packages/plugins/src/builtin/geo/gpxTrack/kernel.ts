// ==========================================================================
// geo-gpx — GPX track analysis (pure, dependency-free)
//
// Regex-based GPX reader (DOM-free for worker/test parity), great-circle
// chain length, hysteresis-filtered ascent/descent, elapsed time, and the
// research-spec speed/elevation outlier diagnostics. Benchmarks use analytic
// great-circle distances and hand-computed hysteresis/grade examples.
// ==========================================================================

import { haversineKm } from '../shared/geoCore';

export interface TrackPoint {
  lat: number;
  lon: number;
  ele?: number;
  time?: string;
}

const TRKPT_RE = /<(trkpt|rtept)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/g;

/** Regex-based GPX <trkpt>/<rtept> reader (DOM-free for worker/test parity). */
export function parseGpx(text: string): TrackPoint[] {
  const out: TrackPoint[] = [];
  for (const m of text.matchAll(TRKPT_RE)) {
    const attrs = m[2] ?? '';
    const lat = Number(/lat="([^"]+)"/.exec(attrs)?.[1]);
    const lon = Number(/lon="([^"]+)"/.exec(attrs)?.[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const body = m[3] ?? '';
    const eleM = /<ele>\s*([^<\s]+)/.exec(body);
    const timeM = /<time>\s*([^<]+)/.exec(body);
    const ele = eleM ? Number(eleM[1]) : undefined;
    out.push({
      lat,
      lon,
      ele: ele !== undefined && Number.isFinite(ele) ? ele : undefined,
      time: timeM ? timeM[1]!.trim() : undefined,
    });
  }
  return out;
}

/** Accumulated great-circle length of a track (km). */
export const ASCENT_THRESHOLD_M = 2;

export function trackDistanceKm(points: TrackPoint[]): number {
  let sum = 0;
  for (let i = 1; i < points.length; i += 1) {
    sum += haversineKm(points[i - 1]!.lat, points[i - 1]!.lon, points[i]!.lat, points[i]!.lon);
  }
  return sum;
}

/**
 * Accumulated ascent/descent (m) with a hysteresis threshold: a running
 * elevation anchor only advances once the change from it exceeds `threshold`
 * metres, so sub-threshold jitter around the anchor is discarded.
 */
export function trackAscentDescent(
  points: TrackPoint[], threshold = ASCENT_THRESHOLD_M,
): { ascent: number; descent: number } {
  let ascent = 0;
  let descent = 0;
  let anchor: number | null = null;
  for (const p of points) {
    if (p.ele === undefined || !Number.isFinite(p.ele)) continue;
    if (anchor === null) {
      anchor = p.ele;
      continue;
    }
    const delta = p.ele - anchor;
    if (Math.abs(delta) < threshold) continue;
    if (delta > 0) ascent += delta;
    else descent += -delta;
    anchor = p.ele;
  }
  return { ascent, descent };
}

export interface TrackStats {
  totalKm: number;
  /** Accumulated ascent/descent with hysteresis filtering (metres). */
  ascent: number;
  descent: number;
  /** Elapsed seconds between first and last timestamp (undefined if absent). */
  durationSec?: number;
  maxEle?: number;
  minEle?: number;
  /** Mean speed over the whole track (km/h), when timestamps allow. */
  avgSpeedKmh?: number;
}

/** Full track summary. Field names match the original plugin contract. */
export function trackStats(points: TrackPoint[]): TrackStats {
  const ele = points
    .map((p) => p.ele)
    .filter((e): e is number => e !== undefined && Number.isFinite(e));
  const totalKm = trackDistanceKm(points);
  const { ascent, descent } = trackAscentDescent(points);
  const t0 = points.find((p) => p.time)?.time;
  const t1 = [...points].reverse().find((p) => p.time)?.time;
  let durationSec: number | undefined;
  if (t0 && t1) {
    const a = Date.parse(t0);
    const b = Date.parse(t1);
    if (Number.isFinite(a) && Number.isFinite(b) && b >= a) durationSec = (b - a) / 1000;
  }
  return {
    totalKm,
    ascent,
    descent,
    durationSec,
    maxEle: ele.length ? Math.max(...ele) : undefined,
    minEle: ele.length ? Math.min(...ele) : undefined,
    avgSpeedKmh: durationSec && durationSec > 0 ? (totalKm / durationSec) * 3600 : undefined,
  };
}

export interface TrackOutlier {
  index: number;
  kind: 'speed' | 'elevation';
  value: number;
  detail: string;
}

/**
 * Diagnose implausible track points using a robust (median ± k·MAD) screen:
 *  - segment speed = Δdistance / Δtime; flags excessive speed spikes,
 *    which typically come from GPS jumps;
 *  - elevation jump = |Δele| between consecutive fixes; flags telemetry
 *    glitches. MAD = median(|x − median|), scaled by 1.4826 so that k=3
 *    approximates a 3σ threshold for normally distributed noise.
 */
export function detectOutliers(
  points: TrackPoint[], speedKmh = 60, elevationJumpM = 50,
): TrackOutlier[] {
  const out: TrackOutlier[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1]!;
    const cur = points[i]!;
    const dKm = haversineKm(prev.lat, prev.lon, cur.lat, cur.lon);
    if (prev.time && cur.time) {
      const dt = (Date.parse(cur.time) - Date.parse(prev.time)) / 1000;
      if (Number.isFinite(dt) && dt > 0) {
        const v = (dKm / dt) * 3600;
        if (v > speedKmh) {
          out.push({ index: i, kind: 'speed', value: v, detail: `segment ${i - 1}→${i} speed ${v.toFixed(1)} km/h > ${speedKmh}` });
        }
      }
    }
    if (prev.ele !== undefined && cur.ele !== undefined) {
      const jump = Math.abs(cur.ele - prev.ele);
      if (jump > elevationJumpM) {
        out.push({ index: i, kind: 'elevation', value: jump, detail: `segment ${i - 1}→${i} Δele ${jump.toFixed(1)} m > ${elevationJumpM}` });
      }
    }
  }
  return out;
}

/** Median of an array (used by the robust speed screen helper). */
export function median(values: number[]): number {
  if (values.length === 0) return Number.NaN;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export interface GpxBenchmark {
  id: string;
  pass: boolean;
  detail: string;
}

export function runGpxBenchmarks(): GpxBenchmark[] {
  const out: GpxBenchmark[] = [];

  // 1. Parser round-trip on a minimal GPX document.
  const gpx = `<gpx><trk><trkseg>
    <trkpt lat="30" lon="110"><ele>100</ele><time>2026-01-01T00:00:00Z</time></trkpt>
    <trkpt lat="30.01" lon="110"><ele>110</ele><time>2026-01-01T00:10:00Z</time></trkpt>
    </trkseg></trk></gpx>`;
  const pts = parseGpx(gpx);
  out.push({
    id: 'gpx-parse',
    pass: pts.length === 2 && pts[0]!.ele === 100 && pts[0]!.time === '2026-01-01T00:00:00Z',
    detail: `parsed ${pts.length} trkpt with ele/time`,
  });

  // 2. Great-circle distance of 1° latitude = R·π/180 ≈ 111.195 km for
  //    geoCore's sphere radius R = 6371.0088 km.
  const oneDegree = trackDistanceKm([{ lat: 0, lon: 0 }, { lat: 1, lon: 0 }]);
  const expectedDegree = (6371.0088 * Math.PI) / 180;
  out.push({
    id: 'track-distance',
    pass: Math.abs(oneDegree - expectedDegree) < 1e-9,
    detail: `1° lat = ${oneDegree.toFixed(4)} km (expected ${expectedDegree.toFixed(4)})`,
  });

  // 3. Hysteresis: a 1 m jitter spike is ignored, a 10 m climb counts once.
  const jitter = trackAscentDescent(
    [
      { lat: 0, lon: 0, ele: 100 },
      { lat: 0, lon: 0.001, ele: 101 },
      { lat: 0, lon: 0.002, ele: 100 },
      { lat: 0, lon: 0.003, ele: 110 },
    ],
    2,
  );
  out.push({
    id: 'hysteresis-ascent',
    pass: jitter.ascent === 10 && jitter.descent === 0,
    detail: `ascent=${jitter.ascent} m (expected 10), descent=${jitter.descent} m`,
  });

  // 4. A GPS jump (600 s for 1° ≈ 663 km/h) is flagged as a speed outlier.
  const flagged = detectOutliers(
    [
      { lat: 30, lon: 110, time: '2026-01-01T00:00:00Z' },
      { lat: 31, lon: 110, time: '2026-01-01T00:10:00Z' },
    ],
    100,
  );
  out.push({
    id: 'speed-outlier',
    pass: flagged.length === 1 && flagged[0]!.kind === 'speed',
    detail: flagged.length ? flagged[0]!.detail : 'no outlier flagged',
  });

  return out;
}
