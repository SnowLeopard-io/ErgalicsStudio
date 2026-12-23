// ==========================================================================
// Ergalics Studio — DAG → Python reproduction script (pure TS)
//
// Emits a runnable Python script (numpy / pandas / scipy / matplotlib) that
// replays the analysis. Known statistic/plot blocks map to real scipy/pyplot
// calls. Data-source blocks are rebuilt from their recorded parameters (or
// read back from `inputs/` with a hash check); unknown blocks degrade to a
// labelled TODO so the scaffold stays valid Python. The global seed is set up
// front so randomness is captured.
// ==========================================================================

export interface ExportNode {
  id: string;
  blockId: string;
  params: Record<string, unknown>;
  /** Upstream node ids, in connection order. */
  inputs: string[];
}

export interface ExportGraph {
  nodes: ExportNode[];
  seed: number;
  studioVersion: string;
  manifestId?: string;
  /**
   * Input files recorded by the run manifest (name + content hash). The
   * reproduction package ships these under `inputs/`; source.file blocks read
   * them back and verify the hash before use.
   */
  inputs?: Array<{ name: string; hash: string }>;
}

/** Escape a value for embedding in a single-quoted Python literal. */
function pyStr(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll("'", "\\'").replaceAll('\n', '\\n');
}

/** Rebuild a data-source block as real Python, or an explicit failure. */
function emitSource(n: ExportNode, varName: string, inputs: ExportGraph['inputs']): string {
  const p = n.params;
  const int = (key: string, fallback: number) => {
    const v = Number(p[key]);
    return Number.isFinite(v) ? Math.max(1, Math.floor(v)) : fallback;
  };
  switch (n.blockId) {
    case 'source.example_data': {
      const count = int('count', 100);
      const seed = Number.isFinite(Number(p.seed)) ? Number(p.seed) : 1;
      return [
        `# example_data: ${count} points, seed ${seed}`,
        `${varName} = _example_data(${count}, ${seed})`,
      ].join('\n');
    }
    case 'source.generate_random': {
      const count = int('count', 100);
      const seed = Number.isFinite(Number(p.seed)) ? Number(p.seed) : 0;
      return [
        `# generate_random: ${count} points, seed ${seed}`,
        `${varName} = _generate_random(${count}, ${seed})`,
      ].join('\n');
    }
    case 'source.generate_grid': {
      const size = int('size', 10);
      return [
        `# generate_grid: ${size}x${size}`,
        `${varName} = _generate_grid(${size})`,
      ].join('\n');
    }
    case 'source.file': {
      const fileName = String(p.fileName ?? '');
      const input = inputs?.find((i) => i.name === fileName);
      if (!fileName || !input) {
        return [
          `# source.file: input "${pyStr(fileName)}" was not recorded in the manifest`,
          `raise RuntimeError('Cannot reproduce source.file: input file "${pyStr(fileName)}" is missing from the reproduction package')`,
        ].join('\n');
      }
      return [
        `# source.file: ${pyStr(input.name)} (sha256 expected ${input.hash})`,
        `${varName} = pd.read_csv('inputs/${pyStr(input.name)}')`,
        `_verify_hash('inputs/${pyStr(input.name)}', '${input.hash}')`,
      ].join('\n');
    }
    default:
      return [
        `# data source ${n.id} (${n.blockId}) — reconstruction not available`,
        `raise RuntimeError('Cannot reproduce data source ${pyStr(n.blockId)}: no generator available')`,
      ].join('\n');
  }
}

/** Topologically order nodes (Kahn). Falls back to input order on a cycle. */
export function topoSort(nodes: ExportNode[]): ExportNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const indeg = new Map(nodes.map((n) => [n.id, 0]));
  for (const n of nodes) for (const up of n.inputs) if (byId.has(up)) indeg.set(n.id, (indeg.get(n.id) ?? 0) + 1);
  const queue = nodes.filter((n) => (indeg.get(n.id) ?? 0) === 0).map((n) => n.id);
  const order: ExportNode[] = [];
  const seen = new Set<string>();
  while (queue.length) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const n = byId.get(id)!;
    order.push(n);
    for (const m of nodes) {
      if (m.inputs.includes(id)) {
        indeg.set(m.id, (indeg.get(m.id) ?? 1) - 1);
        if ((indeg.get(m.id) ?? 0) === 0) queue.push(m.id);
      }
    }
  }
  // Append any nodes left out by a cycle, preserving original order.
  for (const n of nodes) if (!seen.has(n.id)) order.push(n);
  return order;
}

function col(p: Record<string, unknown>, key: string): string {
  return String(p[key] ?? '');
}

/** Emit a Python snippet for one block; returns the variable it produces. */
function emitBlock(node: ExportNode, ins: string[], varName: string): string {
  const p = node.params;
  const c = (k: string) => col(p, k);
  const r = (k: string, d: number) => Number.isFinite(Number(p[k])) ? Number(p[k]) : d;
  switch (node.blockId) {
    case 'statistics.tTestOne':
      return `# one-sample t-test\n${varName} = scipy.stats.ttest_1samp(${ins[0]}['${c('column')}'], popmean=${r('mu', 0)})`;
    case 'statistics.tTestTwo':
      return `# two-sample (Welch) t-test\n${varName} = scipy.stats.ttest_ind(${ins[0]}['${c('xColumn')}'], ${ins[1]}['${c('yColumn')}'], equal_var=False)`;
    case 'statistics.tTestPaired':
      return `# paired t-test\n${varName} = scipy.stats.ttest_rel(${ins[0]}['${c('xColumn')}'], ${ins[1]}['${c('yColumn')}'])`;
    case 'statistics.anova':
      return `# one-way ANOVA\n${varName} = scipy.stats.f_oneway(${ins.map((v) => `${v}['${c('column')}']`).join(', ')})`;
    case 'statistics.mannWhitney':
      return `# Mann-Whitney U test\n${varName} = scipy.stats.mannwhitneyu(${ins[0]}['${c('xColumn')}'], ${ins[1]}['${c('yColumn')}'])`;
    case 'statistics.chiSquare':
      // The studio kernel does *not* apply Yates' continuity correction, so the
      // script must opt out of scipy's default (correction=True) to match.
      return `# chi-square test of independence\n${varName} = scipy.stats.chi2_contingency(${ins[0]}, correction=False)`;
    case 'statistics.correlation':
      return `# correlation (${c('method') || 'pearson'})\n${varName} = ${c('method') === 'spearman' ? 'scipy.stats.spearmanr' : 'np.corrcoef'}(${ins[0]}['${c('xColumn')}'], ${ins[1]}['${c('yColumn')}'])`;
    case 'statistics.cohensD':
      return `# Cohen's d\n${varName} = (_mean(${ins[0]}['${c('xColumn')}']) - _mean(${ins[1]}['${c('yColumn')}'])) / _pooled_sd(${ins[0]}['${c('xColumn')}'], ${ins[1]}['${c('yColumn')}'])`;
    case 'statistics.correction':
      return `# multiple-comparison correction (${c('method')})\n${varName} = _correct([${ins.join(', ')}], method='${c('method')}', alpha=${r('alpha', 0.05)})`;
    case 'plot.histogram':
      return `fig, ax = plt.subplots()\nax.hist(${ins[0]}['${c('column')}'])\nax.set_xlabel('${c('column')}')\nax.set_ylabel('count')\nfig.savefig('${varName}.png')`;
    case 'plot.line':
      return `fig, ax = plt.subplots()\nax.plot(${ins[0]}['${c('xColumn')}'], ${ins[0]}['${c('yColumn')}'])\nfig.savefig('${varName}.png')`;
    case 'plot.scatter':
      return `fig, ax = plt.subplots()\nax.scatter(${ins[0]}['${c('xColumn')}'], ${ins[0]}['${c('yColumn')}'])\nfig.savefig('${varName}.png')`;
    case 'plot.bar':
      return `fig, ax = plt.subplots()\nax.bar(${ins[0]}['${c('column')}'].value_counts().index, ${ins[0]}['${c('column')}'].value_counts().values)\nfig.savefig('${varName}.png')`;
    default:
      return `# block ${node.id} (${node.blockId}) — reproduction template not available`;
  }
}

/** Generate a runnable Python reproduction script from a graph. */
export function dagToPython(graph: ExportGraph): string {
  const header = [
    '# Reproduced by Ergalics Studio',
    graph.manifestId ? `# run: ${graph.manifestId}` : '',
    `# studio_version: ${graph.studioVersion}`,
    `# seed: ${graph.seed}`,
    'import numpy as np',
    'import pandas as pd',
    'import scipy.stats as scipy',
    'import matplotlib.pyplot as plt',
    '',
    'np.random.seed(' + graph.seed + ')',
    '',
    '# --- helpers (stand-ins for the studios statistics kernel) ---',
    'def _fnv1a(text):',
    '    h = 0x811c9dc5',
    '    for byte in text.encode("utf-8"):',
    '        h ^= byte',
    '        h = (h * 0x01000193) & 0xffffffff',
    '    return format(h, "08x")',
    '',
    'def _verify_hash(path, expected):',
    '    with open(path, "r", encoding="utf-8") as f:',
    '        actual = _fnv1a(f.read())',
    '    if actual != expected:',
    '        raise RuntimeError(f"input hash mismatch: {path} expected {expected}, got {actual}")',
    '',
    'def _lcg(seed):',
    '    s = seed & 0xffffffff',
    '    def next_u():',
    '        nonlocal s',
    '        s = (s * 1664525 + 1013904223) & 0xffffffff',
    '        return s / 0xffffffff',
    '    return next_u',
    '',
    'def _example_data(count, seed):',
    '    rand = _lcg(seed)',
    '    t = np.array([(i / count) * np.pi * 2 for i in range(count)])',
    '    x = np.sin(t) + np.array([(rand() - 0.5) * 0.2 for _ in range(count)])',
    '    return pd.DataFrame({"t": t, "x": x})',
    '',
    'def _generate_random(count, seed):',
    '    rand = _lcg(seed)',
    '    return pd.DataFrame({"x": [rand() for _ in range(count)]})',
    '',
    'def _generate_grid(size):',
    '    xs = [i for i in range(size) for _ in range(size)]',
    '    ys = [j for _ in range(size) for j in range(size)]',
    '    return pd.DataFrame({"x": xs, "y": ys})',
    '',
    'def _mean(a): return float(np.mean(a))',
    'def _pooled_sd(a, b):',
    '    na, nb = len(a), len(b)',
    '    return float(np.sqrt(((na - 1) * np.var(a, ddof=1) + (nb - 1) * np.var(b, ddof=1)) / (na + nb - 2)))',
    'def _correct(pvals, method="bonferroni", alpha=0.05):',
    '    import statsmodels.stats.multitest as sm',
    '    # The studio block uses "bh"; statsmodels spells it "fdr_bh". Passing "bh"',
    '    # straight through raises ValueError.',
    '    _m = {"bh": "fdr_bh", "fdr_bh": "fdr_bh", "by": "fdr_by", "holm": "holm", "bonferroni": "bonferroni"}.get(method, method)',
    '    # multipletests returns (reject, pvals_corrected, ...); the kernel exposes',
    '    # only the adjusted p-values, so return that array to keep them aligned.',
    '    return sm.multipletests(list(pvals), alpha=alpha, method=_m)[1]',
    '',
    '# --- data sources (reconstruct from the run manifest inputs) ---',
  ]
    .filter((l) => l !== '')
    .join('\n');

  const ordered = topoSort(graph.nodes);
  const varOf = new Map<string, string>();
  ordered.forEach((n, i) => varOf.set(n.id, `n${i}`));

  const body: string[] = [];
  for (const n of ordered) {
    const ins = n.inputs.map((up) => varOf.get(up) ?? `n_UNKNOWN_${up}`);
    if (n.blockId.startsWith('data_source') || n.blockId.startsWith('source.')) {
      body.push(emitSource(n, varOf.get(n.id)!, graph.inputs));
      continue;
    }
    body.push(emitBlock(n, ins, varOf.get(n.id)!));
  }

  return `${header}\n\n${body.join('\n\n')}\n`;
}
