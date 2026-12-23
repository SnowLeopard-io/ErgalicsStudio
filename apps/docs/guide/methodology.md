# 方法学卡片（自动生成） / Methodology Cards (generated)

> 由 `node scripts/gen-methodology.mjs` 从 `ALL_RESEARCH_SPECS` 自动生成，请勿手工编辑。
> Generated from `ALL_RESEARCH_SPECS`; edit the discipline `specs.ts` instead.
>
> 共 79 个声明式插件，其中 research 47 个；适用假设与变量定义随 ResultRecord 的 `methodology` 字段导出。

## 索引 / Index

| ID | 学科 | Tier | 单位声明 | 参考基准 |
| --- | --- | --- | --- | --- |
| `example.chem-spectroscopy` | chem | research | 0 | gaussian-peak-centre, beer-lambert-slope, peak-integration |
| `example.chem-electrochem` | chem | research | 0 | cv-peak-current, randles-sevcik-linearity, tafel-slope, nyquist-semicircle |
| `example.chem-thermo` | chem | research | 0 | gibbs-sign, equilibrium-constant, vant-hoff-slope, buffer-ph |
| `example.chem-reaction-network` | chem | research | 0 | consecutive-kinetic-analytic, parallel-selectivity, limiting-reagent |
| `example.chem-huckel` | chem | educational | 0 | ethylene-levels, butadiene-homo-lumo, benzene-delocalisation |
| `example.chem-analytical` | chem | research | 0 | calibration-slope, lod-blank-sd, spike-recovery, gaussian-error-propagation |
| `example.mats-microstructure` | materials | research | 0 | intercept-astn-grain-size, equivalent-circle-diameter, area-fraction |
| `example.mats-diffraction` | materials | research | 0 | bragg-lattice-cubic, williamson-hall-strain, scherrer-size |
| `example.mats-fatigue` | materials | research | 0 | basquin-sn-slope, endurance-limit, creep-stress-exponent |
| `example.mats-phase-diagram` | materials | quasi-research | 0 | lever-rule-mass-balance, ttt-nose-temperature |
| `example.mats-functional` | materials | research | 0 | capacity-integral, coulombic-efficiency, hysteresis-loop-area |
| `example.econ-timeseries` | econ | research | 0 | adf-unit-root, adf-stationary-rejection, cointegration-residual |
| `example.econ-finance` | econ | research | 0 | frontier-two-asset, capm-beta-ols, var-normal, bond-duration |
| `example.econ-micro` | econ | quasi-research | 0 | supply-demand-equilibrium, auction-nash-bid, rubinstein-limit |
| `example.econ-io` | econ | research | 0 | leontief-inverse, output-multiplier, solow-residual |
| `example.psych-psychometrics` | psych | research | 0 | cronbach-alpha-reference, omega-single-factor, item-total-corrected |
| `example.psych-cognitive` | psych | research | 0 | stroop-congruency-effect, rt-outlier-trimming, nback-dprime |
| `example.psych-phys` | psych | quasi-research | 0 | logistic-threshold-recovery, weber-fraction |
| `example.psych-neuro` | psych | quasi-research | 0 | bandpass-attenuation, baseline-correction, grand-average |
| `example.socio-survey` | socio | research | 0 | weight-normalisation, poststrat-balance, effective-sample-size |
| `example.socio-multilevel` | socio | quasi-research | 0 | random-intercept-slope, between-group-variance, logistic-irls |
| `example.socio-text-analysis` | socio | quasi-research | 0 | pairwise-agreement, term-frequency, cosine-similarity |
| `example.socio-experiment` | socio | quasi-research | 0 | balance-standardised-difference, difference-in-means |
| `example.socio-demography` | socio | research | 0 | period-life-table, life-expectancy, cohort-component-projection |
| `example.med-diagnostic` | med | research | 0 | roc-auc-trapezoid, youden-threshold, likelihood-ratios |
| `example.med-trials` | med | research | 0 | sample-size-normal, two-sample-effect, fdr-correction |
| `example.med-imaging-quant` | med | quasi-research | 0 | window-linear-map, roi-mean-sd, threshold-volume |
| `example.med-omics` | med | research | 0 | hypergeometric-enrichment, bh-fdr, log2-fold-change |
| `example.med-epi` | med | research | 0 | relative-risk, chi-square-2x2 |
| `example.med-pkpd` | med | research | 0 | one-compartment-bateman, trapezoidal-auc, emax-model |
| `example.bio-phylogeny` | bio | quasi-research | 0 | p-distance, jukes-cantor, neighbour-joining |
| `example.bio-seq-function` | bio | research | 0 | orf-detection, gc-content, wallace-tm |
| `example.bio-microscopy` | bio | quasi-research | 0 | equivalent-diameter, circularity-circle |
| `example.bio-systems` | bio | quasi-research | 0 | logistic-carrying-capacity, rk4-growth |
| `example.bio-exp-stats` | bio | research | 0 | cohens-d, hedges-g, bh-fdr |
| `example.bio-rnaseq` | bio | research | 0 | library-size-normalisation, poisson-difference-z, bh-fdr |
| `example.bio-flow` | bio | research | 0 | scatter-gating, event-percentage, median-fluorescence |
| `example.astro-photometry` | astro | research | 0 | aperture-background-subtraction, instrumental-magnitude, sinusoid-period |
| `example.astro-spectroscopy` | astro | quasi-research | 0 | cross-correlation-shift, equivalent-width |
| `example.astro-coordinates` | astro | research | 0 | altitude-formula, transit-hour-angle, rise-set |
| `example.astro-stellar` | astro | quasi-research | 0 | distance-modulus, exponential-scale-length |
| `example.astro-cosmology` | astro | quasi-research | 0 | hubble-law-slope, luminosity-distance-integral |
| `example.env-remotesensing` | env | research | 0 | ndvi-vegetation, evi-formula, ndwi-water |
| `example.env-emissions` | env | research | 0 | emission-total, annual-growth, cumulative-sum |
| `example.env-lca` | env | quasi-research | 0 | impact-characterisation, normalisation |
| `example.env-water-ts` | env | quasi-research | 0 | mann-kendall-s, sen-slope |
| `example.env-air-dispersion` | env | research | 0 | gaussian-plume-centreline, dry-depletion, street-canyon-box |
| `example.geo-imaging` | geo | quasi-research | 0 | band-ratio, minimum-distance-classification |
| `example.geo-inversion` | geo | quasi-research | 0 | half-width-depth, anomaly-peak |
| `example.geo-structural` | geo | research | 0 | strike-dip-conversion, stereonet-projection |
| `example.geo-hydro-ts` | geo | quasi-research | 0 | flow-duration, baseflow-filter |
| `example.geo-gnss` | geo | quasi-research | 0 | ols-velocity, residual-scatter |
| `example.geo-spatial-stats` | geo | research | 0 | semivariogram, spherical-model, ordinary-kriging, spatial-lag |
| `example.physics-statistical` | physics | research | 0 | ising-critical-temperature, metropolis-detailed-balance |
| `example.physics-qinfo` | physics | research | 0 | bloch-purity, pauli-rotation-unitarity, bell-concurrence |
| `example.physics-particle` | physics | quasi-research | 0 | decay-half-life, poisson-event-count |
| `example.physics-relativity` | physics | quasi-research | 0 | lorentz-factor, lensing-deflection |
| `example.physics-atomic` | physics | research | 0 | hydrogen-levels, fine-structure-scaling, rigid-rotor, harmonic-oscillator |
| `example.eng-materials` | engineering | quasi-research | 0 | ramberg-osgood-fit, youngs-modulus-slope |
| `example.eng-signal` | engineering | quasi-research | 0 | first-order-tau, step-response-gain |
| `example.eng-reliability` | engineering | quasi-research | 0 | weibull-shape, weibull-scale, median-rank |
| `example.eng-geotech` | engineering | research | 0 | infinite-slope-fs, terzaghi-consolidation, darcy-weisbach |
| `example.stats-cleaning` | stats | research | 0 | mad-outlier-flag, median-imputation, missingness-rate |
| `example.stats-regression` | stats | research | 0 | ols-coefficients, residual-standard-error, r-squared, coefficient-p-values |
| `example.stats-causal` | stats | quasi-research | 0 | propensity-logistic, ipw-att, overlap-diagnostic, att-bootstrap-interval |
| `example.stats-power` | stats | research | 0 | normal-approximation-power, sample-size-bisection, schoenfeld-events |
| `example.stats-survey` | stats | research | 0 | hajek-ratio, taylor-linearisation, design-effect |
| `example.stats-spatial` | stats | research | 0 | morans-i, permutation-null, row-standardised-weights |
| `example.math-optimisation` | math | research | 0 | quadratic-minimum, bisection-root |
| `example.math-quadrature` | math | research | 0 | simpson-polynomial, poisson-finite-difference |
| `example.math-combinatorics` | math | educational | 0 | binomial-symmetry, permutation-count, modular-table |
| `example.math-symbolic` | math | research | 0 | gcd-rational-reduction, polynomial-derivative, polynomial-integral, horner |
| `example.data-tabular` | data | research | 0 | zscore-standardisation, kmeans-convergence, silhouette-range |
| `example.data-graph-ml` | data | quasi-research | 0 | degree-distribution, common-neighbours |
| `example.data-experiments` | data | research | 0 | ema-smoothing, early-stopping, generalisation-gap |
| `example.data-causal-ml` | data | research | 0 | irls-propensity, ipw-cate, counterfactual-policy |
| `example.sim-sensitivity` | sim | quasi-research | 0 | morris-elementary-effects, parameter-ranking |
| `example.sim-calibration` | sim | quasi-research | 0 | calibration-slope, validation-rmse, train-test-split |
| `example.sim-optimisation` | sim | quasi-research | 0 | response-surface-fit, stationary-point |

## 条目 / Entries

### 光谱解析 / Spectroscopy Analysis (`example.chem-spectroscopy`)

- **NMR / IR / MS / UV-Vis 谱图的峰识别与积分，附 Beer–Lambert 标定。**
- **EN:** Peak picking and integration for NMR / IR / MS / UV-Vis spectra with Beer–Lambert calibration.
- **假设与近似 (zh):** 超过阈值的局部极大值经抛物线插值精修并以梯形法积分；UV-Vis 吸光度按 A = ε·c·l 最小二乘拟合。
- **Assumptions & approximations (en):** Local maxima above the threshold are refined by parabolic interpolation and integrated by the trapezoidal rule. UV-Vis absorbance is fit to A = ε·c·l by least squares.
- **Tier:** research · **Benchmarks:** gaussian-peak-centre, beer-lambert-slope, peak-integration
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `x` | 轴 (ppm / nm / m/z) | Axis (ppm / nm / m/z) | — | x |
| `intensity` | 强度 / 吸光度 | Intensity / absorbance | — | y |

参数 / Parameters: `threshold` (Peak threshold)

### 电化学分析 / Electrochemical Analysis (`example.chem-electrochem`)

- **循环伏安峰分析、Randles–Ševčík 扩散拟合、Tafel 斜率与 Nyquist 阻抗拟合。**
- **EN:** Cyclic voltammetry peak analysis, Randles–Ševčík diffusion fit, Tafel slope and Nyquist impedance fit.
- **假设与近似 (zh):** 峰电流遵循 iₚ = 2.69×10⁵·n^{3/2}·A·D^{1/2}·C·v^{1/2}；Tafel 分支拟合 η = a + b·log₁₀ i；Nyquist 半圆宽度给出电荷转移电阻。
- **Assumptions & approximations (en):** Peak current follows iₚ = 2.69×10⁵·n^{3/2}·A·D^{1/2}·C·v^{1/2}; the Tafel branch fits η = a + b·log₁₀ i. Nyquist semicircle width gives the charge-transfer resistance.
- **Tier:** research · **Benchmarks:** cv-peak-current, randles-sevcik-linearity, tafel-slope, nyquist-semicircle
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `potential` | 电位 E (V) | Potential E (V) | — | x |
| `current` | 电流 i (A) | Current i (A) | — | y |

参数 / Parameters: `electrons` (Electrons n) · `area` (Electrode area A (cm²)) · `scanRate` (Scan rate v (V/s))

### 化学热力学与平衡 / Chemical Thermodynamics (`example.chem-thermo`)

- **由浓度表计算吉布斯自由能、平衡常数、van’t Hoff 关系与缓冲 pH。**
- **EN:** Gibbs free energy, equilibrium constant, van’t Hoff and buffer pH from concentration tables.
- **假设与近似 (zh):** ΔG = ΔH − TΔS，ΔG° = −RT ln K；ln K 对 1/T 的 van’t Hoff 图斜率为 −ΔH°/R；缓冲 pH 采用 Henderson–Hasselbalch 方程。
- **Assumptions & approximations (en):** ΔG = ΔH − TΔS and ΔG° = −RT ln K. The van’t Hoff plot of ln K vs 1/T has slope −ΔH°/R. Buffer pH uses Henderson–Hasselbalch.
- **Tier:** research · **Benchmarks:** gibbs-sign, equilibrium-constant, vant-hoff-slope, buffer-ph
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `temperature` | 温度 T (K) | Temperature T (K) | — | x |
| `delta_h` | ΔH (kJ/mol) | ΔH (kJ/mol) | — | y |
| `delta_s` | ΔS (J/mol/K) | ΔS (J/mol/K) | — | value |

参数 / Parameters: `pka` (Buffer pKa)

### 反应网络与产率 / Reaction Network & Yield (`example.chem-reaction-network`)

- **拟合平行/连续一级反应动力学，计算转化率、选择性与限制试剂计量。**
- **EN:** Fit parallel/consecutive first-order kinetics, conversion, selectivity and limiting-reagent stoichiometry.
- **假设与近似 (zh):** 连续反应 A→B→C 采用解析解 B(t) = A₀·k₁/(k₂−k₁)·(e^{−k₁t}−e^{−k₂t})；速率常数由浓度曲线最小二乘拟合。
- **Assumptions & approximations (en):** Consecutive A→B→C uses the analytic solution B(t) = A₀·k₁/(k₂−k₁)·(e^{−k₁t}−e^{−k₂t}); rates are fitted by least squares on the concentration traces.
- **Tier:** research · **Benchmarks:** consecutive-kinetic-analytic, parallel-selectivity, limiting-reagent
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `time` | 时间 t | Time t | — | x |
| `a` | [A] | [A] | — | y |
| `b` | [B] | [B] | — | value |

参数 / Parameters: `k1` (k₁ (A→B) initial) · `k2` (k₂ (B→C) initial)

### Hückel 分子轨道 / Hückel Molecular Orbitals (`example.chem-huckel`)

- **共轭体系的 Hückel π 电子能级、HOMO/LUMO 能隙与离域能。**
- **EN:** Hückel π-electron energies, HOMO/LUMO gap and delocalisation energy for conjugated systems.
- **假设与近似 (zh):** Hückel 矩阵对角为 α、成键碳为 β；能级 ε = α + λβ 由对称矩阵本征分解得到；按每个轨道两个电子填充（丁二烯 4 个、苯 6 个）。
- **Assumptions & approximations (en):** The Hückel matrix has α on the diagonal and β for bonded carbons; eigenvalues ε = α + λβ come from a symmetric eigen-decomposition. Occupy levels with two electrons each (four for butadiene, six for benzene).
- **Tier:** educational · **Benchmarks:** ethylene-levels, butadiene-homo-lumo, benzene-delocalisation
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `atom` | 原子序号 | Atom index | — | x |

参数 / Parameters: `molecule` (Molecule)

### 分析化学 / Analytical Chemistry (`example.chem-analytical`)

- **标准曲线、检出限/定量限、加标回收率与误差传递。**
- **EN:** Calibration curve, limit of detection / quantitation, spike recovery and error propagation.
- **假设与近似 (zh):** 按最小二乘拟合 A = m·c + b，LOD = 3σᵦ/m、LOQ = 10σᵐ/m；回收率 = (加标 − 未加标)/加入量；独立误差按平方和开方传递。
- **Assumptions & approximations (en):** A = m·c + b is fit by OLS; LOD = 3σᵦ/m and LOQ = 10σᵦ/m where σ is the residual standard deviation. Recovery = (spiked − unspiked)/added. Independent errors combine by the root-sum-square propagation rule.
- **Tier:** research · **Benchmarks:** calibration-slope, lod-blank-sd, spike-recovery, gaussian-error-propagation
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `conc` | 浓度 c | Concentration c | — | x |
| `signal` | 信号 | Signal | — | y |

参数 / Parameters: `replicates` (Blank replicates)

### 显微组织定量 / Microstructure Quantification (`example.mats-microstructure`)

- **截线法与等效圆直径法测晶粒度，由图像测量计算孔隙率与相分数。**
- **EN:** Grain size by lineal-intercept and equivalent-circle methods, porosity and phase fraction from image measurements.
- **假设与近似 (zh):** 平均截距 L̄ 换算 ASTM 晶粒度 G = 3.322·log₁₀(1/L̄) − 2.95（L̄ 为 1× 下的 mm）；等效圆直径 2·√(面积/π)；相分数为目标相面积占比。
- **Assumptions & approximations (en):** The mean lineal intercept L̄ gives ASTM grain size G = 3.322·log₁₀(1/L̄) − 2.95 (L̄ in mm at 1×). Equivalent-circle diameter is 2·√(area/π). Phase fraction is area fraction of the labelled phase.
- **Tier:** research · **Benchmarks:** intercept-astn-grain-size, equivalent-circle-diameter, area-fraction
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `intercept` | 截线长度 (µm) | Intercept length (µm) | — | x |
| `area` | 晶粒面积 (µm²) | Grain area (µm²) | — | y |

参数 / Parameters: `porosityArea` (Porosity area (µm²))

### 衍射进阶分析 / Advanced Diffraction Analysis (`example.mats-diffraction`)

- **由 XRD 峰展宽精修晶格常数，并用 Williamson–Hall 分离晶粒尺寸与微应变。**
- **EN:** Lattice constant refinement, crystallite size and microstrain by Williamson–Hall from XRD peak broadening.
- **假设与近似 (zh):** Bragg 定律 2d·sinθ = λ 给出 d = λ/(2sinθ)，立方晶系 a = d·√(h²+k²+l²)；Williamson–Hall：β·cosθ = Kλ/L + 4ε·sinθ，斜率 4ε、截距 Kλ/L。
- **Assumptions & approximations (en):** Bragg’s law 2d·sinθ = λ gives d = λ/(2sinθ); for cubic systems a = d·√(h²+k²+l²). Williamson–Hall: β·cosθ = Kλ/L + 4ε·sinθ, with slope 4ε and intercept Kλ/L.
- **Tier:** research · **Benchmarks:** bragg-lattice-cubic, williamson-hall-strain, scherrer-size
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `two_theta` | 2θ (°) | 2θ (deg) | — | x |
| `fwhm` | 半峰宽 (rad) | FWHM (rad) | — | y |
| `h2_sum` | h²+k²+l² | h²+k²+l² | — | value |

参数 / Parameters: `wavelength` (Wavelength λ (Å))

### 本构与疲劳 / Constitutive & Fatigue (`example.mats-fatigue`)

- **由试验数据拟合 Basquin S–N 疲劳寿命曲线、持久极限与幂律蠕变参数。**
- **EN:** Basquin S–N fatigue-life fitting, endurance limit and power-law creep parameters from test data.
- **假设与近似 (zh):** Basquin：σₐ = σ′f·(2Nf)^b，以双对数回归拟合；幂律蠕变：ε̇ = A·σⁿ，由 log ε̇ 对 log σ 求应力指数 n。
- **Assumptions & approximations (en):** Basquin: σₐ = σ′f·(2Nf)^b, fit by log–log regression. Power-law creep: ε̇ = A·σⁿ, with n the stress exponent from log ε̇ vs log σ.
- **Tier:** research · **Benchmarks:** basquin-sn-slope, endurance-limit, creep-stress-exponent
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `stress` | 应力幅 σₐ (MPa) | Stress amplitude σₐ (MPa) | — | x |
| `cycles` | 失效循环 Nf | Cycles to failure Nf | — | y |

参数 / Parameters: `targetStress` (Design stress (MPa))

### 相图与热处理 / Phase Diagram & Heat Treatment (`example.mats-phase-diagram`)

- **二元等温相图的杠杆定律相分数与示意性的时间–温度–转变路径。**
- **EN:** Lever-rule phase fractions on a binary isotherm and a schematic time–temperature–transformation path.
- **假设与近似 (zh):** 温度 T 下连线端点 Cα、Cβ 夹住整体成分 C₀；fα = (Cβ−C₀)/(Cβ−Cα)，fβ = 1−fα；TTT 起始线以 t = τ·exp(Q/R·(1/T−1/T₀)) 建模，鼻尖位于 0.5·Tm。
- **Assumptions & approximations (en):** At temperature T the tie-line endpoints Cα and Cβ bracket bulk C₀; fα = (Cβ−C₀)/(Cβ−Cα) and fβ = 1−fα. The TTT start curve is modelled as t = τ·exp(Q/R·(1/T−1/T₀)) with a nose at 0.5·Tm.
- **Tier:** quasi-research · **Benchmarks:** lever-rule-mass-balance, ttt-nose-temperature
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `composition` | 整体成分 C₀ (wt%) | Bulk composition C₀ (wt%) | — | x |
| `c_alpha` | T 下 Cα (wt%) | Cα at T (wt%) | — | y |
| `c_beta` | T 下 Cβ (wt%) | Cβ at T (wt%) | — | value |

参数 / Parameters: `temperature` (Temperature (K))

### 电化学与功能材料 / Functional Materials (`example.mats-functional`)

- **电池充放电容量与库仑效率、介电频谱与磁滞回线指标。**
- **EN:** Battery charge–discharge capacity and coulombic efficiency, dielectric spectra and magnetic hysteresis metrics.
- **假设与近似 (zh):** 比容量 Q = ∫I·dt/m，库仑效率 = 放电容量/充电容量；磁滞回线面积为 ∮B·dH，矫顽力 Hc 为 B = 0 时的磁场。
- **Assumptions & approximations (en):** Specific capacity Q = ∫I·dt/m; coulombic efficiency = Qdischarge/Qcharge. Hysteresis loop area is ∮B·dH and coercivity Hc is the field at B = 0.
- **Tier:** research · **Benchmarks:** capacity-integral, coulombic-efficiency, hysteresis-loop-area
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `time` | 时间 t (s) | Time t (s) | — | x |
| `current` | 电流 I (A) | Current I (A) | — | y |

参数 / Parameters: `mass` (Active mass (g))

### 时间序列计量 / Econometric Time Series (`example.econ-timeseries`)

- **ADF 单位根检验、Engle–Granger 协整与波动率持续性分析。**
- **EN:** Augmented Dickey–Fuller unit-root test, Engle–Granger cointegration and volatility persistence.
- **假设与近似 (zh):** ADF 将 Δy 对 yₜ₋₁、常数项与滞后差分回归，t 统计量与 MacKinnon 临界值比较；协整对 y 对 x 的 OLS 残差再做 ADF。
- **Assumptions & approximations (en):** ADF regresses Δy on yₜ₋₁, a constant and lagged differences; the t-statistic is checked against MacKinnon critical values. Cointegration applies ADF to the OLS residual of y on x.
- **Tier:** research · **Benchmarks:** adf-unit-root, adf-stationary-rejection, cointegration-residual
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `y` | 因变量 | y | — | y |
| `x` | 协整变量 | x | — | value |

参数 / Parameters: `lags` (ADF lags) · `hacLag` (HAC bandwidth) · `confidence` (Confidence level) · `covariance` (Standard errors) · `cointegration` (Cointegration test)

### 金融分析 / Financial Analysis (`example.econ-finance`)

- **双资产有效前沿、CAPM Beta、参数法 VaR、最大回撤与债券久期/凸性。**
- **EN:** Two-asset efficient frontier, CAPM beta, parametric VaR, maximum drawdown and bond duration/convexity.
- **假设与近似 (zh):** 有效前沿由两资产凸组合描出；参数法 VaR 采用 μ−zₐσ；久期为按贴现现金流加权的 Macaulay 平均期限。
- **Assumptions & approximations (en):** The frontier is traced by convex combinations of two assets. Parametric VaR at α uses μ−zₐσ over one period; duration is the Macaulay mean maturity weighted by discounted cash flows.
- **Tier:** research · **Benchmarks:** frontier-two-asset, capm-beta-ols, var-normal, bond-duration
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `asset_a` | 资产 A 收益 | Asset A return | — | y |
| `asset_b` | 资产 B 收益 | Asset B return | — | value |
| `market` | 市场收益 | Market return | — | value |

参数 / Parameters: `riskAversion` (Risk aversion λ) · `alpha` (VaR level α)

### 微观经济与博弈 / Microeconomics & Games (`example.econ-micro`)

- **供需比较静态、一价拍卖报价与轮流出价讨价还价。**
- **EN:** Supply–demand comparative statics, first-price auction bidding and alternating-offers bargaining.
- **假设与近似 (zh):** 线性需求 q=a−bp 与供给 q=c+dp 解出均衡 p*,q*；n 个风险中性竞拍者 U[0,v] 的一价对称均衡报价为 (n−1)/n·v；轮流出价在耐心极限下收敛到 Rubinstein 分配 1/(1+δ₂)。
- **Assumptions & approximations (en):** Linear demand q=a−bp and supply q=c+dp solve for p*, q*. First-price symmetric equilibrium bid for n risk-neutral bidders with U[0,v] is (n−1)/n·v. Alternating offers converge to the Rubinstein split 1/(1+δ₂) for patient parties.
- **Tier:** quasi-research · **Benchmarks:** supply-demand-equilibrium, auction-nash-bid, rubinstein-limit
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `price` | 价格 | Price | — | x |
| `demand` | 需求量 | Quantity demanded | — | y |
| `supply` | 供给量 | Quantity supplied | — | value |

参数 / Parameters: `bidders` (Auction bidders n) · `deltaA` (Bidder A patience δ)

### 投入产出与增长核算 / Input–Output & Growth (`example.econ-io`)

- **Leontief 逆矩阵、产出乘数与 Solow 残差增长分解。**
- **EN:** Leontief inverse, output multipliers and Solow residual growth decomposition.
- **假设与近似 (zh):** 技术系数 aᵢⱼ=zᵢⱼ/xⱼ 时，Leontief 逆为 (I−A)⁻¹，总产出为 (I−A)⁻¹f；Solow 残差为 ΔY/Y−αΔK/K−(1−α)ΔL/L。
- **Assumptions & approximations (en):** For technical coefficients aᵢⱼ = zᵢⱼ/xⱼ, the Leontief inverse is (I−A)⁻¹ and total output is (I−A)⁻¹f. The Solow residual is ΔY/Y − α ΔK/K − (1−α) ΔL/L.
- **Tier:** research · **Benchmarks:** leontief-inverse, output-multiplier, solow-residual
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `year` | 年份 | Year | — | x |
| `output` | 产出 Y | Output Y | — | y |
| `capital` | 资本 K | Capital K | — | value |
| `labor` | 劳动 L | Labor L | — | value |

参数 / Parameters: `capitalShare` (Capital share α)

### 心理测量工作台 / Psychometrics Workbench (`example.psych-psychometrics`)

- **Cronbach α、McDonald ω、项总相关、删除该项后的 α 与探索性因子载荷。**
- **EN:** Cronbach α, McDonald ω, item–total correlations, alpha-if-deleted and exploratory factor loadings.
- **假设与近似 (zh):** Cronbach α = k/(k−1)·(1−Σσ²ᵢ/σ²T)；McDonald ω 由单因子特征解得到；KMO 与校正项总相关用于诊断适合做因子分析的程度。
- **Assumptions & approximations (en):** Cronbach α = k/(k−1)·(1−Σσ²ᵢ/σ²T). McDonald ω is computed from a single-factor eigenvalue solution. KMO and item–total corrected correlations diagnose factorability.
- **Tier:** research · **Benchmarks:** cronbach-alpha-reference, omega-single-factor, item-total-corrected
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `q1` | 条目 1 | Item 1 | — | value |
| `q2` | 条目 2 | Item 2 | — | value |
| `q3` | 条目 3 | Item 3 | — | value |

参数 / Parameters: `factorMethod` (Factor extraction) · `maxFactors` (Retained factors) · `alphaThreshold` (Acceptable α)

### 认知实验范式 / Cognitive Paradigms (`example.psych-cognitive`)

- **Stroop / Flanker / N-back 试次计分，含正确率、剔除离群后的反应时与试次级导出。**
- **EN:** Stroop / Flanker / N-back trial scoring with accuracy, outlier-trimmed reaction time and trial-level export.
- **假设与近似 (zh):** 反应时低于 150 ms 或偏离个体均值 3 SD 的试次被剔除；一致性效应 = RT(不一致) − RT(一致)；N-back 的 d′ 采用信号检测论的击中率与虚报率。
- **Assumptions & approximations (en):** Trials with RT below 150 ms or above 3 SD from the participant mean are excluded. Congruency effect = RT(incongruent) − RT(congruent). N-back d′ uses signal-detection hit and false-alarm rates.
- **Tier:** research · **Benchmarks:** stroop-congruency-effect, rt-outlier-trimming, nback-dprime
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `rt` | 反应时 (ms) | Reaction time (ms) | — | y |
| `correct` | 正确 (0/1) | Correct (0/1) | — | value |
| `congruent` | 一致 (0/1) | Congruent (0/1) | — | value |

参数 / Parameters: `trimSd` (RT trim (SD))

### 心理物理阈值 / Psychophysics Threshold (`example.psych-phys`)

- **恒定刺激法测绝对阈限与差别阈限，并拟合 logistic 心理测量函数。**
- **EN:** Absolute and difference thresholds by the method of constant stimuli, with a logistic psychometric-function fit.
- **假设与近似 (zh):** 各强度下的检出比例拟合 logistic p = 1/(1+exp(−k(x−x₀)))；p = 0.5 对应阈限 x₀，p = 0.75 用于差别阈限。
- **Assumptions & approximations (en):** Proportion “detected” at each intensity is fit by a logistic p = 1/(1+exp(−k(x−x₀))); threshold is x₀ at p = 0.5 and the just-noticeable difference uses p = 0.75.
- **Tier:** quasi-research · **Benchmarks:** logistic-threshold-recovery, weber-fraction
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `intensity` | 刺激强度 | Stimulus intensity | — | x |
| `detected` | 检出 (0/1) | Detected (0/1) | — | y |

参数 / Parameters: `standard` (Standard intensity)

### 生理与神经信号 / EEG / ERP Basics (`example.psych-neuro`)

- **带通滤波、事件分段与基线校正后的叠加平均 ERP。**
- **EN:** Band-pass filtering, epoching around events and grand-average ERP with baseline correction.
- **假设与近似 (zh):** 零相位前后向滑动平均滤波抑制漂移与高频噪声；试次按事件标记对齐，在事件前窗做基线校正后等权叠加平均。
- **Assumptions & approximations (en):** A zero-phase forward–backward moving-average filter suppresses drift and high-frequency noise. Epochs are aligned to event markers, baseline-corrected over the pre-event window, then equally averaged.
- **Tier:** quasi-research · **Benchmarks:** bandpass-attenuation, baseline-correction, grand-average
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `t` | 时间 (s) | Time (s) | — | x |
| `eeg` | EEG (µV) | EEG (µV) | — | y |

参数 / Parameters: `window` (Smoothing window)

### 调查与抽样 / Survey & Sampling (`example.socio-survey`)

- **设计权重、事后分层校准与加权估计及有效样本量。**
- **EN:** Design weights, post-stratification calibration and weighted estimates with effective sample size.
- **假设与近似 (zh):** 设计权重为入样概率的倒数；事后分层重标权重使加权层总和匹配已知人口份额；有效样本量 n_eff = (Σw)²/Σw²。
- **Assumptions & approximations (en):** A design weight is the inverse inclusion probability. Post-stratification rescales weights so weighted stratum totals match known population shares. Effective n = (Σw)²/Σw².
- **Tier:** research · **Benchmarks:** weight-normalisation, poststrat-balance, effective-sample-size
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `weight` | 设计权重 | Design weight | — | value |
| `value` | 调查值 | Survey value | — | y |
| `stratum` | 层编号 | Stratum id | — | group |

参数 / Parameters: `popShare1` (Population share stratum 1)

### 多层与回归模型 / Multilevel & Categorical Models (`example.socio-multilevel`)

- **由组均值估计随机截距，并以迭代加权最小二乘拟合 logistic 回归。**
- **EN:** Random-intercept estimation via group means, plus logistic regression by iteratively reweighted least squares.
- **假设与近似 (zh):** 平衡组设计中随机截距斜率等于组中心化预测变量的 OLS 斜率；方差分量由组间残差均值估计；Logistic 回归采用 logistic 联结的 IRLS。
- **Assumptions & approximations (en):** For balanced groups the random-intercept slope equals the OLS slope on group-centered predictors; the variance component is estimated from between-group residual means. Logistic regression uses IRLS with the logistic link.
- **Tier:** quasi-research · **Benchmarks:** random-intercept-slope, between-group-variance, logistic-irls
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `group` | 组 id | Group id | — | group |
| `x` | 预测变量 x | Predictor x | — | x |
| `y` | 结局 y | Outcome y | — | y |

### 内容与文本分析 / Content & Text Analysis (`example.socio-text-analysis`)

- **编码者一致性、词频分布与文本相似度。**
- **EN:** Inter-coder agreement, term-frequency distribution and document similarity.
- **假设与近似 (zh):** 名义编码的两两一致性为相同标签比例；词频按文档计数，余弦相似度比较词频向量。
- **Assumptions & approximations (en):** Pairwise agreement on nominal coding is the proportion of matching labels; term frequency is counted per document and cosine similarity compares frequency vectors.
- **Tier:** quasi-research · **Benchmarks:** pairwise-agreement, term-frequency, cosine-similarity
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `coder1` | 编码者 1 | Coder 1 code | — | value |
| `coder2` | 编码者 2 | Coder 2 code | — | value |

### 社会实验 / Social Experiment (`example.socio-experiment`)

- **随机化平衡性检验与均值差处理效应估计。**
- **EN:** Randomisation balance check and difference-in-means treatment-effect estimate.
- **假设与近似 (zh):** 平衡性以标准化差异比较各组协变量均值；处理效应为结局均值差，附合并标准误。
- **Assumptions & approximations (en):** Balance compares covariate means across arms by a standardised difference. The treatment effect is the difference in outcome means with a pooled standard error.
- **Tier:** quasi-research · **Benchmarks:** balance-standardised-difference, difference-in-means
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `arm` | 分组 (0/1) | Assignment (0/1) | — | group |
| `covariate` | 协变量 | Covariate | — | x |
| `outcome` | 结局 | Outcome | — | y |

### 人口与生命表分析 / Demographic Analysis (`example.socio-demography`)

- **时期生命表、预期寿命以及含生育率与净迁移的队列人口预测。**
- **EN:** Period life table, life expectancy and cohort projection with fertility and net migration.
- **假设与近似 (zh):** qₓ = 死亡数ₓ / 人口ₓ；l₀ = 100000，lₓ₊₁ = lₓ(1−qₓ)；预期寿命 eₓ = Tₓ/lₓ，Tₓ = Σₐ≥ₓ Lₐ。预测按年龄别生存率推进，并以 15–49 岁女性队列计算出生数及净迁移。
- **Assumptions & approximations (en):** qₓ = deathsₓ / populationₓ; l₀ = 100000 and lₓ₊₁ = lₓ(1−qₓ). Life expectancy eₓ = Tₓ/lₓ with Tₓ = Σₐ≥ₓ Lₐ. Projection applies age-specific survival, births from the 15–49 female cohort and a net migration rate.
- **Tier:** research · **Benchmarks:** period-life-table, life-expectancy, cohort-component-projection
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `age` | 年龄 | Age | — | x |
| `population` | 人口数 | Population | — | value |
| `deaths` | 死亡数 | Deaths | — | value |

参数 / Parameters: `fertility` (TFR proxy) · `migration` (Net migration / 1000) · `horizon` (Projection years)

### 诊断试验评价 / Diagnostic Test Evaluation (`example.med-diagnostic`)

- **由病例对照分数表计算敏感度、特异度、似然比、ROC/AUC、Youden 指数、校准与决策曲线。**
- **EN:** Sensitivity, specificity, likelihood ratios, ROC/AUC, Youden index, calibration and decision curves from case-control scores.
- **假设与近似 (zh):** 每个阈值下 TP/FP/TN/FN 给出 Se = TP/(TP+FN)、Sp = TN/(TN+FP)、LR+ = Se/(1−Sp)、LR− = (1−Se)/Sp；AUC 为 ROC 下梯形面积，Youden J = Se+Sp−1。
- **Assumptions & approximations (en):** For each threshold, TP/FP/TN/FN define Se = TP/(TP+FN), Sp = TN/(TN+FP), LR+ = Se/(1−Sp), LR− = (1−Se)/Sp. AUC is the trapezoid area under the ROC; Youden J = Se+Sp−1.
- **Tier:** research · **Benchmarks:** roc-auc-trapezoid, youden-threshold, likelihood-ratios
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `score` | 检测分数 | Test score | — | x |
| `label` | 患病 (0/1) | Disease (0/1) | — | y |

参数 / Parameters: `confidence` (Confidence level) · `thresholdRule` (Threshold rule) · `calibrationBins` (Calibration bins)

### 临床试验设计与分析 / Clinical Trial Design & Analysis (`example.med-trials`)

- **两样本功效与样本量、 Treatment 效应估计与置信区间，以及多终点多重比较校正。**
- **EN:** Two-sample power and sample size, treatment-effect estimate with CI, and multiplicity correction across endpoints.
- **假设与近似 (zh):** 每组样本量 n = 2(z_{1−α/2}+z_{1−β})²σ²/δ²；效应由均值差与合并标准误估计；p 值以 Bonferroni 与 BH 校正。
- **Assumptions & approximations (en):** Sample size per arm n = 2(z_{1−α/2}+z_{1−β})²σ²/δ². Effect estimated by difference in means with pooled SE; p-values corrected by Holm/Bonferroni and BH.
- **Tier:** research · **Benchmarks:** sample-size-normal, two-sample-effect, fdr-correction
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `outcome` | 结局指标 | Outcome | — | y |
| `arm` | 分组 (0=对照,1=治疗) | Arm (0=control,1=treatment) | — | group |

参数 / Parameters: `alpha` (Significance α) · `power` (Target power) · `delta` (Detectable effect δ)

### 医学影像定量 / Quantitative Image Analysis (`example.med-imaging-quant`)

- **窗宽窗位映射、ROI 统计与阈值分割及体积估计。**
- **EN:** Window/level mapping, ROI statistics and threshold-based segmentation with volume estimation.
- **假设与近似 (zh):** 窗宽窗位以 L 为中心、W 为宽度线性截断映射原始强度到 [0,1]；分割标记超过阈值的体素，体积 = 体素数 × 体素体积。
- **Assumptions & approximations (en):** Window/level maps raw intensity I into display range [0,1] by linear clipping around level L with width W. Segmentation labels voxels above the threshold; volume = voxel count × voxel volume.
- **Tier:** quasi-research · **Benchmarks:** window-linear-map, roi-mean-sd, threshold-volume
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `intensity` | 像素强度 (HU) | Pixel intensity (HU) | — | y |

参数 / Parameters: `level` (Window level) · `width` (Window width) · `threshold` (Segmentation threshold) · `voxel` (Voxel volume (mm³))

### 组学富集分析 / Omics Enrichment (`example.med-omics`)

- **超几何过表达分析与倍数变化排序，附 Benjamini–Hochberg FDR 校正。**
- **EN:** Hypergeometric over-representation and fold-change ranking with Benjamini–Hochberg FDR.
- **假设与近似 (zh):** 通路富集采用单侧超几何尾概率 P(X≥k)，总体 N、通路 K、命中列表 n、交集 k；倍数变化为 log₂(处理/对照)。
- **Assumptions & approximations (en):** Pathway enrichment uses the one-sided hypergeometric tail P(X≥k) with population N, pathway K, hit list n and overlap k. Fold changes are log₂(treatment/control).
- **Tier:** research · **Benchmarks:** hypergeometric-enrichment, bh-fdr, log2-fold-change
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `gene` | 基因 | Gene | — | label |
| `pathway` | 通路编号 | Pathway id | — | group |
| `log2fc` | log₂ 倍数变化 | log₂ fold change | — | y |

参数 / Parameters: `fcCut` (log₂FC cutoff) · `fdrAlpha` (FDR level)

### 流行病学扩展 / Epidemiological Analysis (`example.med-epi`)

- **由暴发调查列联表计算罹患率比、风险差与卡方关联。**
- **EN:** Attack-rate ratios, risk difference and chi-square association from outbreak contingency data.
- **假设与近似 (zh):** 暴露 × 结局 2×2 表给出 RR = a/(a+b) ÷ c/(c+d)、风险差与 χ² 独立性检验。
- **Assumptions & approximations (en):** A 2×2 table of exposure vs outcome yields RR = a/(a+b) ÷ c/(c+d), risk difference and a χ² test of independence.
- **Tier:** research · **Benchmarks:** relative-risk, chi-square-2x2
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `exposed` | 暴露 (0/1) | Exposed (0/1) | — | group |
| `outcome` | 结局 (0/1) | Outcome (0/1) | — | y |

### 药动药效与治疗药物监测 / PK / PD & TDM (`example.med-pkpd`)

- **一室一阶吸收药动模型、Emax 效应与谷浓度监测。**
- **EN:** One-compartment PK with first-order absorption, Emax response and trough-level monitoring.
- **假设与近似 (zh):** C(t) = F·D·ka / [Vd(ka−ke)]·(e^(−ke t) − e^(−ka t))；AUC 用梯形法，E = Emax·C/(EC50+C)；谷浓度为下一次给药前的最后预测浓度。
- **Assumptions & approximations (en):** C(t) = F·D·ka / [Vd(ka−ke)]·(e^(−ke t) − e^(−ka t)); AUC is trapezoidal, and E = Emax·C/(EC50+C). Trough concentration is the last predicted level before the next dose.
- **Tier:** research · **Benchmarks:** one-compartment-bateman, trapezoidal-auc, emax-model
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `time` | 时间 (h) | Time (h) | — | x |
| `concentration` | 浓度 (mg/L) | Concentration (mg/L) | — | y |
| `dose` | 剂量 (mg) | Dose (mg) | — | value |

参数 / Parameters: `dose` (Dose (mg)) · `ka` (Absorption ka (1/h)) · `ke` (Elimination ke (1/h)) · `vd` (Volume Vd (L)) · `ec50` (EC50 (mg/L)) · `emax` (Emax)

### 系统发生分析 / Phylogenetic Analysis (`example.bio-phylogeny`)

- **距离矩阵邻接法、成对 p-距离与树拓扑摘要。**
- **EN:** Distance-matrix neighbour joining, pairwise p-distance and tree topology summary.
- **假设与近似 (zh):** p-距离为比对位点差异比例，Jukes–Cantor 校正 d = −¾·ln(1−4p/3)；邻接法按 Q 准则最小化选择合并类群。
- **Assumptions & approximations (en):** p-distance is the fraction of differing aligned sites, corrected by Jukes–Cantor d = −¾·ln(1−4p/3). Neighbour joining joins the pair minimising the Q criterion.
- **Tier:** quasi-research · **Benchmarks:** p-distance, jukes-cantor, neighbour-joining
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `a` | 位点 1（类群 a） | Site 1 (taxon a) | — | value |
| `b` | 位点 2（类群 b） | Site 2 (taxon b) | — | value |
| `c` | 位点 3（类群 c） | Site 3 (taxon c) | — | value |
| `d` | 位点 4（类群 d） | Site 4 (taxon d) | — | value |

### 序列功能分析 / Sequence Function Analysis (`example.bio-seq-function`)

- **开放阅读框检测、GC 含量、密码子偏好与引物熔解温度。**
- **EN:** Open reading frame detection, GC content, codon usage and melting temperature for primers.
- **假设与近似 (zh):** ORF 从 ATG 到同阅读框的第一个终止密码子；短寡核苷酸 Tm 采用 Wallace 规则 2·(A+T)+4·(G+C) °C。
- **Assumptions & approximations (en):** An ORF runs from ATG to the first in-frame stop codon. Tm for short oligos uses the Wallace rule 2·(A+T)+4·(G+C) °C.
- **Tier:** research · **Benchmarks:** orf-detection, gc-content, wallace-tm
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `base` | 碱基 (A/C/G/T) | Nucleotide (A/C/G/T) | — | value |

参数 / Parameters: `minOrf` (Minimum ORF length)

### 显微图像定量 / Microscopy Quantification (`example.bio-microscopy`)

- **由图像测量计算目标面积、等效直径、圆形度与尺寸分布。**
- **EN:** Object area, equivalent diameter, circularity and size distribution from image measurements.
- **假设与近似 (zh):** 等效直径 2·√(面积/π)；圆形度 4π·面积/周长²（圆为 1）；目标按尺寸分箱生成直方图。
- **Assumptions & approximations (en):** Equivalent diameter is 2·√(area/π); circularity is 4π·area/perimeter² (1 for a circle). Objects are binned for a histogram.
- **Tier:** quasi-research · **Benchmarks:** equivalent-diameter, circularity-circle
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `area` | 目标面积 (px²) | Object area (px²) | — | y |
| `perimeter` | 目标周长 (px) | Object perimeter (px) | — | x |

参数 / Parameters: `bins` (Histogram bins)

### 系统生物学 / Systems Biology (`example.bio-systems`)

- **拟合 Logistic 生长参数并模拟种群动力学与敏感性区间。**
- **EN:** Fit logistic growth parameters and simulate population dynamics with sensitivity bands.
- **假设与近似 (zh):** dN/dt = r·N·(1−N/K) 用 RK4 求解；r、K 由网格搜索对观测计数拟合。
- **Assumptions & approximations (en):** dN/dt = r·N·(1−N/K) solved by RK4; r and K are fitted by grid search against observed counts.
- **Tier:** quasi-research · **Benchmarks:** logistic-carrying-capacity, rk4-growth
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `time` | 时间 | Time | — | x |
| `count` | 种群数量 | Population count | — | y |

参数 / Parameters: `r0` (Growth rate grid minimum) · `k0` (Capacity grid minimum)

### 生物学实验统计 / Biological Experimental Statistics (`example.bio-exp-stats`)

- **重复水平的效应量与置信区间，以及跨实验的 Benjamini–Hochberg 校正。**
- **EN:** Replicate-level effect size with confidence interval and Benjamini–Hochberg correction across experiments.
- **假设与近似 (zh):** Cohen’s d 采用合并重复标准差；Hedges’ g 施以小样本校正因子；BH 控制一组检验的假发现率。
- **Assumptions & approximations (en):** Cohen’s d uses the pooled replicate SD; Hedges’ g applies the small-sample correction factor. BH controls the false-discovery rate over a family of tests.
- **Tier:** research · **Benchmarks:** cohens-d, hedges-g, bh-fdr
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `control` | 对照重复 | Control replicate | — | y |
| `treatment` | 处理重复 | Treatment replicate | — | value |

### RNA-seq 差异表达 / RNA-seq Differential Expression (`example.bio-rnaseq`)

- **文库大小归一化计数比较，含火山图与 Benjamini–Hochberg FDR。**
- **EN:** Library-size-normalised count comparison with volcano plot and Benjamini–Hochberg FDR.
- **假设与近似 (zh):** 计数按文库大小归一化；z = (T − C·R)/√(T + C·R²)，R = 文库T/文库C，为泊松差值近似；Benjamini–Hochberg 按排序对 p 值校正。
- **Assumptions & approximations (en):** Counts are scaled to a common library size; z = (T − C·R)/√(T + C·R²) with R = libraryT/libraryC is the Poisson difference approximation. Benjamini–Hochberg adjusts p-values along the sorted ranking.
- **Tier:** research · **Benchmarks:** library-size-normalisation, poisson-difference-z, bh-fdr
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `gene` | 基因编号 | Gene id | — | label |
| `control` | 对照计数 | Control counts | — | value |
| `treatment` | 处理计数 | Treatment counts | — | value |

参数 / Parameters: `fcCut` (log₂FC cutoff) · `fdrAlpha` (FDR level) · `minCount` (Minimum count) · `normalization` (Normalisation)

### 流式细胞术门控 / Flow Cytometry Gating (`example.bio-flow`)

- **前向/侧向散射门控与标志物阳性率、事件计数及中位荧光强度。**
- **EN:** Forward/side-scatter gating with marker positivity, event counts and median fluorescence.
- **假设与近似 (zh):** 保留 FSC > 阈值FSC、SSC < 阈值SSC 且 marker > 阈值marker 的事件；阳性率为门内超过标志物阈值的比例，MFI 为门内事件中位荧光强度。
- **Assumptions & approximations (en):** Events passing FSC > gateFSC, SSC < gateSSC and marker > gateMarker are retained. Positivity is the gated fraction above the marker threshold; MFI is the median fluorescence of gated events.
- **Tier:** research · **Benchmarks:** scatter-gating, event-percentage, median-fluorescence
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `fsc` | 前向散射 FSC | Forward scatter | — | x |
| `ssc` | 侧向散射 SSC | Side scatter | — | y |
| `marker` | 标志物荧光 | Marker fluorescence | — | value |

参数 / Parameters: `gateFsc` (FSC gate) · `gateSsc` (SSC gate) · `gateMarker` (Marker gate)

### 天文测光 / Astronomical Photometry (`example.astro-photometry`)

- **孔径测光含背景扣除、仪器星等与变源周期搜索。**
- **EN:** Aperture photometry with background subtraction, instrumental magnitude and variability period search.
- **假设与近似 (zh):** 净流量 = 孔径和 − 环背景×孔径面积；仪器星等 m = −2.5·log₁₀(流量)；在频率网格上拟合正弦以搜索周期性。
- **Assumptions & approximations (en):** Net flux = aperture sum − annulus background × aperture area. Instrumental magnitude m = −2.5·log₁₀(flux). A sinusoid is fit over a frequency grid for variability.
- **Tier:** research · **Benchmarks:** aperture-background-subtraction, instrumental-magnitude, sinusoid-period
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `time` | 时间 (d) | Time (d) | — | x |
| `flux` | 流量 | Flux | — | y |
| `background` | 环背景 | Annulus background | — | value |

参数 / Parameters: `aperture` (Aperture radius (px))

### 天文光谱 / Astronomical Spectroscopy (`example.astro-spectroscopy`)

- **由互相关位移测视向速度、谱线等值宽度与连续谱归一化。**
- **EN:** Radial velocity from cross-correlation shift, line equivalent widths and continuum normalisation.
- **假设与近似 (zh):** 视向速度 v = c·Δλ/λ₀，由互相关峰位移给出；等值宽度为谱线窗口内 ∫(1 − Fλ/Fcont)dλ。
- **Assumptions & approximations (en):** Radial velocity v = c·Δλ/λ₀ from the cross-correlation peak shift. Equivalent width is ∫(1 − Fλ/Fcont)dλ over the line window.
- **Tier:** quasi-research · **Benchmarks:** cross-correlation-shift, equivalent-width
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `wavelength` | 波长 (Å) | Wavelength (Å) | — | x |
| `flux` | 归一化流量 | Normalised flux | — | y |

参数 / Parameters: `restLambda` (Rest wavelength (Å))

### 坐标与观测规划 / Coordinates & Visibility (`example.astro-coordinates`)

- **赤道坐标到地平坐标转换，以及观测者的高度角与升落时间。**
- **EN:** Equatorial-to-horizontal coordinate conversion and altitude / rise-set times for an observer.
- **假设与近似 (zh):** sin(alt) = sin δ·sin φ + cos δ·cos φ·cos H，时角 H = LST − α；过中天时 H = 0，alt = 0 对应升落。
- **Assumptions & approximations (en):** sin(alt) = sin δ·sin φ + cos δ·cos φ·cos H with hour angle H = LST − α. An object transits at H = 0 and rises/sets where alt = 0.
- **Tier:** research · **Benchmarks:** altitude-formula, transit-hour-angle, rise-set
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `hour_angle` | 时角 H (°) | Hour angle H (deg) | — | x |
| `declination` | 赤纬 δ (°) | Declination δ (deg) | — | y |

参数 / Parameters: `latitude` (Observer latitude φ (deg))

### 恒星与星系 / Stellar & Galaxy Analysis (`example.astro-stellar`)

- **颜色–星等等时线叠加与表面亮度剖面拟合。**
- **EN:** Color–magnitude isochrone overlay and surface-brightness profile fitting.
- **假设与近似 (zh):** 绝对星等 M = m − 5·log₁₀(d/10pc)；表面亮度随半径近似指数衰减，标长由半对数回归拟合。
- **Assumptions & approximations (en):** Absolute magnitude M = m − 5·log₁₀(d/10pc). Surface brightness falls roughly exponentially with radius; the scale length is fit by log-linear regression.
- **Tier:** quasi-research · **Benchmarks:** distance-modulus, exponential-scale-length
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `apparent_mag` | 视星等 m | Apparent magnitude m | — | y |
| `distance` | 距离 (pc) | Distance (pc) | — | x |

### 宇宙学 / Cosmology (`example.astro-cosmology`)

- **哈勃图拟合、光度距离与距离模数，附 ΛCDM 膨胀模型。**
- **EN:** Hubble diagram fit, luminosity distance and distance modulus with a ΛCDM expansion model.
- **假设与近似 (zh):** 光度距离 dL = (1+z)·(c/H₀)·∫₀ᶻ dz′/E(z′)，E(z) = √(Ωm(1+z)³+ΩΛ)；低红移哈勃定律 dL ≈ c·z/H₀。
- **Assumptions & approximations (en):** Luminosity distance dL = (1+z)·(c/H₀)·∫₀ᶻ dz′/E(z′), E(z) = √(Ωm(1+z)³+ΩΛ). Hubble law at low z is dL ≈ c·z/H₀.
- **Tier:** quasi-research · **Benchmarks:** hubble-law-slope, luminosity-distance-integral
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `redshift` | 红移 z | Redshift z | — | x |
| `modulus` | 距离模数 μ | Distance modulus μ | — | y |

参数 / Parameters: `h0` (H₀ (km/s/Mpc)) · `omegaM` (Ωm)

### 遥感与光谱指数 / Remote Sensing Indices (`example.env-remotesensing`)

- **由多光谱波段反射率计算 NDVI、EVI、NDWI 与地表温度。**
- **EN:** NDVI, EVI, NDWI and land-surface temperature from multispectral band reflectance.
- **假设与近似 (zh):** NDVI = (近红外−红)/(近红外+红)；EVI = 2.5·(近红外−红)/(近红外+6红−2.5蓝+1)；NDWI = (绿−近红外)/(绿+近红外)。
- **Assumptions & approximations (en):** NDVI = (NIR−RED)/(NIR+RED); EVI = 2.5·(NIR−RED)/(NIR+6RED−2.5BLUE+1); NDWI = (GREEN−NIR)/(GREEN+NIR).
- **Tier:** research · **Benchmarks:** ndvi-vegetation, evi-formula, ndwi-water
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `red` | 红光反射率 | RED reflectance | — | value |
| `nir` | 近红外反射率 | NIR reflectance | — | y |
| `blue` | 蓝光反射率 | BLUE reflectance | — | value |
| `green` | 绿光反射率 | GREEN reflectance | — | value |

### 排放清单 / Emission Inventory (`example.env-emissions`)

- **按部门汇总排放总量与趋势，计算年增长率与累计排放。**
- **EN:** Emission totals and trends by sector with annual growth and cumulative totals.
- **假设与近似 (zh):** 排放总量为各部门活动量求和；年增长率为 (Eₜ−Eₜ₋₁)/Eₜ₋₁；累计排放为逐年累加。
- **Assumptions & approximations (en):** Total emissions are the activity sum per sector; annual growth is (Eₜ−Eₜ₋₁)/Eₜ₋₁; cumulative is the running sum.
- **Tier:** research · **Benchmarks:** emission-total, annual-growth, cumulative-sum
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `year` | 年份 | Year | — | x |
| `co2` | CO₂ (Mt) | CO₂ (Mt) | — | y |
| `ch4` | CH₄ (kt) | CH₄ (kt) | — | value |

参数 / Parameters: `gw_ch4` (CH₄ GWP-100)

### 生命周期评价 / Life-Cycle Assessment (`example.env-lca`)

- **由清单流量与特征化因子计算影响类型得分并归一化。**
- **EN:** Impact-category scores from inventory flows and characterisation factors with normalisation.
- **假设与近似 (zh):** 影响得分 = 各影响类型的 Σ(流量ᵢ × 特征化因子ᵢ)；归一化得分除以参考值。
- **Assumptions & approximations (en):** Impact score = Σ (flowᵢ × CFᵢ) per category; normalised score divides by a reference value.
- **Tier:** quasi-research · **Benchmarks:** impact-characterisation, normalisation
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `flow` | 流量 (kg) | Flow amount (kg) | — | y |
| `cf` | 特征化因子 | Characterisation factor | — | value |

参数 / Parameters: `reference` (Normalisation reference)

### 水质时间序列 / Water Quality Time Series (`example.env-water-ts`)

- **以 Mann–Kendall 检验与 Sen 斜率分析水质观测趋势。**
- **EN:** Trend detection by Mann–Kendall and Sen slope on water-quality observations.
- **假设与近似 (zh):** Mann–Kendall S 统计量为一致对减不一致对；Sen 斜率为成对斜率的中位数。
- **Assumptions & approximations (en):** The Mann–Kendall S statistic counts concordant minus discordant pairs; Sen slope is the median of pairwise slopes.
- **Tier:** quasi-research · **Benchmarks:** mann-kendall-s, sen-slope
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `time` | 时间 | Time | — | x |
| `value` | 测量值 | Measurement | — | y |

参数 / Parameters: `seasonLength` (Season length) · `maxLag` (Max autocorrelation lag) · `confidence` (Confidence level)

### 大气扩散与暴露评估 / Air Dispersion & Exposure (`example.env-air-dispersion`)

- **多源高斯烟羽叠加、干沉降与街谷箱式浓度估计。**
- **EN:** Multi-source Gaussian plume with dry deposition and a street-canyon box estimate.
- **假设与近似 (zh):** 地面中心线浓度 C = Q/(πuσ_yσ_z)·exp(−v_d x/u)，σ_y = a·x^b、σ_z = c·x^d（Pasquill–Gifford 形式）；干沉降通量为 v_d·C，街谷箱式浓度为 Q/(u·H·W)。
- **Assumptions & approximations (en):** Ground-level centreline concentration C = Q/(πuσ_yσ_z)·exp(−v_d x/u) with σ_y = a·x^b and σ_z = c·x^d (Pasquill–Gifford style). Dry deposition flux is v_d·C; the street-canyon box uses Q/(u·H·W).
- **Tier:** research · **Benchmarks:** gaussian-plume-centreline, dry-depletion, street-canyon-box
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `distance` | 下风向距离 x (m) | Downwind x (m) | — | x |
| `source` | 污染源编号 | Source code | — | group |
| `strength` | 排放强度 Q (g/s) | Emission Q (g/s) | — | value |

参数 / Parameters: `stability` (Stability) · `wind` (Wind u (m/s)) · `deposition` (Deposition vd (m/s)) · `canyonH` (Canyon height (m)) · `canyonW` (Canyon width (m))

### 遥感影像分析 / Remote-Sensing Imaging (`example.geo-imaging`)

- **多光谱像元的波段比值指数与最小距离分类。**
- **EN:** Band-ratio indices and a minimum-distance classification for multispectral pixels.
- **假设与近似 (zh):** 波段比值增强地物对比；最小距离法将像元归入光谱均值最近的类别。
- **Assumptions & approximations (en):** Band ratios enhance material contrasts; minimum-distance to class means assigns each pixel to the nearest spectral class.
- **Tier:** quasi-research · **Benchmarks:** band-ratio, minimum-distance-classification
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `b1` | 波段 1 | Band 1 | — | value |
| `b2` | 波段 2 | Band 2 | — | y |

### 地球物理反演 / Potential-Field Inversion (`example.geo-inversion`)

- **由重力异常峰的半宽度估计埋藏源深度。**
- **EN:** Estimate a buried source depth from the half-width of a gravity anomaly peak.
- **假设与近似 (zh):** 水平圆柱体的半宽度法给出深度 z ≈ 1.305·x½，x½ 为半高宽。
- **Assumptions & approximations (en):** For a horizontal cylinder the half-width method gives depth z ≈ 1.305·x½ where x½ is the half-width at half maximum.
- **Tier:** quasi-research · **Benchmarks:** half-width-depth, anomaly-peak
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `distance` | 距离 (m) | Distance (m) | — | x |
| `anomaly` | 重力异常 (mGal) | Gravity anomaly (mGal) | — | y |

### 地层与构造 / Structural Geology (`example.geo-structural`)

- **产状由走向/倾角转换到倾向并作赤平投影。**
- **EN:** Attitude conversion from strike/dip to dip direction and stereographic projection.
- **假设与近似 (zh):** 倾向 = 走向 + 90° 归一到 [0,360)；下半球赤平投影点 (r, θ)，r = tan((90−倾角)/2)，θ = 倾向。
- **Assumptions & approximations (en):** Dip direction is strike + 90° adjusted to [0,360); the lower-hemisphere stereonet point is (r, θ) with r = tan((90−dip)/2), θ = dip direction.
- **Tier:** research · **Benchmarks:** strike-dip-conversion, stereonet-projection
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `strike` | 走向 (°) | Strike (deg) | — | x |
| `dip` | 倾角 (°) | Dip (deg) | — | y |

### 水文时间序列 / Hydrological Time Series (`example.geo-hydro-ts`)

- **由流量序列计算流量历时曲线与基流分割。**
- **EN:** Flow-duration curve and baseflow separation from a streamflow series.
- **假设与近似 (zh):** 流量历时曲线为排序流量对应超渗概率；基流采用滑动最小值滤波。
- **Assumptions & approximations (en):** The flow-duration curve is the sorted discharge against exceedance probability. Baseflow uses a simple moving minimum filter.
- **Tier:** quasi-research · **Benchmarks:** flow-duration, baseflow-filter
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `flow` | 流量 | Discharge | — | y |

参数 / Parameters: `window` (Baseflow window) · `seasonLength` (Season length) · `maxLag` (Max autocorrelation lag) · `confidence` (Confidence level)

### GNSS 形变 / GNSS Deformation (`example.geo-gnss`)

- **由 GNSS 坐标时间序列估计线性速度。**
- **EN:** Linear velocity estimation from a GNSS coordinate time series.
- **假设与近似 (zh):** 速度为坐标对时间的 OLS 斜率；残差散布给出速度不确定度界限。
- **Assumptions & approximations (en):** Velocity is the OLS slope of coordinate against time; the residual scatter bounds the velocity uncertainty.
- **Tier:** quasi-research · **Benchmarks:** ols-velocity, residual-scatter
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `time` | 时间 (yr) | Time (yr) | — | x |
| `east` | 东向 (mm) | East (mm) | — | y |

### 空间统计与克里金 / Spatial Statistics & Kriging (`example.geo-spatial-stats`)

- **实验半变异函数、球状模型普通克里金网格与空间滞后系数。**
- **EN:** Empirical semivariogram, spherical-model ordinary kriging grid and spatial-lag coefficient.
- **假设与近似 (zh):** γ(h) 为同一滞后区间内配对差值平方和的一半；球状模型 γ(h)=c₀+c[1.5h/a−0.5(h/a)³] 通过网格搜索拟合；普通克里金对每个网格单元求解 (n+1)×(n+1) 拉格朗日方程组。
- **Assumptions & approximations (en):** γ(h) is the half mean squared difference of pairs within a lag bin. A spherical variogram γ(h)=c₀+c[1.5h/a−0.5(h/a)³] is fitted by grid search; ordinary kriging solves the (n+1)×(n+1) Lagrange system for each grid cell.
- **Tier:** research · **Benchmarks:** semivariogram, spherical-model, ordinary-kriging, spatial-lag
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `x` | 坐标 x | Coordinate x | — | x |
| `y` | 坐标 y | Coordinate y | — | y |
| `value` | 观测场值 | Measured field | — | value |

参数 / Parameters: `range` (Variogram range) · `grid` (Grid resolution)

### 热力学与统计物理 / Statistical Physics (`example.physics-statistical`)

- **小网格模拟的 Ising 模型磁化强度与能量随温度变化。**
- **EN:** Ising-model magnetisation and energy versus temperature from a small-grid simulation.
- **假设与近似 (zh):** Metropolis 蒙特卡洛扫描以概率 min(1, exp(−ΔE/kT)) 翻转自旋；磁化强度为自旋均值，能量累加最近邻键。
- **Assumptions & approximations (en):** A Metropolis Monte Carlo sweep flips spins with probability min(1, exp(−ΔE/kT)); magnetisation is the mean spin and energy sums nearest-neighbour bonds.
- **Tier:** research · **Benchmarks:** ising-critical-temperature, metropolis-detailed-balance
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `temperature` | 温度 T | Temperature T | — | x |

参数 / Parameters: `grid` (Lattice size L)

### 量子信息 / Quantum Information (`example.physics-qinfo`)

- **单量子比特在 Pauli 旋转下的态演化、Bloch 矢量与 Bell 态纠缠度。**
- **EN:** Single-qubit state evolution under Pauli rotations, Bloch vector and concurrence for Bell states.
- **假设与近似 (zh):** 量子比特态 (α,β) 在酉旋转 Rₙ(θ)=cos(θ/2)I−i·sin(θ/2)·σ·n 下演化；Bloch 矢量为 ⟨σx⟩,⟨σy⟩,⟨σz⟩；Bell 态并发度为 1。
- **Assumptions & approximations (en):** A qubit state (α,β) evolves by unitary rotation Rₙ(θ)=cos(θ/2)I−i·sin(θ/2)·σ·n. Bloch vector components are ⟨σx⟩,⟨σy⟩,⟨σz⟩; Bell-state concurrence is 1.
- **Tier:** research · **Benchmarks:** bloch-purity, pauli-rotation-unitarity, bell-concurrence
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `angle` | 旋转角 θ (rad) | Rotation angle θ (rad) | — | x |

参数 / Parameters: `axis` (Rotation axis) · `phase` (Phase φ (rad))

### 粒子与核物理 / Particle & Nuclear (`example.physics-particle`)

- **指数衰变定律与简单截面下的蒙特卡洛事件抽样。**
- **EN:** Exponential decay law and Monte Carlo event sampling for a simple cross-section.
- **假设与近似 (zh):** 衰变遵循 N(t)=N₀·exp(−λt)，λ=ln2/t½；事件数服从均值 σ·L·ρ 的泊松分布。
- **Assumptions & approximations (en):** Decay follows N(t)=N₀·exp(−λt) with λ=ln2/t½. Event counts are Poisson-distributed with mean σ·L·ρ.
- **Tier:** quasi-research · **Benchmarks:** decay-half-life, poisson-event-count
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `time` | 时间 | Time | — | x |

参数 / Parameters: `halfLife` (Half-life t½)

### 相对论与宇宙学 / Relativity & Cosmology (`example.physics-relativity`)

- **洛伦兹因子、相对论动量与引力透镜偏折角。**
- **EN:** Lorentz factor, relativistic momentum and gravitational lensing deflection angle.
- **假设与近似 (zh):** γ = 1/√(1−β²)，β = v/c；动量 p = γmv；点质量对光线的偏折角 α = 4GM/(c²b)。
- **Assumptions & approximations (en):** γ = 1/√(1−β²) with β = v/c; momentum p = γmv. Light deflection by a point mass is α = 4GM/(c²b).
- **Tier:** quasi-research · **Benchmarks:** lorentz-factor, lensing-deflection
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `velocity` | 速度分数 β | Velocity fraction β | — | x |

参数 / Parameters: `mass` (Lens mass (solar masses))

### 原子与分子光谱 / Atomic & Molecular Spectra (`example.physics-atomic`)

- **氢原子精细结构、双原子转动常数与振动带原点。**
- **EN:** Hydrogen fine structure, diatomic rotational constant and vibrational band origins.
- **假设与近似 (zh):** Eₙ = −13.6057·Z²/n² eV；精细结构领头修正正比于 Z⁴α²/n³。刚性转子常数 B̃ = 16.8576/(μ·r²) cm⁻¹（μ 以 amu、r 以 Å 计），谐振带原点 ν̃ ≈ 130.2√(k/μ) cm⁻¹；电偶极允许跃迁满足 ΔJ = ±1、Δv = ±1。
- **Assumptions & approximations (en):** Eₙ = −13.6057·Z²/n² eV; the leading fine-structure correction scales as Z⁴α²/n³. The rigid-rotor constant B̃ = 16.8576/(μ·r²) cm⁻¹ (μ in amu, r in Å) and the harmonic band origin ν̃ ≈ 130.2√(k/μ) cm⁻¹. Allowed electric-dipole transitions obey ΔJ = ±1 and Δv = ±1.
- **Tier:** research · **Benchmarks:** hydrogen-levels, fine-structure-scaling, rigid-rotor, harmonic-oscillator
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `n` | 主量子数 n | Principal quantum number n | — | x |
| `energy` | 实测能量 (eV) | Measured energy (eV) | — | y |

参数 / Parameters: `Z` (Nuclear charge Z) · `bondLength` (Bond length (Å)) · `forceConstant` (Force constant (N/m)) · `mu` (Reduced mass (amu))

### 工程材料库与本构 / Engineering Materials Library (`example.eng-materials`)

- **弹塑性应力–应变拟合、Ramberg–Osgood 参数与常用材料属性查询。**
- **EN:** Elastic–plastic stress–strain fitting, Ramberg–Osgood parameters and a lookup of common material properties.
- **假设与近似 (zh):** Ramberg–Osgood：σ<σy 时 σ = E·ε，屈服后 ε = σ/E + 0.002·(σ/σy)ⁿ；n 由塑性应变的双对数回归拟合。
- **Assumptions & approximations (en):** Ramberg–Osgood σ = E·ε for σ<σy and ε = σ/E + 0.002·(σ/σy)ⁿ beyond yield; n is fit by log–log regression on the plastic strain.
- **Tier:** quasi-research · **Benchmarks:** ramberg-osgood-fit, youngs-modulus-slope
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `strain` | 应变 ε | Strain ε | — | x |
| `stress` | 应力 σ (MPa) | Stress σ (MPa) | — | y |

参数 / Parameters: `yield` (Yield stress σy (MPa))

### 系统与信号辨识 / Signal & System Identification (`example.eng-signal`)

- **由阶跃响应拟合一阶系统并估计指数衰减时间常数。**
- **EN:** First-order system identification by step-response fitting and exponential decay time constant.
- **假设与近似 (zh):** 一阶阶跃响应 y(t) = K·(1−exp(−t/τ))；时间常数 τ 与增益 K 由最小化残差平方和的网格搜索确定。
- **Assumptions & approximations (en):** A first-order step response is y(t) = K·(1−exp(−t/τ)); the time constant τ and gain K are found by grid search minimising SSE.
- **Tier:** quasi-research · **Benchmarks:** first-order-tau, step-response-gain
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `time` | 时间 t | Time t | — | x |
| `response` | 响应 y | Response y | — | y |

### 可靠性分析 / Reliability & Weibull (`example.eng-reliability`)

- **双对数回归估计 Weibull 形状/尺度参数及可靠度与失效率曲线。**
- **EN:** Weibull shape/scale estimation by log–log regression and reliability / hazard curves.
- **假设与近似 (zh):** F(t)=1−exp(−(t/η)ᵝ)；ln(−ln(1−F)) = β·ln t − β·ln η；中位秩 F=(i−0.3)/(n+0.4) 给出回归点。
- **Assumptions & approximations (en):** F(t)=1−exp(−(t/η)ᵝ); ln(−ln(1−F)) = β·ln t − β·ln η. Median-rank F=(i−0.3)/(n+0.4) gives the regression points.
- **Tier:** quasi-research · **Benchmarks:** weibull-shape, weibull-scale, median-rank
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `life` | 失效时间 | Time to failure | — | y |

参数 / Parameters: `method` (Estimator) · `missionTime` (Mission time t) · `confidence` (Confidence level)

### 岩土与市政水力 / Geotechnical & Municipal (`example.eng-geotech`)

- **无限边坡稳定、一维固结与管网水头损失。**
- **EN:** Infinite-slope stability, one-dimensional consolidation and pipe-network head loss.
- **假设与近似 (zh):** 无限边坡 FS = c/(γH·sinβ·cosβ) + tanφ/tanβ；Terzaghi 一维固结 U = 1 − (8/π²)Σₘ exp[−(2m+1)²π²Tv/4]/(2m+1)²；管流损失采用 Darcy–Weisbach 与 Blasius 摩阻系数。
- **Assumptions & approximations (en):** FS = c/(γH·sinβ·cosβ) + tanφ/tanβ for an infinite slope. Terzaghi 1D consolidation gives U = 1 − (8/π²)Σₘ exp[−(2m+1)²π²Tv/4]/(2m+1)². Pipe loss uses Darcy–Weisbach with a Blasius friction factor.
- **Tier:** research · **Benchmarks:** infinite-slope-fs, terzaghi-consolidation, darcy-weisbach
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `depth` | 深度 (m) | Depth (m) | — | x |
| `cohesion` | 黏聚力 (kPa) | Cohesion (kPa) | — | value |
| `friction` | 内摩擦角 (°) | Friction angle (°) | — | value |

参数 / Parameters: `beta` (Slope angle (°)) · `gamma` (Unit weight (kN/m³)) · `H` (Slide depth (m)) · `cv` (Consolidation cv (m²/day)) · `time` (Consolidation time (day)) · `mv` (Compressibility (1/kPa)) · `stress` (Stress increment (kPa)) · `length` (Pipe length (m)) · `diameter` (Pipe diameter (m)) · `flow` (Flow (m³/s))

### 数据清洗与插补 / Data Cleaning & Imputation (`example.stats-cleaning`)

- **缺失模式分析、离群检测与均值/中位数插补及审计摘要。**
- **EN:** Missingness profiling, outlier detection and mean/median imputation with an audit summary.
- **假设与近似 (zh):** 离群点定义为超出 中位数 ± 3·1.4826·MAD；插补用列中位数或均值替换非有限单元格并报告数量。
- **Assumptions & approximations (en):** Outliers are flagged beyond median ± 3·1.4826·MAD; imputation replaces non-finite cells with the column median or mean and reports the count.
- **Tier:** research · **Benchmarks:** mad-outlier-flag, median-imputation, missingness-rate
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `x` | 数值列 x | Numeric column x | — | y |

参数 / Parameters: `method` (Imputation)

### 回归建模 / Regression Modelling (`example.stats-regression`)

- **多元线性回归，含系数表、标准误、t 统计量、p 值、置信区间与模型诊断。**
- **EN:** Multiple linear regression with coefficient table, standard errors, t-statistics, p-values, confidence intervals and model diagnostics.
- **假设与近似 (zh):** OLS：β = (XᵀX)⁻¹Xᵀy；协方差 = σ²(XᵀX)⁻¹，σ² = SSE/(n−k)。HC1/HC3 改用 White 三明治估计处理异方差。区间使用所选置信水平下的 Student-t 临界值。
- **Assumptions & approximations (en):** OLS: β = (XᵀX)⁻¹Xᵀy; covariance = σ²(XᵀX)⁻¹ with σ² = SSE/(n−k). HC1/HC3 switch to a White sandwich for heteroskedasticity. Intervals use the Student-t critical value at the chosen confidence level.
- **Tier:** research · **Benchmarks:** ols-coefficients, residual-standard-error, r-squared, coefficient-p-values
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `y` | 因变量 y | Outcome y | — | y |
| `x1` | 预测变量 x1 | Predictor x1 | — | x |
| `x2` | 预测变量 x2 | Predictor x2 | — | value |

参数 / Parameters: `confidence` (Confidence level) · `covariance` (Standard errors) · `ridgeLambda` (Ridge λ) · `useX2` (Include x2)

### 因果推断 / Causal Inference (`example.stats-causal`)

- **倾向得分重叠加权与逆概率加权平均处理效应，含 Bootstrap 置信区间。**
- **EN:** Propensity-score overlap weighting and inverse-probability-weighted average treatment effect with a bootstrap interval.
- **假设与近似 (zh):** Logistic 倾向模型由协变量预测处理；IPW 对处理组加权 1/e、对照组加权 1/(1−e)；ATT 为加权均值差。行级 Bootstrap 给出置信区间。
- **Assumptions & approximations (en):** A logistic propensity model predicts treatment from covariates; IPW weights treated by 1/e and controls by 1/(1−e). The ATT is the weighted mean difference. A percentile bootstrap over rows gives the interval.
- **Tier:** quasi-research · **Benchmarks:** propensity-logistic, ipw-att, overlap-diagnostic, att-bootstrap-interval
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `treated` | 处理 (0/1) | Treatment (0/1) | — | group |
| `covariate` | 协变量 | Covariate | — | x |
| `outcome` | 结局 | Outcome | — | y |

参数 / Parameters: `trim` (Propensity trimming) · `bootstrap` (Bootstrap replicates) · `confidence` (Confidence level)

### 统计功效与样本量 / Power & Sample Size (`example.stats-power`)

- **t 检验、比例检验、方差分析与生存设计的功效及所需样本量。**
- **EN:** Power and required sample size for t, proportion, ANOVA and survival designs.
- **假设与近似 (zh):** 采用非中心 t 的正态近似：power = Φ(λ − z₁₋α/₂) + Φ(−λ − z₁₋α/₂)，单样本 λ = d√n，双样本 λ = d√(n/2)；生存分析使用 Schoenfeld 事件数近似，方差分析使用非中心参数 λ = f²n。
- **Assumptions & approximations (en):** Normal approximation to non-central t: power = Φ(λ − z₁₋α/₂) + Φ(−λ − z₁₋α/₂), with λ = d√n for one sample and d√(n/2) for two samples. Survival uses the Schoenfeld events approximation; ANOVA uses the non-centrality λ = f²n.
- **Tier:** research · **Benchmarks:** normal-approximation-power, sample-size-bisection, schoenfeld-events
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `n` | 计划样本量 | Planned n | — | x |
| `effect` | 效应量 | Effect size | — | y |

参数 / Parameters: `test` (Design) · `alpha` (Significance α) · `target` (Target power)

### 复杂抽样统计 / Complex Survey Statistics (`example.stats-survey`)

- **分层整群抽样的设计加权总量与 Taylor 线性化方差。**
- **EN:** Design-weighted totals and Taylor-linearised variance for stratified cluster samples.
- **假设与近似 (zh):** 采用 Hájek 比率估计量 Σwᵢyᵢ / Σwᵢ；方差由层内整群残差计算，设计效应将其与简单随机抽样方差 s²/n 对比。
- **Assumptions & approximations (en):** The Hajek ratio estimator is Σwᵢyᵢ / Σwᵢ. Variance is computed from cluster residuals within strata, and the design effect compares it with the simple-random-sample variance s²/n.
- **Tier:** research · **Benchmarks:** hajek-ratio, taylor-linearisation, design-effect
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `strata` | 层代码 | Stratum code | — | group |
| `cluster` | 整群代码 | Cluster code | — | group |
| `weight` | 设计权重 | Design weight | — | value |
| `value` | 调查值 | Survey value | — | y |

参数 / Parameters: `confidence` (Confidence level) · `estimator` (Estimator)

### 空间与网络统计 / Spatial & Network Statistics (`example.stats-spatial`)

- **点数据空间自相关的 Moran’s I 与固定种子置换零分布。**
- **EN:** Moran's I with a seeded permutation null for spatial autocorrelation in point data.
- **假设与近似 (zh):** 邻域为每个观测的 k 个最近邻并做行标准化；权重取距离倒数 1/dᵖ（或等权重）。Moran’s I = (n/S₀)·Σᵢⱼwᵢⱼ(yᵢ−ȳ)(yⱼ−ȳ)/Σᵢ(yᵢ−ȳ)²。p 值来自固定种子的标签置换，完全可复现。
- **Assumptions & approximations (en):** The neighbourhood is the k nearest neighbours of each observation, row-standardised. Weights are inverse distances 1/dᵖ (or equal). Moran's I = (n/S₀)·Σᵢⱼwᵢⱼ(yᵢ−ȳ)(yⱼ−ȳ)/Σᵢ(yᵢ−ȳ)². The p-value comes from seeded label permutations, so it is exactly reproducible.
- **Tier:** research · **Benchmarks:** morans-i, permutation-null, row-standardised-weights
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `x` | 坐标 x | Coordinate x | — | x |
| `y` | 坐标 y | Coordinate y | — | y |
| `value` | 观测值 | Measured value | — | value |

参数 / Parameters: `permutations` (Permutations) · `weightScheme` (Spatial weights) · `power` (Distance power p) · `neighbours` (Neighbours k)

### 数值优化 / Numerical Optimisation (`example.math-optimisation`)

- **二次函数的无约束梯度下降与一维区间根求解。**
- **EN:** Unconstrained gradient descent on a quadratic and a one-dimensional bracketed root find.
- **假设与近似 (zh):** 梯度下降以归一化步长更新 w ← w − η∇f(w)；二分法在变号区间内每步减半。
- **Assumptions & approximations (en):** Gradient descent updates w ← w − η∇f(w) with a normalised step; bisection brackets a sign change of f and halves the interval each iteration.
- **Tier:** research · **Benchmarks:** quadratic-minimum, bisection-root
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `x` | 探测点 x | Probe x | — | x |

参数 / Parameters: `a` (Quadratic coefficient a) · `b` (Linear coefficient b) · `c` (Constant term c) · `learningRate` (Learning rate η) · `maxIterations` (Max iterations) · `tolerance` (Tolerance) · `stepMode` (Step rule) · `method` (Root method)

### 数值积分与边值问题 / Quadrature & Boundary Value Problems (`example.math-quadrature`)

- **Simpson 数值积分与解析解对比，以及有限差分求解 Poisson 边值问题。**
- **EN:** Simpson quadrature comparison against the analytic integral and a Poisson BVP solved by finite differences.
- **假设与近似 (zh):** Simpson 法则在成对区间上以抛物线积分；一维 Poisson 方程 u″ = f（u(0)=u(1)=0）离散为三对角方程组并用消元求解。
- **Assumptions & approximations (en):** Simpson’s rule integrates parabolas over pairs of intervals; the 1D Poisson equation u″ = f with u(0)=u(1)=0 is discretised to a tridiagonal system solved by elimination.
- **Tier:** research · **Benchmarks:** simpson-polynomial, poisson-finite-difference
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `x` | 采样点 x | Sample x | — | x |

参数 / Parameters: `nodes` (Quadrature nodes)

### 代数与组合 / Algebra & Combinatorics (`example.math-combinatorics`)

- **二项式系数、排列计数与模运算表。**
- **EN:** Binomial coefficients, permutation counts and modular arithmetic tables.
- **假设与近似 (zh):** C(n,k) = n!/(k!(n−k)!) 用乘法公式计算以避免阶乘溢出；P(n,k) = n!/(n−k)!。
- **Assumptions & approximations (en):** C(n,k) = n!/(k!(n−k)!) computed by the multiplicative formula to avoid factorial overflow; P(n,k) = n!/(n−k)!.
- **Tier:** educational · **Benchmarks:** binomial-symmetry, permutation-count, modular-table
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `k` | k | k | — | x |

参数 / Parameters: `n` (Set size n) · `modulus` (Modulus m)

### 符号与精确计算 / Symbolic & Exact Arithmetic (`example.math-symbolic`)

- **精确有理数化简及基于系数表的多项式求导与积分。**
- **EN:** Exact rational reduction and polynomial differentiation/integration from coefficient tables.
- **假设与近似 (zh):** 有理数化简以 gcd(p,q) 约分并约定分母为正；多项式导数用 (i+1)aᵢ₊₁，积分用 aᵢ/(i+1)，求值采用 Horner 法。
- **Assumptions & approximations (en):** Rational reduction divides numerator and denominator by gcd(p,q) with a sign convention q > 0. Polynomial derivative uses (i+1)aᵢ₊₁, integral uses aᵢ/(i+1), and evaluation uses Horner’s rule.
- **Tier:** research · **Benchmarks:** gcd-rational-reduction, polynomial-derivative, polynomial-integral, horner
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `degree` | 多项式次数 | Polynomial degree | — | x |
| `coefficient` | 系数 | Coefficient | — | y |

参数 / Parameters: `x` (Evaluation x)

### 表格数据科学 / Tabular Data Science (`example.data-tabular`)

- **特征标准化、z 分数离群筛查与 k-means 聚类及轮廓系数。**
- **EN:** Feature standardisation, z-score outlier screening and k-means clustering with a silhouette score.
- **假设与近似 (zh):** 特征标准化为均值 0/方差 1；k-means 将点归入最近质心并重拟合；轮廓系数比较簇内与簇间距离。
- **Assumptions & approximations (en):** Features are standardised to zero mean / unit variance; k-means assigns points to the nearest centroid and refits centroids; silhouette compares intra- and inter-cluster distances.
- **Tier:** research · **Benchmarks:** zscore-standardisation, kmeans-convergence, silhouette-range
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `f1` | 特征 1 | Feature 1 | — | x |
| `f2` | 特征 2 | Feature 2 | — | y |

参数 / Parameters: `clusters` (Number of clusters k)

### 图机器学习 / Graph Machine Learning (`example.data-graph-ml`)

- **节点度统计、邻接谱嵌入与简单链路预测得分。**
- **EN:** Node degree statistics, adjacency spectral embedding and a simple link-prediction score.
- **假设与近似 (zh):** 节点度为邻接矩阵行和；谱嵌入取前导特征向量；链路预测使用共同邻居数。
- **Assumptions & approximations (en):** Node degree is the row sum of the adjacency matrix; spectral embedding uses the leading eigenvectors; link prediction uses the common-neighbour count.
- **Tier:** quasi-research · **Benchmarks:** degree-distribution, common-neighbours
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `source` | 源节点 | Source node | — | value |
| `target` | 目标节点 | Target node | — | value |

### 训练实验管理 / Training Experiment Tracking (`example.data-experiments`)

- **平滑训练曲线、早停判定与可复现实验对比。**
- **EN:** Smoothed learning curves, early-stop detection and reproducible run comparison.
- **假设与近似 (zh):** 验证损失采用指数移动平均 ŷₜ = αyₜ + (1−α)ŷₜ₋₁；最佳检查点为平滑损失最小值，连续 patience 个 epoch 无改善即触发早停；泛化差距为最后 epoch 的 val − train 损失。
- **Assumptions & approximations (en):** Validation loss is smoothed with an exponential moving average ŷₜ = αyₜ + (1−α)ŷₜ₋₁. The best checkpoint is the minimum smoothed loss; early stopping triggers after `patience` epochs without improvement. The generalisation gap is val − train loss at the last epoch.
- **Tier:** research · **Benchmarks:** ema-smoothing, early-stopping, generalisation-gap
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `epoch` | 轮次 | Epoch | — | x |
| `run` | 实验编号 | Run code | — | group |
| `train_loss` | 训练损失 | Training loss | — | value |
| `val_loss` | 验证损失 | Validation loss | — | y |

参数 / Parameters: `alpha` (EMA α) · `patience` (Patience)

### 因果机器学习与增益 / Causal ML & Uplift (`example.data-causal-ml`)

- **倾向加权、分箱条件平均处理效应与反事实策略价值。**
- **EN:** Propensity weighting, binned conditional average treatment effects and counterfactual policy value.
- **假设与近似 (zh):** 用 IRLS 拟合 logistic 倾向模型，在协变量分箱内以 IPW 估计条件效应并合成 ATE；反事实均值采用组内最小二乘 μ₀(x)、μ₁(x)，策略价值为 E[max(μ₀, μ₁)]，增益曲线按 CATE 排序。
- **Assumptions & approximations (en):** A logistic propensity model is fitted by IRLS; IPW effects are estimated within covariate bins and combined into the ATE. Counterfactual means use within-arm least-squares fits μ₀(x), μ₁(x); the policy value is E[max(μ₀, μ₁)] and the uplift curve ranks units by CATE.
- **Tier:** research · **Benchmarks:** irls-propensity, ipw-cate, counterfactual-policy
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `treated` | 处理 (0/1) | Treatment (0/1) | — | group |
| `covariate` | 协变量 | Covariate | — | x |
| `outcome` | 结局 | Outcome | — | y |

参数 / Parameters: `bins` (Covariate bins)

### 全局敏感性分析 / Global Sensitivity Analysis (`example.sim-sensitivity`)

- **Morris 基本效应筛选，输出参数样本的均值 μ* 与标准差 σ。**
- **EN:** Morris elementary-effects screening with mean μ* and standard deviation σ over parameter samples.
- **假设与近似 (zh):** 基本效应为单参数扰动下的 Δy/Δxᵢ；μ* 衡量总体影响，σ 衡量交互/非线性。
- **Assumptions & approximations (en):** Each elementary effect is Δy/Δxᵢ from perturbing one parameter; μ* measures overall influence and σ measures interaction/nonlinearity.
- **Tier:** quasi-research · **Benchmarks:** morris-elementary-effects, parameter-ranking
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `p1` | 参数 1 | Parameter 1 | — | x |
| `p2` | 参数 2 | Parameter 2 | — | value |
| `output` | 模型输出 | Model output | — | y |

### 模型校准与验证 / Model Calibration & Validation (`example.sim-calibration`)

- **在训练集上校准参数，并在留出集上计算验证指标（RMSE、R²）。**
- **EN:** Parameter calibration on a training split and validation metrics (RMSE, R²) on a held-out split.
- **假设与近似 (zh):** 比例参数在训练集上以最小二乘拟合；验证在未见数据上计算 RMSE 与 R² 以检测过拟合。
- **Assumptions & approximations (en):** A scaling parameter is fit by least squares on the training split; validation computes RMSE and R² on unseen data to detect overfitting.
- **Tier:** quasi-research · **Benchmarks:** calibration-slope, validation-rmse, train-test-split
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `input` | 模型输入 | Model input | — | x |
| `observed` | 观测输出 | Observed output | — | y |

参数 / Parameters: `trainFraction` (Training fraction)

### 仿真优化 / Simulation Optimisation (`example.sim-optimisation`)

- **响应面拟合与最优工况的网格搜索。**
- **EN:** Response-surface fitting and a grid search for the optimum operating point.
- **假设与近似 (zh):** 二次响应面 y = a + b·x + c·x² 以最小二乘拟合；驻点 x* = −b/(2c) 给出预测最优值。
- **Assumptions & approximations (en):** A quadratic response surface y = a + b·x + c·x² is fit by least squares; its stationary point x* = −b/(2c) gives the predicted optimum.
- **Tier:** quasi-research · **Benchmarks:** response-surface-fit, stationary-point
- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表

| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |
| --- | --- | --- | --- | --- |
| `x` | 控制变量 x | Control variable x | — | x |
| `response` | 响应 y | Response y | — | y |

