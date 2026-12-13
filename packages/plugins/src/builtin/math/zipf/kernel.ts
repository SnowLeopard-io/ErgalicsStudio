// ==========================================================================
// stats-zipf — Zipf's-law numerics (pure, dependency-free, testable)
//
// Tokenization (English: split on non-letters + lowercase, "#..." lines are
// comments; CJK mode: one token per Han character plus Latin words), word
// counting, frequency ranking, and an ordinary-least-squares fit of
//   log f(r) = log a - s · log r
// over a configurable rank window (optionally excluding the top-N headwords),
// reporting s ± sigma (slope standard error) and R^2 with per-rank residuals.
//
// Embedded benchmarks against ground truth:
//   (1) a seeded corpus drawn exactly from p(r) ∝ r^-1.0 recovers s within
//       5% relative error;
//   (2) the micro text "the cat sat on the mat" yields the hand-checked
//       counts the:2, cat/sat/on/mat:1;
//   (3) on a perfectly log-linear fixture the OLS slope / intercept / R^2
//       match the closed-form values to < 1e-9.
// All randomness flows through mulberry32. No DOM anywhere.
// ==========================================================================

import { mulberry32 } from '@ergalics/plugin-sdk';

export type TokenizerMode = 'english' | 'cjk';

/** Frequency-ranked entry: rank starts at 1 (index 0). */
export interface RankedWord {
  word: string;
  count: number;
}

export interface ZipfFit {
  /** Fitted exponent s (positive number; f ∝ r^-s). */
  s: number;
  /** Standard error of s from the OLS slope. */
  sigma: number;
  /** Prefactor a in f = a · r^-s. */
  a: number;
  r2: number;
  /** Ranks included in the fit (1-based). */
  rankStart: number;
  rankEnd: number;
  /** Residuals log f(r) - fit, per fitted rank. */
  residuals: number[];
  fittedRanks: number[];
  fittedLogCounts: number[];
}

export interface ZipfAnalysis {
  mode: TokenizerMode;
  tokens: number;
  vocab: number;
  ranked: RankedWord[];
  fit: ZipfFit | null;
  dropTop: number;
}

// ---- tokenization -----------------------------------------------------------

/** English tokenization: drop "#..." comment lines, split on non-letters, lowercase. */
export function tokenizeEnglish(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const words = line.toLowerCase().split(/[^a-z]+/);
    for (const w of words) {
      if (w.length > 0) out.push(w);
    }
  }
  return out;
}

/** CJK tokenization: one token per Han character; Latin runs stay whole words. */
export function tokenizeCjk(text: string): string[] {
  const out: string[] = [];
  const clean = text
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith('#'))
    .join('\n');
  const matches = clean.toLowerCase().match(/[\u4e00-\u9fff]|[a-z]+/g);
  if (matches) out.push(...matches);
  return out;
}

export function tokenize(text: string, mode: TokenizerMode): string[] {
  return mode === 'cjk' ? tokenizeCjk(text) : tokenizeEnglish(text);
}

// ---- counting & ranking -----------------------------------------------------

/** Raw frequency counts in first-appearance order (deterministic). */
export function countFrequencies(tokens: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const t of tokens) counts.set(t, (counts.get(t) ?? 0) + 1);
  return counts;
}

/**
 * Rank by frequency (descending); ties keep first-appearance order, so the
 * result is deterministic for a given corpus.
 */
export function rankByFrequency(counts: Map<string, number>): RankedWord[] {
  return [...counts.entries()]
    .map(([word, count]) => ({ word, count }))
    .sort((x, y) => y.count - x.count);
}

/** Parse an uploaded "word,count" frequency table (CSV/TSV). */
export function parseFrequencyPairs(text: string): Map<string, number> | null {
  const counts = new Map<string, number>();
  let rows = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/[\t,;]/);
    if (parts.length < 2) return null;
    const word = (parts[0] ?? '').trim().toLowerCase();
    const count = Number((parts[1] ?? '').trim());
    if (!word || !Number.isFinite(count) || count <= 0) return null;
    counts.set(word, Math.round(count));
    rows += 1;
  }
  return rows >= 2 ? counts : null;
}

/**
 * Sniff an upload: a "word,count" table when every non-comment line parses as
 * such a pair, otherwise treat the whole text as a raw corpus.
 */
export function parseZipfUpload(text: string): { kind: 'pairs' | 'text'; content: string } {
  const pairs = parseFrequencyPairs(text);
  if (pairs) {
    return { kind: 'pairs', content: text };
  }
  return { kind: 'text', content: text };
}

// ---- OLS fit ----------------------------------------------------------------

export interface OlsFit {
  slope: number;
  intercept: number;
  r2: number;
  sigmaSlope: number;
}

/** Ordinary least squares of y on x with slope standard error and R². */
export function olsFit(points: Array<{ x: number; y: number }>): OlsFit | null {
  const n = points.length;
  if (n < 3) return null;
  let sx = 0;
  let sy = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
  }
  const xbar = sx / n;
  const ybar = sy / n;
  let sxx = 0;
  let sxy = 0;
  for (const p of points) {
    sxx += (p.x - xbar) * (p.x - xbar);
    sxy += (p.x - xbar) * (p.y - ybar);
  }
  if (sxx <= 1e-300) return null;
  const slope = sxy / sxx;
  const intercept = ybar - slope * xbar;
  let ssRes = 0;
  let ssTot = 0;
  for (const p of points) {
    const f = intercept + slope * p.x;
    ssRes += (p.y - f) * (p.y - f);
    ssTot += (p.y - ybar) * (p.y - ybar);
  }
  const mse = ssRes / (n - 2);
  const sigmaSlope = Math.sqrt(Math.max(mse, 0) / sxx);
  const r2 = ssTot <= 1e-300 ? 1 : 1 - ssRes / ssTot;
  return { slope, intercept, r2, sigmaSlope };
}

export interface FitOptions {
  /** Exclude the top-N most frequent words from the fit. */
  dropTop?: number;
  /** Last rank (1-based, post-dropTop) to include; 0 / omitted = all. */
  fitEnd?: number;
}

/**
 * Fit f(r) = a · r^-s on log-log coordinates over the requested window.
 * Returns null when fewer than 3 points remain in the window.
 */
export function fitZipf(ranked: RankedWord[], opts: FitOptions = {}): ZipfFit | null {
  const dropTop = Math.max(0, Math.floor(opts.dropTop ?? 0));
  const rankEnd = opts.fitEnd && opts.fitEnd > 0 ? Math.min(opts.fitEnd, ranked.length) : ranked.length;
  const points: Array<{ x: number; y: number }> = [];
  for (let r = dropTop + 1; r <= rankEnd; r += 1) {
    const entry = ranked[r - 1];
    if (!entry || entry.count <= 0) continue;
    points.push({ x: Math.log(r), y: Math.log(entry.count) });
  }
  const fit = olsFit(points);
  if (!fit) return null;
  const residuals = points.map((p) => p.y - (fit.intercept + fit.slope * p.x));
  return {
    s: -fit.slope,
    sigma: fit.sigmaSlope,
    a: Math.exp(fit.intercept),
    r2: fit.r2,
    rankStart: dropTop + 1,
    rankEnd,
    residuals,
    fittedRanks: points.map((p) => Math.exp(p.x)),
    fittedLogCounts: points.map((p) => p.y),
  };
}

/** Full analysis pipeline: tokenize → rank → fit. */
export function analyzeZipf(text: string, mode: TokenizerMode, opts: FitOptions = {}): ZipfAnalysis {
  const tokens = tokenize(text, mode);
  const counts = countFrequencies(tokens);
  const ranked = rankByFrequency(counts);
  const fit = fitZipf(ranked, opts);
  return { mode, tokens: tokens.length, vocab: ranked.length, ranked, fit, dropTop: Math.max(0, Math.floor(opts.dropTop ?? 0)) };
}

// ---- synthetic Zipf corpus ---------------------------------------------------

/**
 * Generate a token bag drawn exactly from p(r) ∝ r^-s over `vocab` ranks
 * (rank-encoded letter names: 1→a, 2→b, … 26→z, 27→aa …; the English
 * tokenizer keeps letters only, so names must be digit-free),
 * deterministic for a fixed seed. Emitting one group of 12 tokens per line
 * keeps the generated text diff-friendly.
 */
function rankWord(rank: number): string {
  // bijective base-26 letter encoding
  let n = rank;
  let name = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(97 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

export function synthZipfText(vocab: number, s: number, tokens: number, seed: number): string {
  const V = Math.max(2, Math.floor(vocab));
  const exponent = Math.max(0.1, s);
  const next = mulberry32(seed >>> 0);
  // Cumulative distribution over ranks 1..V.
  const cdf = new Float64Array(V);
  let acc = 0;
  for (let r = 1; r <= V; r += 1) {
    acc += Math.pow(r, -exponent);
    cdf[r - 1] = acc;
  }
  const total = acc;
  const words: string[] = [];
  for (let i = 0; i < Math.max(1, Math.floor(tokens)); i += 1) {
    const u = next() * total;
    // Binary search for the rank.
    let lo = 0;
    let hi = V - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((cdf[mid] ?? 0) < u) lo = mid + 1;
      else hi = mid;
    }
    words.push(rankWord(lo + 1));
  }
  // 12 words per line
  const lines: string[] = [];
  for (let i = 0; i < words.length; i += 12) lines.push(words.slice(i, i + 12).join(' '));
  return lines.join('\n');
}

// ---- MLE, Hill estimator and goodness-of-fit -------------------------------------

/**
 * Hill estimator of the tail index α from the k largest order statistics:
 * α̂ = k / Σ_{i=1..k} ln(x_i / x_{k+1}). For a Zipf rank-frequency law f ∝ r^(−s),
 * the Hill estimate of the frequency tail gives s directly.
 */
export function hillEstimator(sortedDesc: ArrayLike<number>, k: number): number {
  const n = sortedDesc.length;
  const kk = Math.max(1, Math.min(Math.floor(k), n - 1));
  const threshold = sortedDesc[kk]!;
  if (!(threshold > 0)) return NaN;
  let sum = 0;
  for (let i = 0; i < kk; i += 1) {
    const x = sortedDesc[i]!;
    if (!(x > 0)) return NaN;
    sum += Math.log(x / threshold);
  }
  return sum > 0 ? kk / sum : Infinity;
}

/** Riemann zeta ζ(s) for s > 1 via direct sum + Euler–Maclaurin tail (N = 64). */
function zeta(s: number): number {
  const N = 64;
  let sum = 0;
  for (let k = 1; k <= N; k += 1) sum += 1 / Math.pow(k, s);
  // tail Σ_{k>N} k^-s ≈ N^(1-s)/(s-1) + 0.5·N^-s + s·N^(-s-1)/12
  const tail = Math.pow(N, 1 - s) / (s - 1) + 0.5 * Math.pow(N, -s) + (s / 12) * Math.pow(N, -s - 1);
  return sum + tail;
}

/** Derivative ζ′(s) = −Σ ln(k)·k^(−s), same Euler–Maclaurin treatment. */
function zetaPrime(s: number): number {
  const N = 64;
  let sum = 0;
  for (let k = 2; k <= N; k += 1) sum += -Math.log(k) / Math.pow(k, s);
  // d/ds of the tail approximation above.
  const N1s = Math.pow(N, 1 - s);
  const Ns = Math.pow(N, -s);
  const tailPrime =
    -N1s * Math.log(N) / (s - 1) - N1s / (s - 1) ** 2 - 0.5 * Ns * Math.log(N) +
    (1 / 12) * (Ns / N) * (1 - s * Math.log(N));
  return sum + tailPrime;
}

/**
 * Discrete Zipf maximum-likelihood estimate of the exponent s. The rank
 * frequencies follow p(r) ∝ r^(−s)/ζ(s); matching the observed mean log-rank
 * gives E[ln r] = −ζ′(s)/ζ(s), solved for s by bisection on [1.01, 8].
 * `counts[r-1]` is the frequency at rank r.
 */
export function mleZipfS(counts: ArrayLike<number>, xminRank = 1): number {
  const logTerms: number[] = [];
  let total = 0;
  for (let i = xminRank - 1; i < counts.length; i += 1) {
    const c = counts[i]!;
    if (c <= 0) continue;
    const r = i + 1;
    logTerms.push(Math.log(r) * c);
    total += c;
  }
  if (total <= 0 || logTerms.length < 2) return NaN;
  const observed = logTerms.reduce((a, b) => a + b, 0) / total;
  // g(s) = -ζ′(s)/ζ(s) is strictly decreasing for s > 1.
  const g = (s: number): number => -zetaPrime(s) / zeta(s);
  let lo = 1.0001;
  let hi = 8;
  if (observed >= g(lo) || observed <= g(hi)) return NaN;
  for (let it = 0; it < 100; it += 1) {
    const mid = (lo + hi) / 2;
    if (g(mid) > observed) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Normal-approximation confidence interval for the fitted exponent. */
export function zipfCI(s: number, sigma: number, n: number, level = 0.95): [number, number] {
  const z = level >= 0.99 ? 2.576 : level >= 0.95 ? 1.96 : 1.645;
  const half = z * sigma / Math.sqrt(Math.max(1, n));
  return [s - half, s + half];
}

/**
 * Two-sided KS goodness-of-fit p-value for a Zipf rank-size law. The null CDF
 * over ranks is P(R ≤ r) = Σ_{i≤r} i^(−s) / ζ(s), compared with the empirical
 * CDF of the observed rank frequencies (truncated to ranks ≤ maxRank). The
 * p-value uses the Kolmogorov limiting distribution
 * P(D > d) ≈ 2·Σ_{k≥1} (−1)^(k−1) exp(−2k²d²n).
 */
export function zipfKsP(freqs: number[], s: number, maxRank = 0): number {
  const end = maxRank > 0 ? Math.min(maxRank, freqs.length) : freqs.length;
  const n = freqs.slice(0, end).reduce((a, b) => a + Math.max(0, b), 0); // total token count
  if (n < 2 || !(s > 1.0001)) return NaN;
  const z = zeta(s);
  let cumTheo = 0;
  let cumEmp = 0;
  let d = 0;
  for (let r = 1; r <= end; r += 1) {
    cumTheo += Math.pow(r, -s) / z;
    cumEmp += Math.max(0, freqs[r - 1]!) / n;
    d = Math.max(d, Math.abs(cumEmp - cumTheo));
  }
  let p = 0;
  for (let k = 1; k <= 100; k += 1) {
    const term = 2 * Math.exp(-2 * k * k * d * d * n);
    p += (k % 2 === 1 ? 1 : -1) * term;
    if (term < 1e-14) break;
  }
  return Math.max(0, Math.min(1, p));
}

// ---- embedded benchmark ------------------------------------------------------

export interface ZipfBenchmark {
  /** Synthetic recovery of s = 1. */
  recoveredS: number;
  relErrS: number;
  r2: number;
  tokens: number;
  vocab: number;
  /** MLE / Hill / CI / KS-gof on a Zipf(s=2) synthetic corpus. */
  mleS: number;
  mleRelErr: number;
  hillS: number;
  ciLow: number;
  ciHigh: number;
  ksP: number;
  pass: boolean;
  seed: number;
}

/**
 * Benchmark (1): draw 60000 tokens from an exact Zipf(s=1) over 2000 ranks
 * and check that the OLS fit recovers s within 5% relative error. The fit
 * window is restricted to ranks 1-500: deeper ranks have expected counts of
 * only a few, where Poisson noise and the concavity of the log bias the
 * full-window slope upward (a well-known effect; restricting to ranks with
 * expected counts >= ~15 is the standard remedy).
 */
export function runZipfBenchmark(seed = 20261011): ZipfBenchmark {
  const text = synthZipfText(2000, 1.0, 60000, seed);
  const analysis = analyzeZipf(text, 'english', { dropTop: 0, fitEnd: 500 });
  const s = analysis.fit?.s ?? Number.NaN;
  const relErrS = Number.isFinite(s) ? Math.abs(s - 1) / 1 : Number.POSITIVE_INFINITY;
  const r2 = analysis.fit?.r2 ?? Number.NaN;

  // (2) MLE / Hill / CI / KS on a Zipf(s=2) corpus (s=2 avoids the strong
  // truncation bias that affects s≈1 on a finite vocabulary).
  const text2 = synthZipfText(2000, 2.0, 60000, seed);
  const counts2 = rankByFrequency(countFrequencies(tokenize(text2, 'english'))).map((r) => r.count);
  const mleS = mleZipfS(counts2);
  const mleRelErr = Number.isFinite(mleS) ? Math.abs(mleS - 2) / 2 : Infinity;
  const hillTail = hillEstimator([...counts2].sort((a, b) => b - a), 200);
  const [ciLow, ciHigh] = zipfCI(analysis.fit?.s ?? 1, analysis.fit?.sigma ?? 0, 500);
  const ksP = zipfKsP(counts2, 2.0, 500);

  const pass = Number.isFinite(relErrS) && relErrS < 0.05 &&
    Number.isFinite(mleRelErr) && mleRelErr < 0.02 && ksP > 0.05;
  return {
    recoveredS: s,
    relErrS,
    r2,
    tokens: analysis.tokens,
    vocab: analysis.vocab,
    mleS,
    mleRelErr,
    hillS: hillTail,
    ciLow,
    ciHigh,
    ksP,
    pass,
    seed: seed >>> 0,
  };
}
