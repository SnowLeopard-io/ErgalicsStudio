# 典型科研工作流 / Typical Research Workflows

> 由 `node scripts/gen-methodology.mjs` 生成，所有插件 ID 均对应真实内置 spec。
> Generated from live specs; every plugin ID below resolves to a real built-in plugin.

## 统一闭环 / Common Loop

1. **导入 / Ingest**：工作台「文件」或共享文件选择器 → 统一 schema 绑定 + `DataQualitySummary`（缺失、常量列、重复行、非法值、单位覆盖、规模上限）。
2. **预处理 / Prepare**：缺失策略、异常值策略、归一化，同一路径作用于内置样例与真实文件。
3. **计算与诊断 / Compute & Diagnose**：固定 seed、bootstrap 置信区间、适用假设警告。
4. **导出 / Export**：Figure Studio 600 dpi PNG + 绘图数据 CSV；`ResultRecord` 携带输入指纹、参数、方法学元数据与结果指纹。
5. **复现 / Reproduce**：`reproduceResult` 仅凭结果包重算并校验指纹与审计链。

## 化学 / Chemistry — 光谱定量与热力学一致性

- **数据入口 / Input:** JCAMP-DX / CSV（波长、吸光度、温度）
- **说明 / Notes:** 导入真实 JCAMP-DX 或仪器 CSV，先做缺失与离群诊断，再完成标定与热力学量计算，最后按 Figure Studio 导出 600 dpi 图与含单位/方法学的 ResultRecord。
- **流水线 / Chain:**
  1. `example.stats-cleaning` — 数据清洗与插补 / Data Cleaning & Imputation
  2. `example.chem-analytical` — 分析化学 / Analytical Chemistry
  3. `example.chem-thermo` — 化学热力学与平衡 / Chemical Thermodynamics
  4. `example.chem-spectroscopy` — 光谱解析 / Spectroscopy Analysis

## 经济 / Economics — 时间序列与投入产出

- **数据入口 / Input:** CSV / XLSX（年份、价格、产出、资本、劳动）
- **说明 / Notes:** 从真实统计年鉴 CSV 进入，走统一列契约与质量摘要，计算趋势/投入产出系数，导出带单位的结果表与复现记录。
- **流水线 / Chain:**
  1. `example.stats-cleaning` — 数据清洗与插补 / Data Cleaning & Imputation
  2. `example.econ-timeseries` — 时间序列计量 / Econometric Time Series
  3. `example.econ-io` — 投入产出与增长核算 / Input–Output & Growth
  4. `example.econ-finance` — 金融分析 / Financial Analysis

## 心理 / Psychology — 心理测量与认知实验

- **数据入口 / Input:** CSV（被试、条件、反应时、正确率、量表题项）
- **说明 / Notes:** 导入实验导出的试次表，检查常量列与重复行，输出信度、效应量与置信区间，并保留参数与方法学指纹。
- **流水线 / Chain:**
  1. `example.stats-cleaning` — 数据清洗与插补 / Data Cleaning & Imputation
  2. `example.psych-psychometrics` — 心理测量工作台 / Psychometrics Workbench
  3. `example.psych-cognitive` — 认知实验范式 / Cognitive Paradigms

## 天文 / Astronomy — 测光与坐标换算

- **数据入口 / Input:** FITS / CSV（星表、流量、波长、赤经赤纬）
- **说明 / Notes:** FITS 或星表 CSV 进入，经过质量诊断后完成测光与坐标转换，结果附单位与参考基准（benchmarks）。
- **流水线 / Chain:**
  1. `example.stats-cleaning` — 数据清洗与插补 / Data Cleaning & Imputation
  2. `example.astro-photometry` — 天文测光 / Astronomical Photometry
  3. `example.astro-coordinates` — 坐标与观测规划 / Coordinates & Visibility

## 医学 / Medicine — 诊断试验与临床试验

- **数据入口 / Input:** CSV / EDF（暴露、结局、剂量、时间）
- **说明 / Notes:** 真实队列或试验表导入，统一输出灵敏度/特异度、效应量与置信区间，随 ResultRecord 导出适用假设与引用出处。
- **流水线 / Chain:**
  1. `example.stats-cleaning` — 数据清洗与插补 / Data Cleaning & Imputation
  2. `example.med-diagnostic` — 诊断试验评价 / Diagnostic Test Evaluation
  3. `example.med-trials` — 临床试验设计与分析 / Clinical Trial Design & Analysis
  4. `example.med-epi` — 流行病学扩展 / Epidemiological Analysis

## 生物 / Biology — 表达矩阵与实验统计

- **数据入口 / Input:** FASTA / GFF / CSV（基因、计数、处理组）
- **说明 / Notes:** 测序与表达伴奏文件进入，完成质量摘要、差异统计与功能注释，产物图与数据统一写入工作区。
- **流水线 / Chain:**
  1. `example.stats-cleaning` — 数据清洗与插补 / Data Cleaning & Imputation
  2. `example.bio-exp-stats` — 生物学实验统计 / Biological Experimental Statistics
  3. `example.bio-rnaseq` — RNA-seq 差异表达 / RNA-seq Differential Expression
  4. `example.bio-seq-function` — 序列功能分析 / Sequence Function Analysis

## 材料 / Materials — 衍射与疲劳分析

- **数据入口 / Input:** CIF / CSV（2θ、强度、应力、循环次数）
- **说明 / Notes:** 仪器 CSV 或 CIF 导入，完成峰位/晶粒与疲劳寿命分析，导出带单位的表格、600 dpi 图和可复现结果包。
- **流水线 / Chain:**
  1. `example.stats-cleaning` — 数据清洗与插补 / Data Cleaning & Imputation
  2. `example.mats-diffraction` — 衍射进阶分析 / Advanced Diffraction Analysis
  3. `example.mats-fatigue` — 本构与疲劳 / Constitutive & Fatigue
  4. `example.mats-microstructure` — 显微组织定量 / Microstructure Quantification

