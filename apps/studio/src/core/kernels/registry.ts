// ==========================================================================
// Ergalics Studio — kernel registry, selection and scheduling (v2.5 R1.2)
// ==========================================================================

import type { KernelAdapter, KernelExecuteRequest, KernelId, KernelValue } from './protocol';

export type KernelAdapterFactory = () => KernelAdapter;

const factories = new Map<KernelId, KernelAdapterFactory>();
const instances = new Map<KernelId, KernelAdapter>();

export function registerKernelAdapter(id: KernelId, factory: KernelAdapterFactory): void {
  factories.set(id, factory);
  // A changed factory must not leave a stale instance bound to an old host.
  const previous = instances.get(id);
  instances.delete(id);
  if (previous) void previous.dispose().catch(() => undefined);
}

export function hasKernelAdapter(id: KernelId): boolean {
  return factories.has(id);
}

export function listKernelAdapters(): KernelId[] {
  return [...factories.keys()];
}

export function getKernelAdapter(id: KernelId): KernelAdapter {
  const existing = instances.get(id);
  if (existing) return existing;
  const factory = factories.get(id);
  if (!factory) throw new Error(`kernel adapter "${id}" is not registered`);
  const adapter = factory();
  instances.set(id, adapter);
  return adapter;
}

export async function disposeKernelAdapters(): Promise<void> {
  const all = [...instances.values()];
  instances.clear();
  await Promise.all(all.map((adapter) => adapter.dispose().catch(() => undefined)));
}

export interface KernelRecommendation {
  kernel: KernelId;
  reason: string;
}

/**
 * Task-aware kernel recommendation. Numerical linear algebra goes to the
 * native WASM kernels, statistics/plotting to Python, hypothesis tests to R.
 * Explicit user selection always wins — this is only the default suggestion.
 */
export function recommendKernel(intent: string): KernelRecommendation {
  const text = intent.toLowerCase();
  if (/\b(eigen|svd|cholesky|lu decompos|sparse solve|conjugate gradient|矩阵分解|特征值|稀疏求解)\b/.test(text)) {
    return { kernel: 'wasm', reason: 'numerical linear algebra is served by the native kernels' };
  }
  if (/(hypothesis|p-value|t-test|anova|chi-square|wilcoxon|kruskal|假设检验|方差分析|卡方)/.test(text)) {
    return { kernel: 'r', reason: 'hypothesis testing uses R statistical routines' };
  }
  if (/(plot|figure|dataframe|data frame|regression|statistics|matplotlib|pandas|绘图|回归|统计)/.test(text)) {
    return { kernel: 'python', reason: 'statistics and plotting use the Python scientific stack' };
  }
  if (/(shader|webgpu|gpu|matrix multiply|并行计算|着色器)/.test(text)) {
    return { kernel: 'gpu', reason: 'shader-class workloads run on WebGPU' };
  }
  if (/(julia|differentialequations|微分方程)/.test(text)) {
    return { kernel: 'julia', reason: 'Julia workloads use the external runner adapter' };
  }
  return { kernel: 'python', reason: 'general scientific scripting uses Python by default' };
}

/** Last-stop host facade: every caller executes through an Adapter. */
export async function executeOnKernel(
  id: KernelId,
  request: KernelExecuteRequest,
): Promise<Awaited<ReturnType<KernelAdapter['execute']>>> {
  const adapter = getKernelAdapter(id);
  await adapter.start();
  return adapter.execute(request);
}

/** Values produced by one kernel become inputs of the next (Arrow / Quantity). */
export class KernelValueBus {
  private readonly values = new Map<string, KernelValue>();

  put(values: readonly KernelValue[]): void {
    for (const value of values) this.values.set(value.name, value);
  }

  list(): KernelValue[] {
    return [...this.values.values()];
  }

  get(name: string): KernelValue | undefined {
    return this.values.get(name);
  }

  clear(): void {
    this.values.clear();
  }

  /** Replace this bus with the values of a downstream result. */
  replace(values: readonly KernelValue[]): void {
    this.clear();
    this.put(values);
  }
}

export const kernelValueBus = new KernelValueBus();
