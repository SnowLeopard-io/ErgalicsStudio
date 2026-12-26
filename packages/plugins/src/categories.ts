// ==========================================================================
// Plugin discipline taxonomy (sidebar grouping).
//
// The marketplace `category` (scientific / fun / utility) is too coarse for
// browsing, so the sidebar groups the registry into disciplines — charts,
// statistics, physics, chemistry, geography, data & AI, and fun & utility.
// The mapping is by plugin id and lives here as the single source of truth;
// unmapped ids fall back to the charts group so third-party plugins always
// show up.
// ==========================================================================

export type PluginDiscipline =
  | 'charts'
  | 'math'
  | 'physics'
  | 'engineering'
  | 'astro'
  | 'fx'
  | 'chem'
  | 'bio'
  | 'med'
  | 'geo'
  | 'env'
  | 'materials'
  | 'econ'
  | 'psych'
  | 'socio'
  | 'artsci'
  | 'cs'
  | 'data'
  | 'fun';

interface DisciplineInfo {
  id: PluginDiscipline;
  nameI18n: Record<string, string>;
}

/** Sidebar group order (display order top → bottom): analysis & math first,
 * then the natural sciences as one contiguous block, then applied sciences,
 * data tooling, and finally rendering / fun utilities. */
export const PLUGIN_DISCIPLINES: DisciplineInfo[] = [
  { id: 'charts', nameI18n: { 'zh-CN': '图表可视化', 'en-US': 'Charts' } },
  { id: 'math', nameI18n: { 'zh-CN': '数学与统计', 'en-US': 'Mathematics & Statistics' } },
  { id: 'physics', nameI18n: { 'zh-CN': '物理模拟', 'en-US': 'Physics' } },
  { id: 'chem', nameI18n: { 'zh-CN': '化学', 'en-US': 'Chemistry' } },
  { id: 'bio', nameI18n: { 'zh-CN': '生物学', 'en-US': 'Biology' } },
  { id: 'med', nameI18n: { 'zh-CN': '医学与公共卫生', 'en-US': 'Medicine & Public Health' } },
  { id: 'geo', nameI18n: { 'zh-CN': '地理', 'en-US': 'Geography' } },
  { id: 'env', nameI18n: { 'zh-CN': '环境', 'en-US': 'Environmental' } },
  { id: 'astro', nameI18n: { 'zh-CN': '天文', 'en-US': 'Astronomy' } },
  { id: 'materials', nameI18n: { 'zh-CN': '材料学', 'en-US': 'Materials' } },
  { id: 'engineering', nameI18n: { 'zh-CN': '工程仿真', 'en-US': 'Engineering' } },
  { id: 'econ', nameI18n: { 'zh-CN': '经济与金融', 'en-US': 'Economics' } },
  { id: 'psych', nameI18n: { 'zh-CN': '心理与行为', 'en-US': 'Psychology' } },
  { id: 'socio', nameI18n: { 'zh-CN': '社会科学', 'en-US': 'Social Science' } },
  { id: 'artsci', nameI18n: { 'zh-CN': '音乐与艺术科学', 'en-US': 'Music & Art Science' } },
  { id: 'cs', nameI18n: { 'zh-CN': '计算机科学', 'en-US': 'Computer Science' } },
  { id: 'data', nameI18n: { 'zh-CN': '数据与智能', 'en-US': 'Data & AI' } },
  { id: 'fx', nameI18n: { 'zh-CN': '特效渲染', 'en-US': 'Visual FX' } },
  { id: 'fun', nameI18n: { 'zh-CN': '趣味工具', 'en-US': 'Fun & Utility' } },
];

/** Discipline per plugin id (built-ins). Unmapped ids default to 'charts'. */
const DISCIPLINE_BY_PLUGIN: Record<string, PluginDiscipline> = {
  // Charts & visualisation
  'example.scatter': 'charts',
  'example.timeseries': 'charts',
  'example.heatmap': 'charts',
  'example.contour': 'charts',
  'example.surface-3d': 'charts',
  'example.voxel-3d': 'charts',
  'example.bar_chart': 'charts',
  'example.bubble': 'charts',
  'example.polar': 'charts',
  'example.network': 'charts',
  'example.sankey': 'charts',
  'example.treemap': 'charts',
  'example.parallel': 'charts',
  'example.point-cloud': 'charts',
  'example.point-cloud-3d': 'charts',
  'example.model3d': 'charts',
  'example.image': 'charts',
  'example.histogram': 'charts',
  'example.boxplot': 'charts',
  'example.violin': 'charts',
  'example.qqplot': 'charts',
  'example.errorband': 'charts',

  // Physics & simulation
  'example.particles': 'physics',
  'example.nbody': 'physics',
  'example.fluid': 'physics',
  'example.fluid3d': 'physics',
  'example.wave': 'physics',
  'example.pendulum': 'physics',
  'example.electromag': 'physics',
  'example.optics': 'physics',
  'example.em-eigensolver': 'physics',
  'example.fluid-cfd-coupler': 'physics',
  'example.physics-schrodinger': 'physics',
  'example.physics-ising': 'physics',
  'example.physics-heatengine': 'physics',
  'example.physics-diffusion': 'physics',
  'example.physics-diffraction': 'physics',
  'example.physics-trajectory': 'physics',
  'example.physics-pinn': 'physics',

  // Astronomy (research CCD pipeline + research-grade kernels)
  'astro.pipeline': 'astro',
  'example.astro-transit': 'astro',
  'example.astro-hrdiagram': 'astro',

  // Visual FX (GPU ray tracing / fluid rendering)
  'fx.blackhole': 'fx',
  'fx.water': 'fx',
  'fx.cloud': 'fx',
  'fx.sky': 'fx',
  'fx.stars': 'fx',
  'fx.ocean': 'fx',
  'fx.misty': 'fx',

  // Chemistry
  'example.chem-crystal': 'chem',
  'example.chem-reaction': 'chem',
  'example.chem-titration': 'chem',
  'example.chem-reaction-order': 'chem',
  'example.chem-turing': 'chem',

  // Geography
  'example.geomap': 'geo',
  'example.geo-solar': 'geo',
  'example.geo-climograph': 'geo',
  'example.geo-pop-pyramid': 'geo',
  'example.geo-interp': 'geo',
  'example.geo-measure': 'geo',
  'example.geo-tissot': 'geo',
  'example.geo-terrain': 'geo',
  'example.geo-gpx': 'geo',
  'example.geo-globe': 'geo',
  'example.geo-carbondating': 'geo',
  'example.geo-soilwater': 'geo',
  'example.geo-hydrology': 'geo',
  'example.geo-seismic': 'geo',
  'example.geo-minerals': 'geo',
  'example.geo-hydrogeology': 'geo',

  // Environmental science
  'example.env-aqi': 'env',
  'example.env-water': 'env',
  'example.env-greenhouse': 'env',
  'example.env-carbon': 'env',
  'example.env-biodiversity': 'env',
  'example.env-plume': 'env',
  'example.env-earth3d': 'env',
  'example.env-predator-prey': 'env',

  // Materials science
  'example.mats-xrd': 'materials',
  'example.mats-mech': 'materials',
  'example.mats-thermal': 'materials',

  // Engineering
  'example.structure': 'engineering',
  'example.eng-circuit': 'engineering',
  'example.eng-truss': 'engineering',
  'example.eng-control': 'engineering',
  'example.fem-lab': 'engineering',
  'example.eng-fluid': 'engineering',
  'example.eng-vibration': 'engineering',
  'example.eng-heat': 'engineering',
  'example.eng-mechanism': 'engineering',
  'example.eng-pcb': 'engineering',

  // Biology
  'example.protein': 'bio',
  'example.bio-enzyme': 'bio',
  'example.bio-seqalign': 'bio',
  'example.bio-popgen': 'bio',
  'example.bio-mendel': 'bio',
  'example.bio-neuron': 'bio',

  // Medicine & public health (research-grade kernels)
  'example.bio-epidemic': 'med',
  'example.bio-pk': 'med',
  'example.med-ecg': 'med',
  'example.med-imaging': 'med',
  'example.med-biostat': 'med',
  'example.med-genomics': 'med',

  // Data & AI
  'example.ai-training': 'data',
  'example.data-imageproc': 'data',
  'ai.automl': 'data',
  'ai.nlp': 'data',
  'ai.recsys': 'data',
  'ai.rl': 'data',
  'ai.xai': 'data',
  'ai.vectordb': 'data',

  // Mathematics & statistics (research-grade kernels). The former separate
  // "statistical analysis" group now lives here too.
  'example.math-fourier': 'math',
  'example.math-domaincolor': 'math',
  'example.math-odefield': 'math',
  'example.math-linalg': 'math',
  'example.math-dist': 'math',
  'example.math-numerics': 'math',
  'example.math-graph': 'math',
  'example.math-topology': 'math',
  'example.math-game': 'math',
  'example.stats-clt': 'math',
  'example.stats-markov': 'math',
  'example.stats-zipf': 'math',
  'example.stats-doe': 'math',
  'example.stats-timeseries': 'math',
  'example.stats-multivariate': 'math',
  'example.stats-nonparametric': 'math',
  'example.stats-survival': 'math',
  'example.stats-meta': 'math',
  'example.stats-bayes': 'math',
  'example.stats-conformal': 'math',

  // Economics & psychology (research-grade kernels)
  'example.econ-blackscholes': 'econ',
  'example.econ-evogame': 'econ',
  'example.psych-sdt': 'psych',
  'example.psych-rt': 'psych',

  // Social science (research-grade kernels: demography / political science /
  // sociology)
  'example.socio-popforecast': 'socio',
  'example.socio-voting': 'socio',
  'example.socio-sna': 'socio',
  'example.socio-inequality': 'socio',
  'example.socio-opinion': 'socio',

  // Music & art science (interdisciplinary)
  'example.acoustics': 'artsci',
  'example.tuning': 'artsci',
  'example.synth': 'artsci',
  'example.keys': 'artsci',
  'example.color-science': 'artsci',

  // Computer science & software engineering
  'example.algorithms': 'cs',
  'example.datastructures': 'cs',
  'example.automata': 'cs',
  'example.crypto': 'cs',
  'example.neuralviz': 'cs',
  'example.complexity': 'cs',
  'example.netproto': 'cs',

  // General-purpose simulation engines
  'example.sim-montecarlo': 'math',
  'example.sim-abm': 'physics',
  'example.sim-sd': 'engineering',
  'example.sim-des': 'engineering',

  // Fun & utility
  'fun.mandelbrot': 'fun',
  'fun.spirograph': 'fun',
  'fun.lissajous': 'fun',
  'fun.life': 'fun',
  'fun.harmonograph': 'fun',
  'fun.palette': 'fun',
  'fun.koch': 'fun',
  'fun.barnsley': 'fun',
  'fun.fireworks': 'fun',
  'fun.truchet': 'fun',

  // Declarative research plugins (one specs.ts per discipline)
  'example.econ-econometrics': 'econ',
  'example.econ-timeseries': 'econ',
  'example.econ-finance': 'econ',
  'example.econ-micro': 'econ',
  'example.econ-io': 'econ',
  'example.astro-photometry': 'astro', // 天文测光
  'example.astro-spectroscopy': 'astro', // 天文光谱
  'example.astro-coordinates': 'astro', // 坐标与观测规划
  'example.astro-stellar': 'astro', // 恒星与星系
  'example.astro-cosmology': 'astro', // 宇宙学
  'example.bio-phylogeny': 'bio', // 系统发生分析
  'example.bio-seq-function': 'bio', // 序列功能分析
  'example.bio-microscopy': 'bio', // 显微图像定量
  'example.bio-systems': 'bio', // 系统生物学
  'example.bio-exp-stats': 'bio', // 生物学实验统计
  'example.chem-spectroscopy': 'chem', // 光谱解析
  'example.chem-electrochem': 'chem', // 电化学分析
  'example.chem-thermo': 'chem', // 化学热力学与平衡
  'example.chem-reaction-network': 'chem', // 反应网络与产率
  'example.chem-huckel': 'chem', // Hückel 分子轨道
  'example.chem-analytical': 'chem', // 分析化学
  'example.data-tabular': 'data', // 表格数据科学
  'example.data-graph-ml': 'data', // 图机器学习
  'example.eng-materials': 'engineering', // 工程材料库与本构
  'example.eng-signal': 'engineering', // 系统与信号辨识
  'example.eng-reliability': 'engineering', // 可靠性分析
  'example.env-remotesensing': 'env', // 遥感与光谱指数
  'example.env-emissions': 'env', // 排放清单
  'example.env-lca': 'env', // 生命周期评价
  'example.env-water-ts': 'env', // 水质时间序列
  'example.geo-imaging': 'geo', // 遥感影像分析
  'example.geo-inversion': 'geo', // 地球物理反演
  'example.geo-structural': 'geo', // 地层与构造
  'example.geo-hydro-ts': 'geo', // 水文时间序列
  'example.geo-gnss': 'geo', // GNSS 形变
  'example.mats-microstructure': 'materials', // 显微组织定量
  'example.mats-diffraction': 'materials', // 衍射进阶分析
  'example.mats-fatigue': 'materials', // 本构与疲劳
  'example.mats-phase-diagram': 'materials', // 相图与热处理
  'example.mats-functional': 'materials', // 电化学与功能材料
  'example.math-optimisation': 'math', // 数值优化
  'example.math-quadrature': 'math', // 数值积分与边值问题
  'example.math-combinatorics': 'math', // 代数与组合
  'example.med-diagnostic': 'med', // 诊断试验评价
  'example.med-trials': 'med', // 临床试验设计与分析
  'example.med-imaging-quant': 'med', // 医学影像定量
  'example.med-omics': 'med', // 组学富集分析
  'example.med-epi': 'med', // 流行病学扩展
  'example.physics-statistical': 'physics', // 热力学与统计物理
  'example.physics-qinfo': 'physics', // 量子信息
  'example.physics-particle': 'physics', // 粒子与核物理
  'example.physics-relativity': 'physics', // 相对论与宇宙学
  'example.psych-psychometrics': 'psych', // 心理测量工作台
  'example.psych-cognitive': 'psych', // 认知实验范式
  'example.psych-phys': 'psych', // 心理物理阈值
  'example.psych-neuro': 'psych', // 生理与神经信号
  'example.sim-sensitivity': 'engineering', // 全局敏感性分析
  'example.sim-calibration': 'engineering', // 模型校准与验证
  'example.sim-optimisation': 'engineering', // 仿真优化
  'example.socio-survey': 'socio', // 调查与抽样
  'example.socio-multilevel': 'socio', // 多层与回归模型
  'example.socio-text-analysis': 'socio', // 内容与文本分析
  'example.socio-experiment': 'socio', // 社会实验
  'example.stats-cleaning': 'math', // 数据清洗与插补
  'example.stats-regression': 'math', // 回归建模
  'example.stats-causal': 'math', // 因果推断
  'example.bio-rnaseq': 'bio', // RNA-seq 差异表达
  'example.bio-flow': 'bio', // 流式细胞术门控
  'example.data-experiments': 'data', // 训练实验管理
  'example.data-causal-ml': 'data', // 因果机器学习与增益
  'example.eng-geotech': 'engineering', // 岩土与市政水力
  'example.env-air-dispersion': 'env', // 大气扩散与暴露评估
  'example.geo-spatial-stats': 'geo', // 空间统计与克里金
  'example.math-symbolic': 'math', // 符号与精确计算
  'example.med-pkpd': 'med', // 药动药效与治疗药物监测
  'example.physics-atomic': 'physics', // 原子与分子光谱
  'example.socio-demography': 'socio', // 人口与生命表分析
  'example.stats-power': 'math', // 统计功效与样本量
  'example.stats-survey': 'math', // 复杂抽样统计
  'example.stats-spatial': 'math', // 空间与网络统计
};

/** Discipline for a plugin id (unknown / third-party ids land in 'charts'). */
export function disciplineOf(pluginId: string): PluginDiscipline {
  return DISCIPLINE_BY_PLUGIN[pluginId] ?? 'charts';
}
