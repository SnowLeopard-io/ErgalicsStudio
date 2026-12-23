# 研究插件验证矩阵 / Research Validation Matrix

> 由 `node scripts/gen-validation-matrix.mjs` 从 `ALL_RESEARCH_SPECS` 与 `auditSpec()` 自动生成，请勿手工编辑。
> Generated from live specs and `auditSpec()`; edit the discipline `specs.ts` or `validationMatrix.ts` instead.
>
> 覆盖 47 个 research 插件。数值容限按基准类型分层：闭式/解析 1e-6、迭代数值求解 1e-4、固定种子随机/重抽样 1e-2。
> 边界矩阵记录空表 / 单行 / 常量列 / 缺失 / 极值的实际处理：`reject` = 明确前置校验错误，`nan` = 指标置为未定义并给出双语警告，`finite` = 返回有限结果（含显式警告见「警告边界」）。
> 参数扰动对全部数值参数做 ±10% 探测，要求无内部崩溃、无 Infinity，且满足基准派生不变量（概率/R² ∈ [0,1]、|r| ≤ 1、计数非负整数、ciLow ≤ ciHigh）。

| ID | 学科 | 容限 | 容限依据 | 数值参数 | 空 | 单行 | 常量 | 缺失 | 极值 | 警告边界 | 不变量/扰动 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `example.chem-spectroscopy` | chem | 0.000001 | closed-form / analytic reference | 1 | nan | nan | nan | nan | nan | empty, single, constant, missing, extreme | PASS |
| `example.chem-electrochem` | chem | 0.000001 | closed-form / analytic reference | 3 | nan | nan | nan | finite | nan | empty, single, constant, missing, extreme | PASS |
| `example.chem-thermo` | chem | 0.000001 | closed-form / analytic reference | 1 | nan | nan | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.chem-reaction-network` | chem | 0.000001 | closed-form / analytic reference | 2 | nan | nan | nan | nan | nan | empty, single, constant, missing, extreme | PASS |
| `example.chem-analytical` | chem | 0.000001 | closed-form / analytic reference | 1 | nan | nan | nan | nan | nan | empty, single, constant, missing, extreme | PASS |
| `example.mats-microstructure` | materials | 0.000001 | closed-form / analytic reference | 1 | nan | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.mats-diffraction` | materials | 0.000001 | closed-form / analytic reference | 1 | nan | nan | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.mats-fatigue` | materials | 0.000001 | closed-form / analytic reference | 1 | nan | nan | nan | nan | nan | empty, single, constant, missing, extreme | PASS |
| `example.mats-functional` | materials | 0.000001 | closed-form / analytic reference | 1 | nan | nan | nan | nan | nan | empty, single, constant, missing, extreme | PASS |
| `example.econ-timeseries` | econ | 0.000001 | closed-form / analytic reference | 3 | nan | nan | nan | nan | nan | empty, single, constant, missing, extreme | PASS |
| `example.econ-finance` | econ | 0.000001 | closed-form / analytic reference | 2 | nan | nan | nan | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.econ-io` | econ | 0.000001 | closed-form / analytic reference | 1 | nan | nan | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.psych-psychometrics` | psych | 0.000001 | closed-form / analytic reference | 2 | nan | nan | nan | nan | nan | empty, single, constant, missing, extreme | PASS |
| `example.psych-cognitive` | psych | 0.000001 | closed-form / analytic reference | 1 | nan | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.socio-survey` | socio | 0.000001 | closed-form / analytic reference | 1 | nan | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.socio-demography` | socio | 0.000001 | closed-form / analytic reference | 3 | nan | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.med-diagnostic` | med | 0.000001 | closed-form / analytic reference | 2 | nan | nan | nan | nan | nan | empty, single, constant, missing, extreme | PASS |
| `example.med-trials` | med | 0.000001 | closed-form / analytic reference | 3 | nan | nan | nan | nan | nan | empty, single, constant, missing, extreme | PASS |
| `example.med-omics` | med | 0.000001 | closed-form / analytic reference | 2 | nan | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.med-epi` | med | 0.000001 | closed-form / analytic reference | 0 | nan | nan | nan | nan | nan | empty, single, constant, missing, extreme | PASS |
| `example.med-pkpd` | med | 0.0001 | iterative numerical solver | 6 | nan | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.bio-seq-function` | bio | 0.000001 | closed-form / analytic reference | 1 | nan | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.bio-exp-stats` | bio | 0.000001 | closed-form / analytic reference | 0 | nan | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.bio-rnaseq` | bio | 0.000001 | closed-form / analytic reference | 3 | nan | finite | nan | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.bio-flow` | bio | 0.000001 | closed-form / analytic reference | 3 | nan | finite | nan | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.astro-photometry` | astro | 0.000001 | closed-form / analytic reference | 1 | nan | finite | nan | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.astro-coordinates` | astro | 0.000001 | closed-form / analytic reference | 1 | nan | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.env-remotesensing` | env | 0.000001 | closed-form / analytic reference | 0 | nan | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.env-emissions` | env | 0.000001 | closed-form / analytic reference | 1 | finite | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.env-air-dispersion` | env | 0.000001 | closed-form / analytic reference | 4 | nan | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.geo-structural` | geo | 0.000001 | closed-form / analytic reference | 0 | nan | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.geo-spatial-stats` | geo | 0.0001 | iterative numerical solver | 2 | finite | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.physics-statistical` | physics | 0.000001 | closed-form / analytic reference | 1 | nan | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.physics-qinfo` | physics | 0.000001 | closed-form / analytic reference | 1 | finite | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.physics-atomic` | physics | 0.000001 | closed-form / analytic reference | 4 | nan | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.eng-geotech` | engineering | 0.000001 | closed-form / analytic reference | 10 | nan | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.stats-cleaning` | stats | 0.000001 | closed-form / analytic reference | 0 | finite | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.stats-regression` | stats | 0.000001 | closed-form / analytic reference | 2 | nan | nan | nan | nan | nan | empty, single, constant, missing, extreme | PASS |
| `example.stats-power` | stats | 0.000001 | closed-form / analytic reference | 2 | finite | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.stats-survey` | stats | 0.000001 | closed-form / analytic reference | 1 | nan | nan | nan | nan | nan | empty, single, constant, missing, extreme | PASS |
| `example.stats-spatial` | stats | 0.01 | fixed-seed stochastic / resampling | 3 | nan | nan | nan | nan | nan | empty, single, constant, missing, extreme | PASS |
| `example.math-optimisation` | math | 0.000001 | closed-form / analytic reference | 6 | finite | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.math-quadrature` | math | 0.000001 | closed-form / analytic reference | 1 | finite | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.math-symbolic` | math | 0.000001 | closed-form / analytic reference | 1 | finite | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.data-tabular` | data | 0.0001 | iterative numerical solver | 1 | finite | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.data-experiments` | data | 0.000001 | closed-form / analytic reference | 2 | nan | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |
| `example.data-causal-ml` | data | 0.000001 | closed-form / analytic reference | 1 | nan | finite | finite | finite | finite | empty, single, constant, missing, extreme | PASS |

## 参考基准 / Benchmark Tags

- `example.chem-spectroscopy`: `gaussian-peak-centre` · `beer-lambert-slope` · `peak-integration`
- `example.chem-electrochem`: `cv-peak-current` · `randles-sevcik-linearity` · `tafel-slope` · `nyquist-semicircle`
- `example.chem-thermo`: `gibbs-sign` · `equilibrium-constant` · `vant-hoff-slope` · `buffer-ph`
- `example.chem-reaction-network`: `consecutive-kinetic-analytic` · `parallel-selectivity` · `limiting-reagent`
- `example.chem-analytical`: `calibration-slope` · `lod-blank-sd` · `spike-recovery` · `gaussian-error-propagation`
- `example.mats-microstructure`: `intercept-astn-grain-size` · `equivalent-circle-diameter` · `area-fraction`
- `example.mats-diffraction`: `bragg-lattice-cubic` · `williamson-hall-strain` · `scherrer-size`
- `example.mats-fatigue`: `basquin-sn-slope` · `endurance-limit` · `creep-stress-exponent`
- `example.mats-functional`: `capacity-integral` · `coulombic-efficiency` · `hysteresis-loop-area`
- `example.econ-timeseries`: `adf-unit-root` · `adf-stationary-rejection` · `cointegration-residual`
- `example.econ-finance`: `frontier-two-asset` · `capm-beta-ols` · `var-normal` · `bond-duration`
- `example.econ-io`: `leontief-inverse` · `output-multiplier` · `solow-residual`
- `example.psych-psychometrics`: `cronbach-alpha-reference` · `omega-single-factor` · `item-total-corrected`
- `example.psych-cognitive`: `stroop-congruency-effect` · `rt-outlier-trimming` · `nback-dprime`
- `example.socio-survey`: `weight-normalisation` · `poststrat-balance` · `effective-sample-size`
- `example.socio-demography`: `period-life-table` · `life-expectancy` · `cohort-component-projection`
- `example.med-diagnostic`: `roc-auc-trapezoid` · `youden-threshold` · `likelihood-ratios`
- `example.med-trials`: `sample-size-normal` · `two-sample-effect` · `fdr-correction`
- `example.med-omics`: `hypergeometric-enrichment` · `bh-fdr` · `log2-fold-change`
- `example.med-epi`: `relative-risk` · `chi-square-2x2`
- `example.med-pkpd`: `one-compartment-bateman` · `trapezoidal-auc` · `emax-model`
- `example.bio-seq-function`: `orf-detection` · `gc-content` · `wallace-tm`
- `example.bio-exp-stats`: `cohens-d` · `hedges-g` · `bh-fdr`
- `example.bio-rnaseq`: `library-size-normalisation` · `poisson-difference-z` · `bh-fdr`
- `example.bio-flow`: `scatter-gating` · `event-percentage` · `median-fluorescence`
- `example.astro-photometry`: `aperture-background-subtraction` · `instrumental-magnitude` · `sinusoid-period`
- `example.astro-coordinates`: `altitude-formula` · `transit-hour-angle` · `rise-set`
- `example.env-remotesensing`: `ndvi-vegetation` · `evi-formula` · `ndwi-water`
- `example.env-emissions`: `emission-total` · `annual-growth` · `cumulative-sum`
- `example.env-air-dispersion`: `gaussian-plume-centreline` · `dry-depletion` · `street-canyon-box`
- `example.geo-structural`: `strike-dip-conversion` · `stereonet-projection`
- `example.geo-spatial-stats`: `semivariogram` · `spherical-model` · `ordinary-kriging` · `spatial-lag`
- `example.physics-statistical`: `ising-critical-temperature` · `metropolis-detailed-balance`
- `example.physics-qinfo`: `bloch-purity` · `pauli-rotation-unitarity` · `bell-concurrence`
- `example.physics-atomic`: `hydrogen-levels` · `fine-structure-scaling` · `rigid-rotor` · `harmonic-oscillator`
- `example.eng-geotech`: `infinite-slope-fs` · `terzaghi-consolidation` · `darcy-weisbach`
- `example.stats-cleaning`: `mad-outlier-flag` · `median-imputation` · `missingness-rate`
- `example.stats-regression`: `ols-coefficients` · `residual-standard-error` · `r-squared` · `coefficient-p-values`
- `example.stats-power`: `normal-approximation-power` · `sample-size-bisection` · `schoenfeld-events`
- `example.stats-survey`: `hajek-ratio` · `taylor-linearisation` · `design-effect`
- `example.stats-spatial`: `morans-i` · `permutation-null` · `row-standardised-weights`
- `example.math-optimisation`: `quadratic-minimum` · `bisection-root`
- `example.math-quadrature`: `simpson-polynomial` · `poisson-finite-difference`
- `example.math-symbolic`: `gcd-rational-reduction` · `polynomial-derivative` · `polynomial-integral` · `horner`
- `example.data-tabular`: `zscore-standardisation` · `kmeans-convergence` · `silhouette-range`
- `example.data-experiments`: `ema-smoothing` · `early-stopping` · `generalisation-gap`
- `example.data-causal-ml`: `irls-propensity` · `ipw-cate` · `counterfactual-policy`
