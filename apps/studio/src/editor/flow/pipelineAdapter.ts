// ==========================================================================
// Ergalics Studio — bridge between ResearchArtifact pipelines and Flow canvas
//
// Lets the existing Flow block canvas act as the drag-and-drop editor for
// cross-plugin pipelines: PipelineSpec <-> BlockGraphState in both directions,
// with ArtifactKind port contracts preserved on the Flow blocks. The canvas
// owns interaction and layout; core/pipeline stays the execution authority.
// ==========================================================================

import type { ArtifactKind } from '@ergalics/plugin-sdk/types';
import { blockRegistry } from '@/blocks/registry';
import { layoutPipelineGraph } from '@/core/pipeline/layout';
import { serializableSpec } from '@/core/pipeline/engine';
import { canConnectPipelinePorts } from '@/core/pipeline/edit';
import type {
  PipelineEndpoint,
  PipelineRegistry,
  PipelineSpec,
} from '@/core/pipeline/types';
import type {
  BlockCategory,
  BlockConnection,
  BlockGraphState,
  BlockMeta,
  DataType,
  PortDef,
} from '@/types/block';

export const PIPELINE_BLOCK_PREFIX = 'pipeline.';

/** Preserve provenance pluginIds across a canvas round-trip without polluting
 *  BlockInstance.params (which is user-editable parameter state). */
const pluginIds = new Map<string, string>();
const specMeta = new Map<string, Pick<PipelineSpec, 'id' | 'name' | 'version'>>();

function signatureOf(items: ReadonlyArray<{ id: string }>): string {
  return items.map((item) => item.id).join('|');
}

/** Coarse Flow dataType projected from a research artifact contract. */
export function artifactKindToDataType(kind: ArtifactKind): DataType {
  if (kind === 'table' || kind === 'matrix' || kind === 'csv' || kind === 'field' || kind === 'mesh') {
    return 'DataTable';
  }
  if (kind === 'series' || kind === 'figure' || kind === 'workflow') return 'RenderedView';
  return 'Scalar';
}

/** Explicit palette category per executor (keeps the module library organized). */
export const PIPELINE_CATEGORIES: Record<string, BlockCategory> = {
  'clean-table': 'transform',
  'normalize-table': 'transform',
  'filter-table': 'filter',
  'resample-table': 'transform',
  'group-aggregate': 'transform',
  'table-to-measurement': 'transform',
  'pearson-test': 'statistics',
  'spearman-test': 'statistics',
  'ols-regression': 'statistics',
  'student-t-test': 'statistics',
  'anova-oneway': 'statistics',
  'correlation-matrix': 'statistics',
  'histogram-from-data': 'statistics',
  'bootstrap-ci': 'statistics',
  'exponential-fit': 'statistics',
  'kmeans-cluster': 'statistics',
  'enzyme-kinetics': 'statistics',
  'scatter-from-data': 'visualize',
  'smooth-series': 'visualize',
  'series-derivative': 'signal',
  'matrix-to-series': 'visualize',
  'merge-series': 'visualize',
  'field-from-table': 'data_source',
  'poisson-solve': 'compute',
  'center-profile': 'compute',
  'heat-diffusion': 'compute',
  'wave-propagation': 'compute',
  'gradient-magnitude': 'compute',
  'fft-spectrum': 'signal',
  'matrix-normalize': 'math',
  'interpolate-series': 'math',
  'golden-section-min': 'math',
  'blackbody-spectrum': 'data_source',
  'reaction-kinetics': 'data_source',
  'population-growth': 'data_source',
  'kepler-orbit': 'data_source',
  'titration-curve': 'data_source',
  'export-bundle': 'output',
};

function categoryFor(executorId: string, emits: ArtifactKind[]): BlockCategory {
  return PIPELINE_CATEGORIES[executorId]
    ?? (emits.some((k) => k === 'workflow' || k === 'result' || k === 'figure') ? 'output'
      : emits.some((k) => k === 'series') ? 'visualize' : 'compute');
}

interface Bilingual {
  zh: string;
  en: string;
}

/** Display labels for pipeline executors and their parameters (UI layer only). */
export const PIPELINE_LABELS: Record<string, {
  name: Bilingual;
  description: Bilingual;
  params?: Record<string, Bilingual>;
}> = {
  'clean-table': {
    name: { zh: '清洗数据表', en: 'Clean Table' },
    description: { zh: '按列角色剔除无效行，输出干净表格', en: 'Drop invalid rows by column role' },
    params: { dropInvalid: { zh: '剔除无效行', en: 'Drop invalid rows' } },
  },
  'pearson-test': {
    name: { zh: 'Pearson 相关检验', en: 'Pearson Correlation Test' },
    description: { zh: '计算 Pearson 相关系数与显著性检验', en: 'Compute Pearson correlation and p-value' },
    params: { confidenceLevel: { zh: '置信水平', en: 'Confidence level' } },
  },
  'scatter-from-data': {
    name: { zh: '散点图', en: 'Scatter Chart' },
    description: { zh: '从清洗后的表格绘制散点图', en: 'Render a scatter chart from table data' },
  },
  'field-from-table': {
    name: { zh: '表格转场', en: 'Field from Table' },
    description: { zh: '将表格数值采样为规则场', en: 'Sample table values into a regular field' },
    params: { size: { zh: '网格尺寸', en: 'Grid size' } },
  },
  'poisson-solve': {
    name: { zh: '泊松方程求解', en: 'Poisson Solver' },
    description: { zh: '迭代求解二维泊松方程', en: 'Iteratively solve a 2D Poisson equation' },
    params: {
      iterations: { zh: '迭代次数', en: 'Iterations' },
      omega: { zh: '松弛因子', en: 'Relaxation factor' },
      sourceScale: { zh: '源项强度', en: 'Source scale' },
    },
  },
  'center-profile': {
    name: { zh: '中心剖面图', en: 'Center Profile' },
    description: { zh: '提取场中心一行并绘制剖面曲线', en: 'Extract the center row of a field as a profile' },
  },
  'export-bundle': {
    name: { zh: '导出产物包', en: 'Export Bundle' },
    description: { zh: '汇总上游产物并生成导出清单', en: 'Collect upstream artifacts into an export bundle' },
    params: { format: { zh: '导出格式', en: 'Export format' } },
  },
  'normalize-table': {
    name: { zh: '归一化数据表', en: 'Normalize Table' },
    description: { zh: 'Z-score / 最小最大 / 稳健标准化数值列', en: 'Z-score, min-max or robust scaling of numeric columns' },
    params: { method: { zh: '归一化方法', en: 'Method' } },
  },
  'filter-table': {
    name: { zh: '筛选数据表', en: 'Filter Table' },
    description: { zh: '按指定列区间保留数据行', en: 'Keep rows whose column value lies in a range' },
    params: {
      role: { zh: '列角色', en: 'Column role' },
      min: { zh: '下限', en: 'Minimum' },
      max: { zh: '上限', en: 'Maximum' },
    },
  },
  'resample-table': {
    name: { zh: '重采样数据表', en: 'Resample Table' },
    description: { zh: '按 x 列等距线性插值重采样表格', en: 'Linearly resample a table onto an evenly spaced x grid' },
    params: { points: { zh: '采样点数', en: 'Points' } },
  },
  'group-aggregate': {
    name: { zh: '分组聚合', en: 'Group Aggregate' },
    description: { zh: '按分组列统计均值 / 求和 / 极值', en: 'Aggregate values by a group column into a matrix' },
    params: { stat: { zh: '统计量', en: 'Statistic' } },
  },
  'table-to-measurement': {
    name: { zh: '表格转测量向量', en: 'Table to Measurement' },
    description: { zh: '提取各数值列均值形成测量向量', en: 'Extract column means as a measurement vector' },
  },
  'spearman-test': {
    name: { zh: 'Spearman 秩相关', en: 'Spearman Correlation' },
    description: { zh: '计算秩相关系数与 t 检验 p 值', en: 'Compute rank correlation and its p-value' },
  },
  'ols-regression': {
    name: { zh: '最小二乘回归', en: 'OLS Regression' },
    description: { zh: '拟合线性模型并输出残差、杠杆值与置信区间', en: 'Fit a linear model with residuals, leverage and confidence intervals' },
  },
  'student-t-test': {
    name: { zh: 'Welch t 检验', en: 'Welch t-Test' },
    description: { zh: '两组样本的 Welch t 检验与 Cohen d 效应量', en: 'Two-group Welch t-test with Cohen d effect size' },
  },
  'anova-oneway': {
    name: { zh: '单因素方差分析', en: 'One-way ANOVA' },
    description: { zh: '多组均值比较的 F 检验与 η² 效应量', en: 'Compare group means with F statistic and η² effect size' },
  },
  'correlation-matrix': {
    name: { zh: '相关系数矩阵', en: 'Correlation Matrix' },
    description: { zh: '计算所有数值列两两 Pearson 相关系数', en: 'Pairwise Pearson correlations of numeric columns' },
  },
  'histogram-from-data': {
    name: { zh: '直方图统计', en: 'Histogram' },
    description: { zh: '按分箱统计数值分布并输出柱状序列', en: 'Compute binned frequencies as a bar series' },
    params: {
      bins: { zh: '分箱数', en: 'Bins' },
      role: { zh: '列角色', en: 'Column role' },
    },
  },
  'bootstrap-ci': {
    name: { zh: 'Bootstrap 置信区间', en: 'Bootstrap CI' },
    description: { zh: '可复现随机种子的均值重抽样置信区间', en: 'Seeded bootstrap confidence interval of the mean' },
    params: {
      samples: { zh: '重抽样次数', en: 'Replicates' },
      level: { zh: '置信水平', en: 'Confidence level' },
      seed: { zh: '随机种子', en: 'Seed' },
    },
  },
  'exponential-fit': {
    name: { zh: '指数拟合', en: 'Exponential Fit' },
    description: { zh: '对数线性化拟合 y = a·exp(bx)', en: 'Log-linear fit of y = a·exp(bx)' },
  },
  'smooth-series': {
    name: { zh: '移动平均平滑', en: 'Smooth Series' },
    description: { zh: '滑动窗口均值平滑曲线', en: 'Moving-average smoothing of a series' },
    params: { window: { zh: '窗口宽度', en: 'Window' } },
  },
  'series-derivative': {
    name: { zh: '数值导数', en: 'Numerical Derivative' },
    description: { zh: '中心差分求一阶或二阶导数', en: 'First or second derivative by central differences' },
    params: { order: { zh: '导数阶数', en: 'Order' } },
  },
  'matrix-to-series': {
    name: { zh: '矩阵行转曲线', en: 'Matrix Row to Series' },
    description: { zh: '提取矩阵指定行生成曲线', en: 'Extract one row of a matrix as a line series' },
    params: { row: { zh: '行号（-1 为中心）', en: 'Row (-1 = center)' } },
  },
  'merge-series': {
    name: { zh: '合并曲线', en: 'Merge Series' },
    description: { zh: '合并两路曲线为同一序列集', en: 'Combine two series payloads into one' },
  },
  'heat-diffusion': {
    name: { zh: '热扩散演化', en: 'Heat Diffusion' },
    description: { zh: '显式有限差分求解二维热传导方程', en: 'Explicit finite-difference 2D heat equation' },
    params: {
      steps: { zh: '时间步数', en: 'Steps' },
      alpha: { zh: '扩散系数', en: 'Alpha' },
    },
  },
  'wave-propagation': {
    name: { zh: '波动传播', en: 'Wave Propagation' },
    description: { zh: '二维波动方程显式时间积分', en: 'Explicit 2D wave equation integration' },
    params: {
      steps: { zh: '时间步数', en: 'Steps' },
      c2: { zh: '波速平方', en: 'c²' },
    },
  },
  'gradient-magnitude': {
    name: { zh: '梯度幅值场', en: 'Gradient Magnitude' },
    description: { zh: '中心差分计算标量场梯度幅值', en: 'Central-difference gradient magnitude of a field' },
    params: { scale: { zh: '缩放比例', en: 'Scale' } },
  },
  'fft-spectrum': {
    name: { zh: '傅里叶频谱', en: 'FFT Spectrum' },
    description: { zh: '离散傅里叶变换幅值谱', en: 'Discrete Fourier amplitude spectrum' },
    params: { maxFreq: { zh: '最高频率序号', en: 'Max frequency bin' } },
  },
  'matrix-normalize': {
    name: { zh: '归一化矩阵', en: 'Normalize Matrix' },
    description: { zh: '全矩阵 / 单行最小最大或 Z-score 归一化', en: 'Global or row-wise min-max / z-score matrix scaling' },
    params: { method: { zh: '归一化方法', en: 'Method' } },
  },
  'interpolate-series': {
    name: { zh: '曲线插值重采样', en: 'Interpolate Series' },
    description: { zh: '按等距 x 线性插值重采样曲线', en: 'Resample a series onto an evenly spaced x grid' },
    params: { points: { zh: '采样点数', en: 'Points' } },
  },
  'golden-section-min': {
    name: { zh: '黄金分割极小值', en: 'Golden-Section Minimum' },
    description: { zh: '在曲线区间内搜索 y 的极小值位置', en: 'Locate the minimum of a series by golden-section search' },
    params: { iterations: { zh: '迭代次数', en: 'Iterations' } },
  },
  'blackbody-spectrum': {
    name: { zh: '黑体辐射谱', en: 'Blackbody Spectrum' },
    description: { zh: '按普朗克定律生成给定温度的光谱', en: 'Generate a Planck radiation spectrum at a given temperature' },
    params: {
      temperature: { zh: '温度 (K)', en: 'Temperature (K)' },
      points: { zh: '采样点数', en: 'Points' },
    },
  },
  'reaction-kinetics': {
    name: { zh: '反应动力学', en: 'Reaction Kinetics' },
    description: { zh: '按级数积分反应物浓度衰减曲线', en: 'Integrate an n-th order concentration decay law' },
    params: {
      k: { zh: '速率常数', en: 'Rate constant' },
      order: { zh: '反应级数', en: 'Order' },
      c0: { zh: '初始浓度', en: 'Initial concentration' },
      duration: { zh: '反应时长', en: 'Duration' },
      points: { zh: '采样点数', en: 'Points' },
    },
  },
  'population-growth': {
    name: { zh: '种群增长模型', en: 'Population Growth' },
    description: { zh: 'Logistic 种群增长曲线', en: 'Logistic population growth curve' },
    params: {
      r: { zh: '增长率', en: 'Growth rate' },
      K: { zh: '环境容量', en: 'Carrying capacity' },
      N0: { zh: '初始数量', en: 'Initial population' },
      duration: { zh: '时长', en: 'Duration' },
      points: { zh: '采样点数', en: 'Points' },
    },
  },
  'kepler-orbit': {
    name: { zh: '开普勒轨道', en: 'Kepler Orbit' },
    description: { zh: '牛顿迭代求解开普勒方程生成轨道', en: 'Solve Kepler equation to generate an elliptical orbit' },
    params: {
      a: { zh: '半长轴', en: 'Semi-major axis' },
      e: { zh: '偏心率', en: 'Eccentricity' },
      points: { zh: '采样点数', en: 'Points' },
    },
  },
  'titration-curve': {
    name: { zh: '滴定解离曲线', en: 'Titration Curve' },
    description: { zh: 'Henderson-Hasselbalch 解离分数曲线', en: 'Henderson-Hasselbalch dissociation fraction' },
    params: {
      pKa: { zh: 'pKa', en: 'pKa' },
      pHStart: { zh: '起始 pH', en: 'Start pH' },
      pHEnd: { zh: '终止 pH', en: 'End pH' },
      points: { zh: '采样点数', en: 'Points' },
    },
  },
  'enzyme-kinetics': {
    name: { zh: '酶动力学拟合', en: 'Enzyme Kinetics Fit' },
    description: { zh: 'Hanes-Woolf 线性化估计 Vmax 与 Km', en: 'Estimate Vmax and Km via Hanes-Woolf linearization' },
  },
  'kmeans-cluster': {
    name: { zh: 'K-Means 聚类', en: 'K-Means Clustering' },
    description: { zh: '二维点集聚类并输出簇中心与收敛报告', en: 'Cluster 2D points and return centers with convergence' },
    params: {
      k: { zh: '簇数', en: 'Clusters' },
      iterations: { zh: '最大迭代', en: 'Max iterations' },
      seed: { zh: '随机种子', en: 'Seed' },
    },
  },
};

export const ARTIFACT_KIND_LABELS: Record<ArtifactKind, Bilingual> = {
  table: { zh: '数据表', en: 'Table' },
  matrix: { zh: '矩阵', en: 'Matrix' },
  csv: { zh: 'CSV', en: 'CSV' },
  field: { zh: '场', en: 'Field' },
  mesh: { zh: '网格', en: 'Mesh' },
  series: { zh: '序列', en: 'Series' },
  figure: { zh: '图形', en: 'Figure' },
  model: { zh: '模型', en: 'Model' },
  diagnostics: { zh: '诊断', en: 'Diagnostics' },
  workflow: { zh: '工作流', en: 'Workflow' },
  result: { zh: '结果', en: 'Result' },
  measurement: { zh: '测量向量', en: 'Measurement' },
};

function portDef(id: string, kind: ArtifactKind, required: boolean): PortDef {
  return {
    id,
    label: `${id} · ${ARTIFACT_KIND_LABELS[kind]?.zh ?? kind}`,
    type: 'data',
    dataType: artifactKindToDataType(kind),
    artifactKind: kind,
    required,
  };
}

/** Build a Flow block descriptor for every registered pipeline executor. */
export function pipelineBlockMeta(executorId: string, registry: PipelineRegistry): BlockMeta | null {
  const def = registry[executorId];
  if (!def) return null;
  const labels = PIPELINE_LABELS[executorId];
  return {
    id: `${PIPELINE_BLOCK_PREFIX}${executorId}`,
    category: categoryFor(executorId, def.emits.map((p) => p.kind)),
    name: labels?.name.zh ?? executorId,
    nameI18n: labels ? { 'zh-CN': labels.name.zh, en: labels.name.en } : undefined,
    description: labels?.description.zh ?? `Pipeline step: ${executorId}`,
    descriptionI18n: labels ? { 'zh-CN': labels.description.zh, en: labels.description.en } : undefined,
    icon: 'pipeline',
    color: 'var(--color-accent)',
    inputs: def.accepts.map((p) => portDef(p.id, p.kind, p.required !== false)),
    outputs: def.emits.map((p) => portDef(p.id, p.kind, false)),
    defaultParams: {},
    paramLabels: labels?.params
      ? Object.fromEntries(Object.entries(labels.params).map(([key, v]) => [key, { label: v.zh, labelI18n: { 'zh-CN': v.zh, en: v.en } }]))
      : undefined,
    gpuMode: 'auto',
  };
}

/** Register all pipeline executors as Flow palette blocks (idempotent). */
export function registerPipelineBlocks(registry: PipelineRegistry): void {
  for (const executorId of Object.keys(registry)) {
    const meta = pipelineBlockMeta(executorId, registry);
    if (meta && !blockRegistry.get(meta.id)) blockRegistry.register(meta);
  }
}

/** Convert a PipelineSpec into an editable Flow graph. */
export function pipelineToFlowGraph(
  spec: PipelineSpec,
  registry: PipelineRegistry,
): BlockGraphState {
  const layout = layoutPipelineGraph(spec, registry);
  // Flow nodes carry parameter rows and port rows, so vertical spacing must
  // be wider than the compact step-graph layout to avoid overlapping cards.
  const positions = new Map(layout.nodes.map((n) => [n.id, { x: n.x * 1.6, y: n.y * 2.8 }]));
  for (const step of spec.steps) pluginIds.set(step.id, step.pluginId);
  specMeta.set(signatureOf(spec.steps), { id: spec.id, name: spec.name, version: spec.version });
  return {
    instances: spec.steps.map((step) => ({
      id: step.id,
      blockId: `${PIPELINE_BLOCK_PREFIX}${step.executorId}`,
      position: positions.get(step.id) ?? { x: 40, y: 40 },
      params: { ...(step.params ?? {}) },
    })),
    connections: spec.edges.map((edge) => ({
      id: `pipe_${edge.from.step}.${edge.from.port}->${edge.to.step}.${edge.to.port}`,
      from: { nodeId: edge.from.step, portId: edge.from.port },
      to: { nodeId: edge.to.step, portId: edge.to.port },
    })),
    viewport: { x: 0, y: 0, zoom: 1 },
  };
}

export interface FlowToPipelineResult {
  spec: PipelineSpec;
  rejected: Array<{ from: PipelineEndpoint; to: PipelineEndpoint; reason: string }>;
}

/** Convert a Flow graph back into a validated, executable PipelineSpec. */
export function flowGraphToPipeline(
  graph: BlockGraphState,
  registry: PipelineRegistry,
): FlowToPipelineResult {
  const steps = graph.instances
    .filter((inst) => inst.blockId.startsWith(PIPELINE_BLOCK_PREFIX))
    .map((inst) => {
      const executorId = inst.blockId.slice(PIPELINE_BLOCK_PREFIX.length);
      const params: Record<string, string | number | boolean> = {};
      for (const [key, value] of Object.entries(inst.params ?? {})) {
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
          params[key] = value;
        }
      }
      return {
        id: inst.id,
        pluginId: pluginIds.get(inst.id) ?? `example.${executorId}`,
        executorId,
        ...(Object.keys(params).length ? { params } : {}),
      };
    });
  const byExecutor = new Map(steps.map((s) => [s.id, s.executorId]));
  const ignored = new Set(graph.instances
    .filter((inst) => !inst.blockId.startsWith(PIPELINE_BLOCK_PREFIX))
    .map((inst) => inst.id));
  let spec: PipelineSpec = serializableSpec({
    ...(specMeta.get(signatureOf(steps)) ?? { id: 'flow-pipeline' }),
    steps,
    edges: [],
  });
  const rejected: FlowToPipelineResult['rejected'] = [];
  const connections: BlockConnection[] = [...graph.connections];
  for (const conn of connections) {
    const from = { step: conn.from.nodeId, port: conn.from.portId };
    const to = { step: conn.to.nodeId, port: conn.to.portId };
    if (ignored.has(from.step) || ignored.has(to.step) || !byExecutor.has(from.step) || !byExecutor.has(to.step)) {
      continue;
    }
    const check = canConnectPipelinePorts(spec, from, to, registry);
    if (!check.ok) {
      rejected.push({ from, to, reason: check.detail ?? check.reason ?? 'invalid' });
      continue;
    }
    spec = serializableSpec({ ...spec, edges: [...spec.edges, { from, to }] });
  }
  return { spec, rejected };
}
