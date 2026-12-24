# Changelog

Ergalics Studio 的所有显著变更都记录在此。格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本遵循[语义化版本](https://semver.org/lang/zh-CN/)。

All notable changes to Ergalics Studio are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/), and versioning follows [Semantic Versioning](https://semver.org/lang/zh-CN/).

`1.0.0` 对应 **SDK v1 契约冻结**（提交 `c7b7327`，2026-09-12）。此前均为 v0 实验期，与插件 SDK 迁移指南中的「实验期 v0 → SDK v1」阶段划分一致。

`1.0.0` corresponds to the **SDK v1 contract freeze** (commit `c7b7327`, 2026-09-12). Everything before it belongs to the v0 experimental period, consistent with the "experimental v0 → SDK v1" phase division in the plugin SDK migration guide.

## [Unreleased]

- Rust 接管计算：新增 `TableHandle` / `TensorHandle` 句柄竞技场与 `ColumnView` 零拷贝列视图，16 个原生流水线算子、Rust DAG 执行器（BLAKE3 内容寻址缓存、checkpoint 续跑、取消与节点级错误定位）、按规模分流与显式降级、可校验的 `ExecutionRecord` 哈希链账本，以及 `rayon` 确定性并行。
- Rust 求解器与格式：补齐 AMG、Newton、Newmark-β 与 HHT-α 求解器；FITS、EDF、NetCDF3、mzML 与最小 HDF5 读取器进入 WASM/原生核心，原生宿主另支持 Arrow IPC 与 Parquet。
- 性能与体积门禁：feature 裁剪后 WASM 核心约 233.5 KB gzip，纳入 260 KB gzip 预算；新增端到端 `normalize → OLS` 基准并在 CI 中强制执行。流程工作台显示当前执行后端，支持自动 / 原生 / TS 切换与降级提示。
- 文档：更新 README（中英）、原生核心与 WebGPU 指南、路线图、技术文档 06、Rust 需求文档及本变更日志；修复分屏覆盖层拦截导出菜单点击的问题。
- 科研 I/O：统一科学数据分发器新增 mzML（质谱，base64 + zlib/raw-deflate 解压，谱图/色谱解析）与 NWB 2.x（神经科学，复用 HDF5 并标注 timeseries/units/processing 角色）读取器，支持 magic/扩展名检测与端到端测试。
- 导出闭环：imageViewer 补齐通道直方图 CSV 导出；至此 22 个图表插件全部具备数据导出（21 个 CSV + Figure Studio 矢量，PNG 由统一画布菜单提供）。
- 统一导入契约：为 6 个数据驱动的科研插件（bio-mendel、bio-popgen、geo-carbondating、geo-climograph、geo-pop-pyramid、psych-sdt）接入共享数据 schema，research 插件覆盖率 40% → 51%。
- 复现审计：结果指标新增结构化方法学元数据（适用假设、近似条件、引用出处），随结果指纹与导出 sidecar 流转；方法学变化会改变指纹。
- 文档：roadmap 补入 mzML/NWB/DICOM 与科研 I/O 覆盖口径，修正插件能力缺口文档基线；新增桌面依赖 overrides 的引入原因与移除条件说明。
- 学科科研格式：统一分发器新增六个零依赖读取器——FASTA/FASTQ（碱基组成、GC 含量、Phred+33 质量）、Newick（带引号标签、枝长与拓扑统计）、JCAMP-DX（数字压缩、XFACTOR/YFACTOR、XYDATA/XYPOINTS/PEAKTABLE）、EDF/EDF+（16 位小端样本还原物理单位）、GFF3/GTF（区间表、属性与类型计数）、CIF/mmCIF（`_atom_site` 坐标与晶胞参数），均支持扩展名与文本头/magic 检测。
- 跨插件流水线：新增 `src/core/pipeline/` 纯数据编排核心——可序列化端口/边契约、拓扑与环检测、基于 `ResearchArtifact` 的列角色/最小行数兼容性校验、失败定位到步骤与端口、规范化 SHA-256 重跑指纹、参数扫描，以及两条可执行示例链（清洗→Pearson 检验→散点图→导出；场数据导入→泊松求解→中心剖面→导出）。工作台「流水线」对话框复用共享文件选择器与工作区：`DataFilePickField` 选输入数据、`saveTextArtifact` 将 spec 存入 `runs/` 与产物导出到 `results/` 并刷新侧栏文件资源管理器，`FilePickerPanel` 加载已保存的 JSON 流水线。
- 清单自动检查：新增内置 245 插件的 manifest 审计测试，锁定 tier、benchmark、复现声明、单位、handoff、dataSchema 与格式覆盖的防退化基线（research 106/106 已声明 benchmark 与 reproducible）。
- 文件导入提示：不支持格式的提示列表改为 `allSupportedExtensions`，补齐全部新增科研格式的扩展名。
- 代码清理：科学数据分发器改为单次读取 `File`（消除大文件双读），mzML 每个谱图仅解析一次 `cvParam` 并缓存属性正则，CIF 列索引外提，统一复用单个 UTF-8 `TextDecoder`，流水线 CSV 复用规范 `parseDelimitedColumns`，拓扑排序去 `shift()`；拆分流水线对话框展示组件。

- Rust compute takeover: added a `TableHandle` / `TensorHandle` arena with zero-copy `ColumnView` slices, 16 native pipeline operators, a Rust DAG executor (BLAKE3 content-addressed caching, checkpoint resume, cancellation and node-level error attribution), size-based backend routing with explicit fallback, a verifiable `ExecutionRecord` hash chain, and deterministic `rayon` parallelism.
- Rust solvers and formats: AMG, Newton, Newmark-β and HHT-α solvers; FITS, EDF, NetCDF3, mzML and a minimal HDF5 reader in the WASM/native core, plus Arrow IPC and Parquet in native hosts.
- Performance and size gates: feature-gating brings the WASM core to roughly 233.5 KB gzip under a 260 KB gzip budget; a new end-to-end `normalize → OLS` benchmark is enforced in CI. The Flow workbench shows the active backend and lets users switch between auto, native and TS.
- Docs: refreshed the English and Chinese READMEs, native-core guide, roadmap, technical document 06, Rust requirements and this changelog; fixed the split overlay blocking export-menu clicks.
- Scientific I/O: the unified dispatcher gains mzML (mass spectrometry; base64 + zlib/raw-deflate decoding, spectrum & chromatogram parsing) and NWB 2.x (neuroscience; reuses the HDF5 loader and annotates timeseries/units/processing roles), with magic/extension detection and end-to-end tests.
- Export closure: imageViewer gains channel-histogram CSV export; all 22 chart plugins now export data (21 via CSV + Figure Studio vector paths, PNG via the unified canvas menu).
- Unified import contracts: 6 data-driven research plugins (bio-mendel, bio-popgen, geo-carbondating, geo-climograph, geo-pop-pyramid, psych-sdt) join shared data schemas, lifting research coverage from 40% to 51%.
- Reproducibility: metrics carry structured methodology metadata (assumptions, approximations, references) that flows into the result fingerprint and export sidecar; a method-only change now alters the fingerprint.
- Docs: roadmap now records mzML/NWB/DICOM and scientific I/O coverage; the plugin-gap baseline is refreshed; a desktop dependency-overrides rationale file was added.
- Discipline-specific formats: six zero-dependency readers join the unified dispatcher — FASTA/FASTQ (composition, GC, Phred+33 quality), Newick (quoted labels, branch lengths, topology stats), JCAMP-DX (digit compression, XFACTOR/YFACTOR, XYDATA/XYPOINTS/PEAKTABLE), EDF/EDF+ (16-bit LE decoding into physical units), GFF3/GTF (interval table, attributes, type counts), and CIF/mmCIF (`_atom_site` coordinates and unit cell) — with extension and text/magic detection.
- Cross-plugin pipelines: `src/core/pipeline/` adds a pure-data orchestration core with serializable port/edge specs, topology and cycle validation, `ResearchArtifact` role/min-row compatibility checks, failures located to step + port, deterministic SHA-256 replay fingerprints, parameter sweeps, and two executable reference chains (clean → Pearson test → scatter → export; field import → Poisson solver → center profile → export). The workbench Pipelines dialog reuses the shared file surfaces: `DataFilePickField` binds input data, `saveTextArtifact` stores specs in `runs/` and exports artifacts to `results/` while refreshing the sidebar File Explorer, and `FilePickerPanel` loads saved JSON specs.
- Manifest audit: a new test checks all 245 built-in plugin manifests against unique/valid ids, required fields and a non-regressing baseline for tiers, benchmarks, reproducibility, units, handoff, dataSchema and formats (106/106 research plugins declare benchmarks and reproducibility).
- Import hints: the unsupported-format banner now uses `allSupportedExtensions`, covering all newly added scientific formats.
- Cleanup: the scientific dispatcher reads each `File` once instead of twice, mzML parses `cvParam` once per spectrum with cached attribute regexes, CIF hoists column indices, all text readers share one UTF-8 `TextDecoder`, pipeline CSV delegates to the canonical `parseDelimitedColumns`, and Kahn traversal drops `shift()`.

## [v2.5.0] - 2026-12-22 发布 / Release

- GPU 积木族：积木模式新增独立的「GPU 计算」分类，提供矩阵乘 / FFT / K 均值 / 分箱 / 稀疏矩阵向量乘五个 `gpu.*` 积木，复用已验证的 WebGPU 内核并带 CPU 回退；每个积木提供自动 / 仅 GPU / 仅 CPU 引擎选择器，便于对比性能。
- 逐内核遥测可视化：性能看板新增「内核调用记录」区块，实时显示最近的内核引擎、耗时与内存，让 GPU 加速是否真正生效一目了然。
- h5ad（AnnData）导入：单细胞表达矩阵（含 CSC/CSR 稀疏 `/X`）重建为二维变量，附带 obs/var 轴名与元数据列；`.h5ad` 扩展名接入统一科学数据分发器。

- GPU block family: Block mode gains a dedicated "GPU Compute" category with five `gpu.*` blocks — matrix multiply, FFT, k-means, binning and sparse matrix-vector multiply — reusing the verified WebGPU kernels with CPU fallback. Each block exposes an auto / GPU-only / CPU-only engine selector for comparison.
- Per-kernel telemetry: the performance panel gains a "Kernel Executions" section showing recent kernel engine, duration and memory, making it visible whether GPU acceleration actually engaged.
- h5ad (AnnData) import: single-cell expression matrices (including sparse CSC/CSR `/X`) are reconstructed into a 2-D variable with obs/var axis names and metadata columns; `.h5ad` is wired into the unified scientific data dispatcher.

- L4 验收证据闭环（v2.4.0 后续）：30 张验收卡全部通过。导出对账改为「页面指标 ↔ `ergalics.sidecar/1` ↔ 产物 SHA-256」，并明确记录所用方法；两类浏览器 Worker 内核改用仓库内已提交的内核验证产物，卡片中如实标注未覆盖的运行时。刷新恢复与独立复算排除执行时间类指标，避免把机器快慢当作科学结果。
- 发布门禁：新增 `l4:collect` / `l4:gate` 复现链校验（从证据重算 30 个 ResultRecord 指纹），release workflow 在打标签时先跑 L4 采集、门禁与复现校验，并把证据报告随 Release 发布。
- 错误处理：终端、运行时提示、AI 助手与对话框组各自接入错误边界；结合已有的启动恢复、懒加载分块重试、插件崩溃提示、Worker 重启与 WASM 缺失回退，错误处理状态从 Partial 收束为 Done。

- L4 evidence closed (post-2.4.0): all 30 cards now pass. Export reconciliation binds page metrics to an `ergalics.sidecar/1` payload and the artifact SHA-256, with the method printed in each card. Two Worker-backed kernels use committed kernel-validation artifacts and state that runtime path was not exercised. Refresh replay excludes execution-time metrics so machine speed is never a scientific result.
- Release gate: added `l4:collect` / `l4:gate` reproduction checks that recompute all 30 ResultRecord fingerprints from evidence. The release workflow runs collection, gate and reproduction verification on every tag, and publishes the evidence report with the Release.
- Error handling: the terminal, runtime notice, AI assistant and dialog group now have their own error boundaries. Together with existing boot recovery, lazy-chunk retry, plugin-crash banners, Worker restart and WASM-missing fallback, error handling moves from Partial to Done.

- 学科科研插件矩阵：新增 80 个学科科研插件与共享 spec 工厂，覆盖统计、组学、计量、心理测量、空间与求解器等学科；为每个科研插件补充数值健壮性审计，并文档化四道质量门禁。
- 科研产物契约与跨工具流转：SDK 定义 research artifact 契约，产物可在工具间流转而不只送到 Figure Studio；新增「发送到指定套件」，并在各种结果状态下保持目标稳定；为纯计算插件声明清单并开放交接，保留 Figure Studio 交接后的指标条。
- 共享统计推断内核：新增共享统计推断内核，回归插件给出真实推断结果；每个科研插件配固定种子 bootstrap 区间；解析后的参数与 seed 绑定到每个结果、报告携带所用方法；新增 Cohen's d 置信区间、Welch 检验标注与收敛诊断高亮，独立统计检验进入结果记录。
- 插件科研方法升级：RNA-seq 改为真实差异表达流程，组学富集改为真实计算 p 值，可靠性插件用真实 Weibull 估计，因子分析修正 McDonald's omega，计量经济插件加入 HAC 标准误，诊断检验指标带区间，求解器报告收敛状态，调查与空间插件加入科研级控制，并新增共享时序分析与数据准备参数层。
- 样例数据与数值防护：科研样例数据丰富化并让每个参数真正生效，空状态插件补齐示例数据与图表布局，14 个反应占位外置为自包含数据；新增数值防护工具箱与样例数据再生脚本，插件目录按描述变更重生。
- 可复现性与来源：真实推理 runner 与确定性重跑测试落地，提交要求输入指纹保证来源完整，drift 码本地化并固定粘性表头；运行控制台显示 Python `print()` 输出，导出 Python 用字面量而非 JSON 布尔/空值。
- 界面与主题：主题配置拆分为独立 JSON，13 套主题各自优化氛围与昼夜表现；新增 View Transitions 主题切换动画；设置页重构信息架构，账户与成就拆页、体验与氛围独立成组；关于页函数星图升级为粒子节点 + fat-line 连线的 3D 星云，支持点击通路、标签动画与面板动效。
- 工作台交互：设备无关的自定义 Select 下拉（含 SVG 箭头与原生回退测试），可编辑区间数值字段、样式化复选框、阻尼 2D 画布平移与动画复位；缩放徽标与参数字段间距打磨，横幅与提示浮层保持在模糊遮罩之上。
- 技术债清理：core 分层契约、sci-kernels 与 plugin-sdk 解耦、PDF 动态导入收敛、webR 标量快照、导出 Python 重建数据源、hook 抑制文档化、ESLint 覆盖 scripts、i18n 中英键对齐；清理无用导出、barrel 与残留页面，共享测试延迟 helper。
- 文档：刷新过时文档基线，新增合辑使用指南与索引，修复合辑与排版源路径；记录 vendored 资源与 core 分层契约、科研产物交接与插件能力层、四道科研插件质量门禁；插件目录统计与生成器同步（245 插件 / 235 自动加载 / 10 手动 / 19 学科）。
- 稳定性：修复 codegraph barrel 解析与虚构默认节点、切换节点时残留的 flow 火花、插件切换竞态、NumField 取值；修复孤立结果记录对账、Unicode 导出词干与工作表删除确认，3D 插件改用宿主场景光照；Android 对齐 Capacitor 9 与 Node 24、移除 Capacitor 9 下残留的 Cordova 模块引用；修复 research / code / block 三个 E2E 脚本对当前 UI 的过期选择器与静默通过问题。
- 依赖安全：Windows 与 Linux 安装包通过 overrides 将 semver 升至 7.8.6、glob 升至 14.0.9，关闭 4 个 moderate 级 Dependabot 告警。

- Discipline research plugin matrix: added 80 discipline research plugins with a shared spec factory spanning statistics, omics, econometrics, psychometrics, spatial and solvers; audited numerical robustness for every research plugin and documented the four plugin quality gates.
- Research artifact contract and cross-tool flow: the SDK defines a research artifact contract so artifacts flow between tools rather than only to Figure Studio; added "send to suite" with stable destinations across result states; computation-only plugins declare a manifest and open handoff, keeping the metric strip after Figure Studio handoff.
- Shared statistical inference kernel: added a shared inference kernel, real inferential results for the regression plugin, seeded bootstrap intervals for every research plugin, resolved parameters and seed bound to every result, and methods carried in reports; added Cohen's d confidence intervals, Welch-test labelling and convergence-diagnostic highlighting, with standalone statistical tests published into result records.
- Plugin research-method upgrades: RNA-seq became a real differential-expression workflow, omics enrichment computes real p-values, the reliability plugin uses real Weibull estimation, factor analysis fixes McDonald's omega, the econometrics plugin gains HAC standard errors, diagnostic-test metrics carry intervals, solvers report convergence, survey and spatial plugins gain research-grade controls, and shared time-series analysis and a data-preparation parameter layer were added.
- Sample data and numeric guards: enriched research sample data with every parameter effective, filled empty-state plugins with example data and plot layout, externalised 14 reaction placeholders into self-contained data; added a defensive numeric-guard toolbox and a research-example regeneration script, and regenerated the plugin catalog after description changes.
- Reproducibility and provenance: a real inference runner with a deterministic rerun test, input fingerprints required for provenance completeness, localised drift codes and pinned sticky table headers; the run console shows Python `print()` output and exported Python emits literals instead of JSON booleans/null.
- UI and themes: theme configs split into standalone JSON, with 13 themes each gaining tuned ambience and day/night behaviour; View Transitions theme-switch animation; settings page IA redesign splitting account and achievements into separate pages and grouping experience and ambience; the About-page function graph upgraded to a 3-D nebula of particle nodes and fat-line edges with clickable paths, animated labels and panel motion.
- Workbench interaction: a device-independent custom Select dropdown (with SVG chevron and native-fallback tests), editable range value fields, styled checkbox, damped 2D canvas pan with animated reset; zoom badge and parameter-field spacing polish, with banners and toasts kept above blurred overlays.
- Technical debt: core layering contract, sci-kernels decoupled from plugin-sdk, jsPDF dynamic imports consolidated, webR scalar variables snapshotted, exported Python scripts rebuild data sources, hook suppressions documented, ESLint extended to scripts, zh/en i18n key alignment; dead exports, barrels and leftover pages removed, and a shared deferred helper for async tests.
- Documentation: refreshed stale documentation baseline, added compendium usage guide and index, fixed compendium and typesetting source paths; documented vendored assets and the core layering contract, research-artifact handoff and the plugin capability layer, and the four research-plugin quality gates; plugin catalog synced with the generator (245 plugins / 235 auto-loaded / 10 manual / 19 disciplines).
- Stability: fixed codegraph barrel resolution and fabricated default nodes, stale flow sparks on node switch, plugin-switch race and NumField value read; fixed orphan-record reconciliation, Unicode export stems and sheet-deletion confirmation, and switched 3D plugins to host scene lighting; Android aligned to Capacitor 9 and Node 24 with stale Cordova module references removed; repaired stale selectors and silent-pass handling in the research / code / block E2E scripts against the current UI.
- Dependency security: Windows and Linux installers override semver to 7.8.6 and glob to 14.0.9, closing four moderate Dependabot advisories.

## [v2.4.0] - 2026-12-15 发布 / Release

- 3D 体素渲染科研化（需求清单 022）：新增体素尺寸（一个数字为立方体素，三个数字为逐轴尺寸）与物理单位（m/cm/mm/µm/nm）声明，绘制几何与度量同时按声明缩放；新增等值面方法声明（平滑 = 内核 marching tets 插值 / 直接 = 体素面；本项目未内置经典 15 例 Marching Cubes 表，输出条按实际方法标注）与绝对等值 isoValue（越界时如实报告并给出空表面，而不是静默钳制；取值全相同的常数场无阈值可言，整场视为实体）；新增透明度映射声明（线性 / 平方根 / 对数 / 常数）并进入体素的 alpha 与 CSV；新增度量——实体体素数、体素体积（计数 × 单元体积）、表面积（三角形面积和）与等值面封闭体积（散度定理，开放面恒为 0），单位立方体体数据（3×3×3 全实体 + 尺寸 1/3）的体积误差 < 1e-6、表面积与解析值 6 对拍，非立方体素按 2·(3·3)+4·(3·1.5) = 36 对拍；新增相机方位角 / 仰角 / 视场角 / 距离参数与相机指纹（网格指纹、场指纹与数据指纹一并发布）；体数据 CSV 增列物理坐标、是否在等值面内与不透明度；Figure Studio 导出中间层切片（带阴影场）与等值面投影；同一 payload 只重建一次几何

- Research-grade 3-D voxel rendering (spec 022): the voxel size (one number for a cubic lattice, three for per-axis sizes) and the physical unit (m/cm/mm/µm/nm) are declared and scale both the drawn geometry and the metrics; the isosurface method is declared (smooth = the kernel marching-tets interpolation, direct = voxel faces; the classic 15-case marching-cubes tables are not shipped here and the strip names the method actually used) together with an absolute isoValue (an out-of-range value is reported as-is and yields an empty surface instead of being silently clamped; a constant field has no threshold and counts as fully solid); the opacity map (linear / square root / logarithmic / constant) drives the voxel alpha and the CSV; the measurements are the solid-voxel count, the voxel volume (count × cell volume), the surface area (sum of the triangle areas) and the enclosed volume of the isosurface (divergence theorem, always 0 for an open surface) — a unit cube built from a 3×3×3 solid field with size 1/3 measures a volume error below 1e-6 and matches the analytic area 6, and an anisotropic lattice matches 2·(3·3)+4·(3·1.5) = 36; the camera azimuth / elevation / fov / distance join the strip with a camera fingerprint (plus mesh, field and data fingerprints); the voxel CSV gains the physical coordinates, the membership flag and the opacity; Figure Studio receives the middle slice as a shaded field with the isosurface footprint projected on top; one parameter payload rebuilds the geometry once

- 小提琴图科研化（需求清单 021）：新增带宽规则声明——Silverman（0.9·min(σ, IQR/1.34)·n⁻¹ᐟ⁵）与 Scott（σ·n⁻¹ᐟ⁵，与 SciPy 的定义一致）或手动带宽，全部取值相同时规则退化并回退到数据范围的比例宽度且明确标注；新增截尾规则（不扩展 / 1 个带宽 / 3 个带宽）并发布支撑区间与覆盖质量（3 个带宽时覆盖 > 0.99，不扩展时给出实际覆盖率），密度在十带宽宽网格上的积分与 1 的误差 < 1e-6；新增中位数 / IQR / 样本量标注（分位数改用与箱线图一致的 type-7 规则，故 CSV 中的 q1/q3 由索引分位数修正为插值分位数）；新增组间检验——Mann–Whitney 两两比较（精确分布 / 固定种子蒙特卡洛，Holm 校正，输出 p 与中位数差）或 Kruskal–Wallis 总体检验；新增固定种子的带宽百分位自助区间；CSV 增列带宽、规则、截尾、支撑区间、覆盖质量、均值、标准差与 p 值；Figure Studio 导出按组偏移的核密度轮廓（闭合折线）、IQR 箱与中位数线；密度指纹与数据指纹随图发布

- Research-grade violin plot (spec 021): the bandwidth rule is declared — Silverman (0.9·min(σ, IQR/1.34)·n⁻¹ᐟ⁵), Scott (σ·n⁻¹ᐟ⁵, SciPy's definition) or a manual value; a rule that degenerates (every value identical) falls back to a fraction of the data range and says so; the tail rule (none / one bandwidth / three bandwidths) publishes the support and the covered probability mass (over 0.99 with three bandwidths, the actual coverage without any), and the density integrates to 1 within 1e-6 over a ten-bandwidth grid; the median / IQR / n annotations use the type-7 quantiles shared with the box plot, so the CSV quartiles move from index ranks to interpolated quantiles; the group test is Mann–Whitney over every pair (exact distribution or seeded Monte Carlo, Holm-adjusted, with the median difference) or the Kruskal–Wallis omnibus test; a seeded percentile bootstrap interval of the bandwidth joins the strip; the CSV gains the bandwidth, rule, tail, support, covered mass, mean, SD and p-value; Figure Studio receives the per-group silhouettes as closed polylines plus the IQR box and the median line; the density and data fingerprints ship with the figure

- 矩形树图科研化（需求清单 020）：新增层级定义声明（留空自动识别两列 label,size 与三列 label,parent,size；`path` 读取 A/B/C 路径；列号或列名列表逐层定义）与数值列声明（−1 = 最后一列）；新增层级完整性校验——隐式父节点（仅被写为父节点的节点）计数、父链自闭合（循环引用）按行剔除并计数、零值与负值剔除并计数；布局可选 squarify（Bruls 2000）/ 二分 / 切片切块，三者都按数值比例划分父矩形并发布面积守恒校验（每个父矩形与其子矩形之并的相对误差 ≤ 1e-9，全部通过为 PASS）；新增占比误差（面积占比与数值占比之差的最大值）、最小占比过滤（低于阈值的叶节点不绘制并计数，父矩形仍被填满）与颜色语义（按层级 / 按数值）；矩形表 CSV 逐块给出路径、父路径、层级、数值、占比、位置与面积；Figure Studio 导出浮动矩形面板；树指纹与数据指纹随图发布

- Research-grade treemap (spec 020): the hierarchy is declared (empty = auto-detect `label,size` or `label,parent,size`; `path` reads an A/B/C path; column numbers or names define the levels) together with the value column (−1 = the last one); hierarchy integrity is checked — implicit parents (nodes that only appear as a parent) are counted, a parent chain that closes on itself (a cycle) drops the row and is counted, and zero or negative values are dropped with a census; the layout is squarify (Bruls 2000) / binary / slice-and-dice, all splitting each parent rectangle by value, and publishes the area-conservation check (the relative difference between a parent rectangle and the union of its children stays ≤ 1e-9; PASS when it holds everywhere); a share error (largest |area share − value share|), a minimum-share filter (leaves below it are skipped and counted while the parent still fills its rectangle) and the colour semantics (by depth or by value) are published; the tile CSV reconciles path, parent, depth, value, share, geometry and area; Figure Studio receives the floating-rectangle panel; the tree and data fingerprints ship with the figure

- 时序图科研化（需求清单 019）：第一列声明为时间轴，时间语义可选相对时间 / 时间戳（ISO 字符串按毫秒解析后换算到所选单位）/ 周期标签，单位可选 ms / s / min / h / d；时间质量（乱序、重复、不可读、缺失时间）逐项计数，数据行按时间稳定排序后再绘图；缺失单元按保留缺口 / 线性插值 / 前值保持处理并计数，异常值按 3×IQR 围栏保留计数 / 裁剪 / 剔除；平滑可选移动平均或 Savitzky–Golay（二次局部最小二乘，能精确重现二次曲线），平滑结果用于趋势检验与分解；分解可选经典（中心滑动平均趋势 + 周期相位均值的季节项）或 STL（loess 次序列内层 + 低通 + loess 趋势，季节窗口 7+4×周期、内层 4 轮），两者都满足 y = 趋势 + 季节 + 残差 并在输出条公布恒等式误差；趋势显著性用 Mann–Kendall（并列修正方差 + 连续性校正，p 值与 R 的 Kendall 包一致）与 Sen 斜率（成对斜率中位数）；科学输出条发布 n、时间范围、采样间隔中位数、trendP、slope、残差统计（sd / 极值 / 滞后 1 阶自相关）与序列指纹；CSV 导出时间、原值、平滑值、三分量与缺失/异常标记；Figure Studio 导出时序面板与分解面板；单列文件保留按行号为时间轴的旧行为

- Research-grade time series (spec 019): the first column is the time axis — relative time, a timestamp (ISO strings are parsed as milliseconds and converted to the declared unit) or a period label, in ms / s / min / h / d; the time-quality census counts out-of-order, duplicate, unreadable and missing times, and the rows are stably sorted by time before drawing; missing cells follow the gap / linear-interpolation / hold-last policy with a census, and outliers follow the 3×IQR fences (count, clip or drop); smoothing is a moving average or a Savitzky–Golay filter (quadratic local least squares, exact on a quadratic) and feeds the trend test and the decomposition; the decomposition is classical (centred moving-average trend plus cycle-phase seasonal means) or STL (loess cycle subseries, low-pass, loess trend; seasonal window 7 + 4·period, four inner passes) — both satisfy y = trend + seasonal + residual and publish the identity error; the trend is the Mann–Kendall test (tie-corrected variance with the continuity correction, p-value matching R's Kendall package) with Sen's slope (median of the pairwise slopes); the strip publishes n, the time range, the median cadence, trendP, slope, the residual statistics (sd, extremes, lag-1 autocorrelation) and the series fingerprint; the CSV carries time, value, smoothing, the three components and the missing / outlier flags; Figure Studio receives the trace panel and the decomposition panel; a single-column file keeps the legacy row-index time axis

- 3D 表面图科研化（需求清单 018）：网格来源可选文件或内置解析函数（高斯 / 正弦 / 马鞍 / 涟漪 / 抛物面），并声明分辨率与插值（最近格点 / 双线性 / 三次 Catmull–Rom，重采样到指定边长，缺格点用同模板内最近的有限值替代）；法向可选解析导数或有限差分（解析路线在文件网格上自动退回有限差分并在输出条标注，具体差分的退化格点回退 (0,0,1) 并计数），单位化误差上界与 ‖n‖ 的 min/max/mean 随图发布；高度范围 zMin/zMax/zMean、网格尺寸、坏格点（非有限）与孤立格点（四邻域全缺失）统计；相机方位角 / 仰角 / 视场角 / 距离可调并导出相机指纹（同参数复现同一视角，网格与法向另有指纹）；切片轴 x/y/z 与范围（x/y 物理坐标、z 高度区间）给出格点数、高度范围与逐列/逐行剖面，并可测量任意两个格点的 Δx/Δy/Δz、距离与坡度；网格 CSV 增列法向与切片归属；Figure Studio 导出带阴影的曲面面板与切片剖面面板；重采样与法向复用既有的网格管线

- Research-grade 3-D surface plot (spec 018): the grid source is a file or a built-in analytic function (Gaussian / sine / saddle / ripple / paraboloid) and the resolution plus the interpolation (nearest / bilinear / bicubic Catmull–Rom) are declared — resampling re-reads the grid at the requested side length and fills holes with the nearest finite value of the same stencil; normals come from analytic derivatives or finite differences (the analytic route falls back on a file grid and says so, cells without a usable stencil fall back to (0,0,1) and are counted), and the unit-length bound plus the min/max/mean of ‖n‖ reach the strip; the height range zMin/zMax/zMean, the grid size, the bad (non-finite) cells and the isolated cells (all four neighbours missing) are published; the camera azimuth / elevation / fov / distance are adjustable and export a camera fingerprint (the same parameters reproduce the same view, with separate grid and normal fingerprints); a slice along x/y/z with a range (physical coordinates for x/y, a height range for z) reports the cell count, the height range and a per-line profile, and any two grid nodes can be measured (Δx/Δy/Δz, distance, slope); the mesh CSV gains the normals and the slice membership; Figure Studio receives the shaded surface panel and the slice profile panel; resampling and normals reuse the existing mesh pipeline

- 散点图科研化（需求清单 017）：新增回归诊断——最小二乘或 Theil–Sen 稳健回归（成对斜率中位数、Sen 次序统计量区间），均响应置信带（在 x 均值处最窄、两端变宽），残差表逐行给出拟合值、残差、标准化残差、杠杆、Cook 距离与是否影响点（阈值 4/n，可标注并在科学输出条点名）；相关系数可选 Pearson r / Spearman ρ / Kendall τ_b，带 Fisher z 区间与 p 值（Pearson 与 Spearman 用 t 近似；Kendall 在 n! ≤ 5×10⁴ 时枚举全部排列得到精确 p，否则退回带并列校正方差的正态近似，该方差已与暴力排列方差、精确 p 已与暴力枚举对拍）；新增固定种子的按行（保持配对）百分位自助区间；缺失单元按删除整行 / 补 0 / 补列均值处理并计数（空单元、NA、短横线均视为缺失）；轴单位声明进入坐标轴标题与科学输出条；残差表 CSV 逐行对账；Figure Studio 导出散点 + 置信带 + 拟合线与残差面板；趋势线与置信带改为默认开启

- Research-grade scatter plot (spec 017): regression diagnostics — least squares or Theil–Sen robust regression (median of the pairwise slopes with Sen's order-statistic interval), the mean-response band (narrowest at the mean of x), and a residual table carrying the fitted value, residual, standardized residual, leverage, Cook's distance and the influential flag (4/n threshold, drawn as a ring and named in the strip); the correlation is Pearson r / Spearman ρ / Kendall τ_b with a Fisher-z interval and a p-value (Pearson and Spearman use the t approximation; Kendall enumerates every permutation for n! ≤ 5×10⁴ and otherwise falls back to the normal approximation with the tie-corrected variance — that variance was checked against a brute-force permutation variance and the exact p against a brute-force enumeration); a seeded row-level (pair-preserving) percentile bootstrap interval; missing cells are dropped per row or imputed with 0 / the column mean and counted (blank, NA and dashes all count as missing); declared axis units reach the axis titles and the strip; the residual CSV reconciles row by row; Figure Studio receives the scatter panel with the band and fit plus a residual panel; the trend line and band are now on by default

- 桑基图科研化（需求清单 016）：新增节点 / 边数据契约与问题清单（负流量取绝对值并记录符号、自环剔除、重复边计数、缺失与不可读单元逐行报告、声明的孤立节点计数、超限截断说明）；新增流量守恒校验——既接收又发送流量的节点须满足 |入 − 出| ≤ ε + 舍入误差上界（每条边最多 0.5×10⁻ᵏ，节点上界为其关联边之和，ε 默认 1e-6 可调），不守恒时科学输出条给出 FAIL 与失衡最大的节点并弹一次告警；新增舍入位数参数（0 = 不取整），绘制与校验都用取整后的值，流量表同时记录原值与绘制值；布局可选默认（按流量大小排序）或最少交叉（种子化重心扫描，选择交叉数最少的层序），全图统一比例 ky 使同一流量带两端厚度一致，发布交叉数与布局指纹；CSV 流量表逐边对账（原值 / 绘制值 / 是否绘制 / 备注 / 占比 / 两端节点总量）；Figure Studio 导出节点浮动矩形与流量带边界折线；示例能源流数据修正为守恒（Industry 失衡 4）

- Research-grade Sankey diagram (spec 016): a node/edge data contract with an issue log (a negative flow keeps its magnitude and its sign is recorded, self loops are dropped, duplicates and unreadable or missing cells are reported per line, declared-but-untouched nodes are counted, truncation is stated); mass conservation — a node that both receives and sends flow must satisfy |in − out| ≤ ε plus the rounding bound (each edge contributes at most 0.5×10⁻ᵏ and a node's bound is the sum over its edges; ε defaults to 1e-6 and is adjustable), a violation publishes FAIL with the worst node and raises one warning; a rounding parameter (0 = off) applies to both the drawing and the check while the flow table keeps the raw and the drawn value; the layout is default (magnitude order) or mincross (seeded barycentre sweeps keeping the ordering with the fewest crossings) over a single ky scale so a ribbon is equally thick at both ends, and publishes the crossing count and a layout fingerprint; the CSV reconciles every edge (raw / drawn value, drawn flag, note, share, endpoint totals); Figure Studio exports the node boxes as floating bars plus the ribbon boundaries; the bundled energy-flow sample was corrected to be conserved (Industry was off by 4)

- QQ 图科研化（需求清单 015）：理论分布可选正态 / 指数 / Gamma / Weibull，参数估计可选极大似然或矩估计（指数 / Gamma / Weibull 要求正样本，非正样本明确报告拟合未定义）；检验可选 Shapiro–Francia（固定种子蒙特卡洛 p 值，清单的 Shapiro–Wilk 需要 R 的系数表）/ Anderson–Darling / Kolmogorov–Smirnov；分位数绘制带 y = x 参考线与 delta 方法置信带；科学输出条发布样本量、拟合参数、对数似然、统计量、p 值、效应量（Q–Q 的 r²）、模型指纹与数据指纹；CSV 逐点对账；Figure Studio 导出散点、参考线与置信带

- Research-grade Q–Q plot (spec 015): the theoretical distribution is normal / exponential / gamma / Weibull, fitted by MLE or moments (positive samples only for the latter three, with an explicit undefined fit otherwise); the test is Shapiro–Francia (seeded Monte Carlo p-value; the spec asks for Shapiro–Wilk, whose R coefficient tables are unavailable here), Anderson–Darling or Kolmogorov–Smirnov; the plot carries the y = x reference and a delta-method confidence band; the strip publishes n, the fitted parameters, the log likelihood, the statistic, the p-value, the effect size (Q–Q r²), the model fingerprint and the data fingerprint; the CSV reconciles every point; Figure Studio exports the points, the reference and the band

- 雷达图科研化（需求清单 014）：归一化可选逐轴 / 全局 / 原值；缺失角可选置零（映射到中心）/ 环形插值（含首尾相接）/ 删除该轴；角范围可缩放（整圆到四分之一圆）；半径域 rMin/rMax 校验（下限不小于上限时回退 [0, 1] 并标注）；畸变指数（1 − 多边形面积 / 正 n 边形面积，按系列平均）与每个轴的取值进入科学输出条；CSV 导出预处理后的矩阵；Figure Studio 导出闭合折线

- Research-grade radar chart (spec 014): normalisation is per axis / global / none; missing angles map to the centre, interpolate circularly (including the seam) or drop the axis; the angular scale runs from a full circle down to a quarter; the radial domain rMin/rMax is validated (a low bound not below the high one falls back to [0, 1] and says so); the distortion index (1 − polygon area / regular n-gon area, averaged over the series) and the per-axis values reach the strip; the CSV carries the prepared matrix; Figure Studio exports closed polylines

- 3D 点云科研化（需求清单 013）：在点云查看器上新增相机参数导出（方位角 / 仰角 / 视场角）与相机指纹，同一组参数在球面上复现同一视角；轴切片（x/y/z）与范围统计（点数、极值、均值）随图发布，切片范围可留空表示整个轴向；坐标指纹与源数据指纹使截图与点云同源可核；相机参数越界时钳制并标注

- Research-grade 3-D point cloud (spec 013): the camera parameters (azimuth / elevation / fov) and a camera fingerprint make a view reproducible on the sphere; axis slices (x/y/z) with slab statistics (count, extremes, mean) reach the strip, the range may be left empty for the full axis; the coordinate and source fingerprints tie a screenshot back to the same points; out-of-range camera values are clamped and published

- 点云查看器科研化（需求清单 012）：解析 `x,y[,z]` 与标准 XYZ 分子行（元素 x y z），发布精确三维包围盒（1e-9 级）、点密度、稳健离群点计数（距质心 > 3×中位距离）；抽样策略可选不抽样 / 固定种子随机抽稀 / 体素中心下采样（点数等于占用体素数，与输入顺序无关）；单位（mm/cm/m/µm/nm）与坐标系（笛卡尔/柱/球）为声明并随图记录；体素尺寸非正时回退不抽样并标注；CSV 导出实际绘制的点；Figure Studio 导出 x–y 投影

- Research-grade point cloud viewer (spec 012): parses `x,y[,z]` rows and standard XYZ molecular rows (element x y z) and publishes the exact 3-D bbox, the point density and a robust outlier count (beyond 3× the median distance from the centroid); the sampling strategy is all points / seeded random subsample / voxel-centroid downsample (the count equals the occupied voxels and does not depend on the input order); the unit (mm/cm/m/µm/nm) and coordinate system (Cartesian/cylindrical/spherical) are declared and recorded; a non-positive voxel size falls back to no sampling and says so; the CSV carries the drawn points; Figure Studio exports the x–y projection

- 平行坐标图科研化（需求清单 011）：标准化策略可选 z-score / 最小–最大 / 稳健（中位数与 IQR）/ 不标准化，z-score 后每列均值为 0、标准差为 1；缺失值策略可选删除整行 / 沿该行在相邻已知值间线性插值 / 保留缺口（折线在缺失处断开）；轴顺序按列名或 1 起序号重排并发布指纹；科学输出条发布行数、列数、缺失与剔除计数、常数列、各列均值与标准差、最强两两 Pearson 相关与 |r|>0.7 的对数、标准化方式、轴序指纹、seed 与数据指纹；CSV 导出当前轴序下的标准化表；Figure Studio 折线按轴序绘制

- Research-grade parallel coordinates (spec 011): the standardisation is z-score / min-max / robust (median and IQR) / none, with mean 0 and SD 1 per column after the z-score; missing values are dropped per row, interpolated linearly between the known values of that row, or kept as a gap that breaks the polyline; the axis order comes from names or 1-based indices and publishes a fingerprint; the strip publishes row/column counts, missing and dropped counts, constant columns, per-column means and SDs, the strongest pairwise Pearson correlation and the number of |r| > 0.7 pairs, the standardisation, the axis-order fingerprint, the seed and the data fingerprint; the CSV carries the standardised table in the current axis order; Figure Studio draws the polylines in that order

- 网络图科研化（需求清单 010）：布局算法可选 ForceAtlas2 风格 / Fruchterman–Reingold / 环形，初始位置由 seed 决定，同一组参数与种子逐坐标一致并发布布局指纹；边权可开关（负权在弹簧模型中表现为排斥并计数）；有向图绘制箭头并统计强连通分量；结构指标发布节点/边数、平均与最大度、平均局部聚类系数、弱连通分量数、最大分量、孤立节点数；孤立节点可剔除；边表 CSV 逐边对账；Figure Studio 导出边线段与节点散点

- Research-grade network graph (spec 010): the layout is ForceAtlas2-style / Fruchterman–Reingold / circular with seeded initial positions — the same parameters and seed reproduce the layout coordinate by coordinate and publish a layout fingerprint; edge weights can be switched (a negative weight repels in the spring model and is counted); directed graphs draw arrowheads and report strongly connected components; the strip publishes node/edge counts, average and maximum degree, the average local clustering coefficient, weakly connected components, the largest component and isolated nodes; isolated nodes can be pruned; the edge table exports as CSV; Figure Studio exports the edge segments and node points

- 3D 模型查看器科研化（需求清单 009）：声明模型单位（m/cm/mm/µm/nm）与缩放系数，长度统一换算到米并给出可读单位；网格质量诊断（包围盒、边界边、非流形边、退化三角形、重复顶点与自交，自交按三角形两两检测并设 500 个三角形上限）；距离与三点角度测量按声明单位给出结果；相机方位角/仰角/距离随图发布；科学输出条发布 bbox、顶点/三角形数、网格问题、测量值、相机参数、seed 与文件字节指纹；损坏模型给出错误而不是崩溃

- Research-grade 3-D model viewer (spec 009): the model unit (m/cm/mm/µm/nm) and scale factor are declared and every length is converted to metres with a readable unit; mesh quality diagnostics (bounding box, boundary edges, non-manifold edges, degenerate triangles, duplicate vertices and self-intersections — pairwise triangle tests capped at 500 triangles); distance and three-point angle measurements report in the declared unit; the camera azimuth/elevation/distance travel with the figure; the strip publishes the bbox, vertex/triangle counts, mesh issues, the measurement, the camera parameters, the seed and a file fingerprint; damaged models report an error instead of crashing

- 图像查看器科研化（需求清单 008）：不依赖 DOM 直接解析栅格头部（PNG IHDR / JPEG SOFn / GIF / BMP / WebP），得到尺寸、位深、通道数与色彩空间；读取文件自带的物理标定（PNG pHYs、JPEG EXIF XResolution 与 ResolutionUnit）并计算物理尺寸，标尺按 1-2-5 选整齐长度、可手动指定；通道拆分与 256 分箱直方图在解码后统计（画布受限尺寸，避免大图开销）；科学输出条发布尺寸、位深、通道、色彩空间、有效 µm/px、物理尺寸、标尺、EXIF 方向、通道统计与文件字节指纹；损坏文件与无解算器的环境保留头部读取结果并如实降级

- Research-grade image viewer (spec 008): the raster header is parsed without a DOM (PNG IHDR / JPEG SOFn / GIF / BMP / WebP) for dimensions, bit depth, channels and colour space; the physical calibration a file carries (PNG pHYs, JPEG EXIF XResolution and ResolutionUnit) gives the physical size, and the scale bar picks a 1-2-5 length (or a manual one); channel splitting and a 256-bin histogram are measured after decoding on a bounded preview canvas; the strip publishes the dimensions, bit depth, channels, colour space, effective µm/px, physical size, scale bar, EXIF orientation, channel statistics and a byte fingerprint; damaged files and decoder-less environments keep the header reading and degrade honestly

- 直方图科研化（需求清单 007）：分箱规则可选 Sturges / Freedman–Diaconis / Scott / 手动（FD 在零 IQR 时回退 Sturges 并标注），归一化可选计数 / 概率 / 密度（概率之和为 1、密度面积 Σ 密度·箱宽 为 1）；KDE 叠加支持手动或 Silverman 带宽；离群点策略可选保留 / 裁剪到远外侧围栏（Q1−3IQR、Q3+3IQR）/ 剔除，并统计数量；正态性检验发布 Shapiro–Francia W′ 与固定种子的蒙特卡洛 p 值（清单的 Shapiro–Wilk 需要 R 的系数表，本机没有，改动在说明中如实标注）；科学输出条发布分箱数/箱宽/边界、带宽、离群数、正态性、seed 与数据指纹；CSV 逐箱对账；Figure Studio 导出柱与 KDE 曲线

- Research-grade histogram (spec 007): the bin rule is Sturges / Freedman–Diaconis / Scott / manual (FD falls back to Sturges for zero-IQR data and says so) and the normalisation is count / probability / density (probabilities sum to 1, the density area Σ density·width equals 1); the KDE overlay takes a manual or Silverman bandwidth; outliers are kept, clipped to the far-out fences (Q1−3IQR, Q3+3IQR) or excluded, and counted; normality publishes the Shapiro–Francia W′ with a seeded Monte Carlo p-value (the spec asks for Shapiro–Wilk, whose R coefficient tables are unavailable here — the substitution is documented); the strip publishes the bin count/width/edges, bandwidth, outlier count, normality, seed and data fingerprint; the CSV reconciles every bin; Figure Studio exports the bars and the KDE curve

- 热力图科研化（需求清单 006）：插值可选最近格点 / 双线性 / 三次（Catmull–Rom，只影响像素外观），色标可选 viridis / plasma / inferno / magma / 灰度并声明裁剪上下限；缺失格点（null / NA / NaN）保留、按灰色绘制并计数，极值、均值、梯度模长与裁剪计数进入科学输出条；行列可选平均连接聚类重排（超过 200 行 / 列时跳过）；矩阵 CSV 逐元素对账；Figure Studio 以带色标的矢量场导出

- Research-grade heatmap (spec 006): interpolation is nearest cell / bilinear / cubic (Catmull–Rom, pixels only), the colour scale is viridis / plasma / inferno / magma / gray with explicit clip bounds; missing cells (null / NA / NaN) are kept, drawn in grey and counted, and the extrema, mean, gradient magnitude and clipping counts reach the science strip; rows and columns can be reordered by average-linkage clustering (skipped beyond 200); the matrix CSV reconciles every cell; Figure Studio exports the vector field with its colour bar

- 误差带图科研化（需求清单 005）：误差类型可选标准差 / 标准误 / 置信区间 / 预测区间，方法可选解析法或自助法（对区间端点重抽样取分位数，重采样次数小于 2 时回退解析法并计数）；重复的 x 视为重复观测，逐点计算带宽，样本量标注在图下（带宽随 n 变化，SE ∝ 1/√n）；科学输出条发布带宽范围、实际覆盖率与名义 1 − α 的差、样本量、模型、seed 与数据指纹；CSV 逐点对账；Figure Studio 以中心线和上下虚线导出（不导出半透明填充）

- Research-grade error band (spec 005): the error kind is SD / SE / confidence / prediction and the method analytic or bootstrap (resampling the endpoints and taking percentiles; fewer than two resamples fall back to the analytic rule and are counted); repeated x values are repeated observations, the band is computed per x and the sample size is annotated (the width follows n, SE ∝ 1/√n); the science strip publishes the band range, the observed coverage against the nominal 1 − α, the sample sizes, the model, the seed and the data fingerprint; the CSV reconciles every point; Figure Studio exports the centre line and the two bounds as dashed lines (no translucent fill)

- 等值线图科研化（需求清单 004）：Marching Squares 追踪，边上等值点的定位可选线性 / 三次 Hermite / 最近节点；等值阈值可以是数量或逗号分隔的显式列表，超出数据范围的阈值只计数不绘制；网格合法性校验（矩形、缺行 / 非数值拒绝、NaN 格点计为缺失、可选的 x / y 坐标数组与规则性判定）；缺失格点可中断等值线或按其余角点补齐；闭合 / 开放等值线分量数、线段数与折线总长纳入科学输出条；极值标记与 argmin / argmax 坐标；网格 CSV 逐节点对账；Figure Studio 面板同时导出标量场与矢量等值线（每个分量一条折线，第 0 行在顶部）

- Research-grade contour plot (spec 004): marching-squares tracing with a linear / cubic-Hermite / nearest-node crossing rule; levels come from a count or an explicit comma-separated list, and levels outside the data range are reported but not drawn; grid validation (rectangular, ragged or non-numeric rejected, NaN nodes counted as missing, optional x / y coordinate arrays and a regularity report); missing cells either cut the contour or are filled from the remaining corners; closed / open contour components, segment count and total polyline length reach the science strip; extremum markers with argmin / argmax coordinates; a node-by-node grid CSV; the Figure Studio panel exports the field together with the vector contours (one polyline per component, row 0 at the top)

- 气泡图科研化（需求清单 003）：尺寸映射成为显式模型——默认面积 ∝ 数值（半径 ∝ 数值会夸大差异，保留为可选项并标注），刻度可选线性 / 平方根 / 对数；零与负尺寸（以及对数刻度上的非正值）按行计数且不再被静默截断；颜色语义可选连续数值 / 分类 / 单色，并绘制对应的色带或分类图例；重叠对数与完全被遮挡的气泡数在固定的 600×600 参考帧中统计（与窗口大小无关，重跑一致）；抖动位移由 seed 逐气泡复现；可标注行号或尺寸值，悬停通过 `pointermove` 命中测试给出该气泡的数据（与 CSV 同源）；科学输出条发布点数、尺寸范围、映射模型、重叠与遮挡、图例与数据指纹；CSV 逐行对账（含未绘制的行与原因）；Figure Studio 面板用闭合折线画出真实半径的圆

- Research-grade bubble chart (spec 003): the size mapping is an explicit model — area ∝ value by default (a radius-linear mapping exaggerates differences and stays available as an option, flagged in the strip), with linear / square-root / log scales; zero and negative sizes (and non-positive ones on a log scale) are counted per row instead of being silently clamped; colour semantics are continuous, categorical or solid with the matching ramp or swatch legend; intersecting pairs and fully occluded bubbles are measured in a fixed 600 × 600 reference frame (independent of the window size, identical on a rerun); the seeded jitter is reproducible bubble by bubble; rows can carry an inline label and hovering reports the same record the CSV exports; the science strip publishes the point count, the size range, the mapping model, overlap and occlusion, the legend and the data fingerprint; the CSV reconciles every source row including the ones not drawn and why; the Figure Studio panel draws true-radius circles as closed outlines

- 箱线图科研化（需求清单 002）：四分位算法可选（type-7 / Tukey 折点 / 最近秩），须线规则可选（1.5·IQR / 最小–最大 / 第 10 与 90 百分位），离群点围栏可选 1.5·IQR 或 3·IQR；组间检验可选 Kruskal–Wallis 或相对首组的 Mann–Whitney（能枚举时给出精确 p 值，否则用正态近似或固定种子的置换，Holm 校正后以星号标注）；非数值单元格按组计数并剔除，图面标注样本量与缺失数；科学输出条发布各组的四分位、须线端点、离群点数、n、检验 p 值、规则、seed 与源数据指纹；Figure Studio 面板按插件自身的四分位与须线规则导出；箱线表 CSV 的列改为 `whiskerLow` / `whiskerHigh`（原 `min` / `max`）并追加 IQR、离群点数、缺失数、均值、规则与检验列

- Research-grade box plot (spec 002): selectable quartile algorithm (type 7 / Tukey hinges / nearest rank), whisker rule (1.5·IQR / min–max / 10th & 90th percentile) and outlier fence (1.5·IQR or 3·IQR); the group test is Kruskal–Wallis or Mann–Whitney against the first group (exact p-values where the splits can be enumerated, otherwise a normal approximation or seeded permutations), Holm-adjusted and drawn as stars; non-numeric cells are counted per group and excluded, with n and the missing count annotated on the chart; the science strip publishes each group's quartiles, whisker ends, outlier count, n, the test p-values, the rules, the seed and the data fingerprint; the Figure Studio panel follows the plugin's own quartile and whisker rules; the box-table CSV renames `min` / `max` to `whiskerLow` / `whiskerHigh` and appends IQR, outlier count, missing count, mean, rule and test columns

- 柱状图科研化（需求清单 001）：多系列表格与重复行按标签聚合（求和 / 均值 / 中位数），重复行给出 SD / SE / 置信区间误差棒（中位数区间用固定种子的自助法）；相对参照分类的 Welch t 检验经 Holm 校正后以星号标注；系列可并排或堆叠，原始数据行可叠加在柱上以便逐行对账；科学输出条发布每根柱的 value / low / high / n、模型设置、p 值与源数据指纹，CSV 导出与图面逐行一致；`PlotSpec` 的柱新增可选基线 `y0`，堆叠柱可在 Figure Studio 中如实还原

- Research-grade bar chart (spec 001): multi-series tables and repeated rows are aggregated per label (sum / mean / median), replicates give SD / SE / confidence-interval whiskers (seeded bootstrap for medians), Welch t-tests against the reference category are Holm-adjusted and drawn as significance stars, series can be grouped or stacked with the source rows overlaid for row-by-row reconciliation; the science strip publishes value / low / high / n per bar, the model settings, p-values and the data fingerprint, the CSV matches the plotted bars row by row, and `PlotSpec` bars gain an optional `y0` baseline so stacked bars survive the Figure Studio vector export

- v2.5 统一内核协议：Python、R、WASM、GPU 与 Julia 运行时共用 KernelAdapter 协议与 Jupyter 风格消息信封；Notebook 单元、代码编辑器、终端与 Agent 工具统一经适配器执行；逐单元内核选择器按任务推荐运行时，Arrow 表与平台量值可直接跨内核传递；浏览器内 Julia 不可用时降级为外部 runner

- v2.5 unified kernel protocol: Python, R, WASM, GPU and Julia runtimes share a KernelAdapter protocol with Jupyter-style message envelopes; notebook cells, the code editor, terminal and agent tools execute through adapters; a per-cell selector recommends runtimes and Arrow tables / Quantity values cross kernels without manual export; Julia falls back to an external runner where browser WASM is not viable

- v2.5 计算审计加固：结果指纹升级为 SHA-256 canonical 哈希并形成 Merkle 式父指纹链，篡改历史可在断裂点定位，旧记录保持只读兼容；Ed25519 会话签名与公钥指纹随 supplement 和复现包导出，导入即验证链与签名；可一键导出含步骤校验、内核版本、参数、seed 与复现指引的自包含 HTML 审计报告

- v2.5 audit hardening: result fingerprints become SHA-256 canonical digests in a Merkle-style parent chain that pinpoints tampered history while legacy records stay readable; Ed25519 session signatures and public-key fingerprints travel with supplements and reproducibility bundles for independent verification; self-contained HTML audit reports include step validation, kernel versions, parameters, seeds and reproduction guidance

- v2.6 Agent 科研编排：科研意图先生成可预览的步骤 DAG，确认后执行并支持暂停、继续、中止、人工接管与失败重试；扫描、收敛与报告步骤委托既有管线，同一设计的 Agent 扫描与手工 Sweep Studio 得到可比对的结果指纹；计划持久化到 `.agent-plan.json` 可跨会话续跑，并随 supplement 包导出且受完整性校验保护

- v2.6 agentic research orchestration: research intents produce a previewable step DAG with confirm, pause, resume, abort, manual takeover and bounded retries; sweep, convergence and report steps delegate to existing pipelines, and an Agent sweep shares comparable result fingerprints with an equivalent manual Sweep Studio run; plans persist in `.agent-plan.json` for cross-session continuation and are exported inside supplements under integrity protection

- v2.6 领域提示词包：系统提示拆为基础准则与声明式领域包，按当前插件学科注入结构、流体、化学、环境与材料的单位约定、典型流程和常见陷阱；用户可在 `.prompt-pack.json` 自定义包，市场包走 Ed25519 验签，多包冲突按优先级解析并显式提示

- v2.6 domain prompt packs: the system prompt combines fixed base rules with declarative packs injected from the active plugin discipline (structures, fluids, chemistry, environment and materials) covering units, workflows and pitfalls; users can author `.prompt-pack.json` packs, marketplace packs are Ed25519-verified, and overlapping packs resolve by priority with visible conflict notices

- v2.6 单文件交换与只读评审：`.ergalics` 单文件归档工作区、插件清单、Notebook、结果快照、审计链与复现锁文件，一键导入导出并校验完整性；小包可生成 URL 片段分享，大包走文件导出；评审包以只读方式打开，按 KernelAdapter 重放计算并比对指纹，批注附着在单元与图表并可随包导出

- v2.6 single-file exchange and review: `.ergalics` archives the workspace, plugin inventory, notebook, result snapshots, audit chain and reproducibility lock with one-click import/export and full integrity verification; small packages produce URL-fragment links while larger ones use file export; review packages open read-only, replay cells through KernelAdapter with fingerprint comparison, and export annotations attached to cells and figures

- LaTeX 编辑器可插入项目工作区里已有的图片：双栏文件选择器同时列出 Figure Studio 图表与工作区图片，图片以 `\includegraphics{\detokenize{路径}}` 插入；实时预览与 PDF 导出会解析这些图片，工作区保存保留原始路径，SVG 在嵌入前经过净化

- LaTeX editor can insert images already stored in the project workspace: a two-column picker lists Figure Studio sheets alongside workspace image files, inserts them as `\includegraphics{\detokenize{path}}`, and resolves them in the live preview and PDF export while preserving workspace paths on save; SVGs are sanitized before inlining

- 可视化插件接入 Figure Studio：散点、时间序列、直方图、柱状图、热力图、等值线图、误差带图、QQ 图、箱线图、小提琴图、气泡图、平行坐标、矩形树图与网络图均提供“发送到 Figure Studio”动作，发送由当前数据生成的矢量 `PlotSpec`；无法矢量还原的编码（气泡尺寸、误差带填充、树图嵌套布局等）在图注中明确标注；出版统计图适配器下沉至插件 SDK 供页面与插件共用

- Visualisation plugins wired into Figure Studio: scatter, time series, histogram, bar chart, heatmap, contour, error band, Q–Q, box plot, violin plot, bubble chart, parallel coordinates, treemap and network graph now expose “Send to Figure Studio” with a vector `PlotSpec` built from current data; encodings that cannot be reproduced as vectors (bubble size, error-band fill, treemap nesting, and similar) are disclosed in the bilingual caption; publication chart adapters moved into the plugin SDK for shared use by workbench pages and plugins

- v2.4 完成：新增 RK4 流线积分（自动撒种 / 点击撒种 / 沿程速度着色，二维画布与三维 GPU 线几何均可显示）、可拖动的场量切片与等值面/体渲染图层开关、二维云图点击拾取、帧相机绑定、WebCodecs H.264/MP4 与 GIF 回退的动画导出，以及接入 Figure Studio 的箱线/小提琴/QQ/误差棒/双 Y 轴/回归置信带/密度等高线图族

- v2.4 complete: RK4 streamline integration with uniform and click seeding plus speed colouring on both the 2-D canvas and a 3-D GPU line geometry; draggable field slice with isosurface/volume layer switches; click-to-probe on 2-D contours; frame-bound cameras; WebCodecs H.264/MP4 export with GIF fallback; and a publication chart family (box, violin, Q–Q, error bars, dual axis, regression bands, density contours) wired into Figure Studio

- v2.4 R2.1 帧序列管线：热求解器的压缩历史场可展开为逐帧场快照，支持按区间与步长选取子帧，并为预览提供有界的 LRU 帧缓存；后处理页新增帧轨道与当前帧云图预览

- v2.4 R2.1 frame pipeline: packed solver history expands into per-frame field snapshots with inclusive range/stride selection and a bounded LRU cache; the post-processing page gains a scrub track and per-frame contour preview

- v2.4 R1.3 数据探针：工程后处理面板支持指定坐标的单点取值、沿两点路径的距离—场量剖面，以及瞬态算例固定点的时序曲线；剖面与时序图可直接送往 Figure Studio，并复用字段单位标注

- v2.4 R1.3 field probe: the engineering post-processing panel reads all fields at a coordinate, extracts distance-vs-field profiles along a two-point path and plots fixed-point histories for transient studies; profiles and histories go straight to Figure Studio with field units preserved

- 修复 DXF 网格查看器的三角化错误：带孔轮廓改用可靠的 earcut 剖分，单元与面积统计恢复正确，孔内不再生成伪三角形

- Fix DXF mesh triangulation: contours with holes now use a robust earcut decomposition, restoring correct element counts and areas and removing spurious triangles inside holes

- 工程示例数据外置：CAD/FEM 示例文件移至 `examples/data/cad/`，由构建期静态加载，不再内联在源码生成器中

- Externalize engineering examples: CAD/FEM sample files now live under `examples/data/cad/` and are loaded as build-time assets instead of being generated inline

- v2.7 工作流修复：为 monaco-vim 的旧版 Monaco 导入路径增加精确别名，恢复被 Vite 8 / Rolldown 解析失败阻断的网页构建与全部打包工作流

- v2.7 workflow fix: add an exact alias for monaco-vim's legacy Monaco import path, restoring the web build and all packaging workflows blocked by Vite 8 / Rolldown resolution

- v2.8 R2–R6：FEM 求解核心与结果落链（面板与 `studio.invoke` 共用 ResultRecord 路径）；三内核同名 `studio.invoke` / `listTools` / `artifact` API、补全与量纲快速修复、按项目授权；类型化交接队列与「发送到…」菜单、统一 Activity 状态流、结果血缘图（展开层数 / 时间刷选 / 重放 / SVG 导出）

- v2.8 R2–R6: FEM core with shared result recording for panel and `studio.invoke`; consistent `studio.invoke` / `listTools` / `artifact` across kernels with completion, unit quick fixes and per-project authorization; typed handoff queue with send-to menu, unified activity states and result lineage with depth, time filter, replay and SVG export

- v2.8 R1.1：统一能力注册表落地——套件 UI、Agent 工具与插件交接声明共用一张 descriptor 表；工具注册表成为 `invoke` 视图，插件 manifest 新增并校验 `accepts` / `emits`

- v2.8 R1.1: unified capability registry — suite UI, agent tools and plugin handoff declarations share one descriptor table; the tool registry becomes an `invoke` view and plugin manifests gain validated `accepts` / `emits` fields

- 工作台打磨 v2.7：全局搜索支持正则捕获组替换、保留大小写、冲突保护与跨文件一步撤销，并新增 glob 过滤与结果跳行高亮

- Workbench polish v2.7: workspace search gains regex capture-group replacement, case preservation, dirty-buffer conflict protection and one-step undo across files, plus glob filters and result jump with line highlighting

- 版本交互：Git 变更树可直接打开 Monaco diff（工作区 / 暂存 / 提交间，双栏或内联），编辑器行号栏显示变更色条并支持 hunk 暂存、撤销与导航；新增计算时间线侧栏显示指纹校验状态

- Version interaction: Git change tree opens an embedded Monaco diff (working tree / index / commit pairs, side-by-side or inline); editor gutter shows change markers with hunk stage, revert and navigation; a compute timeline sidebar shows fingerprint verification state

- 编辑器：minimap / sticky scroll / 括号配对着色可配置；新增 Python / R / JavaScript 工作区符号索引、跨文件跳转定义与签名悬停

- Editor: configurable minimap, sticky scroll and bracket pair colorization; a Python / R / JavaScript workspace symbol index with cross-file go-to-definition and signature hover

- 键盘体系：快捷键可自定义并持久化，支持冲突提示与 JSON 导入导出；命令面板支持 `>` / `@` / `:` 前缀与最近使用置顶；Vim 模式按需加载且默认关闭

- Keyboard: customizable persisted shortcuts with conflict detection and JSON import/export; command palette prefixes `>` / `@` / `:` with recently-used commands on top; lazily loaded Vim mode, off by default

- 空间与通知：双栏编辑器（布局随项目会话持久化）、标签固定与面包屑、文件树目录拖入冲突处理；新增通知中心与外部变更感知

- Layout and notifications: split editor panes persisted per project, pinned tabs, breadcrumbs and folder-drop conflict handling; notification center and external-change awareness

- 终端：缓冲区搜索与命中跳转、复制最近输出、清空与纵向分屏

- Terminal: buffer search with match navigation, copy-last-output, clear and a vertical split pane

## [v2.3.0] - 2026-12-11 发布 / Release

- 画布分屏：把标签或资源管理器文件拖到画布左右边缘即可分屏，两个编辑组各有独立标签与前台文件，分隔条可自由拖动（8%–92%），布局随项目会话恢复；拖入时显示放置提示动画

- Canvas split: drag a tab or an explorer file to the left/right edge of the canvas to split; the two groups keep independent tabs and active files, the sash moves freely (8%–92%) and the layout persists per project, with a drop hint animation

- 顶栏命令中心：搜索框与结果列表合一为可形变的悬浮下拉，Ctrl/Cmd+K 随时唤起，支持 `>` / `@` / `:` 前缀与最近使用置顶

- Command center: the trigger and result list merge into one morphing floating dropdown (Ctrl/Cmd+K), with `>` / `@` / `:` prefixes and recently used commands on top

- 移除旧的双栏编辑器分屏（SplitWorkspace）及其命令、会话字段与样式；插件画布为单实例，分屏期间拒绝打开并给出提示

- Removed the legacy split editor workspace with its commands, session fields and styles; the plugin canvas is a single instance, so opening it during a split is refused with a toast

## [v2.2.0] - 2026-12-08 发布 / Release

- 工具箱：新增进制转换器（BigInt 精确的 2–36 进制互转、位分隔、位长与有效位显示）、元素周期表（18 列标准布局 + 镧系 / 锕系条带、按符号 / 名称 / 原子序数搜索、分类图例与点击详情弹卡）与世界时钟（20 时区实时对时、UTC 偏移与相对本地时差）三个快速计算工具

- Toolbox: three new quick tools — Base Converter (exact BigInt radix conversion across bases 2–36 with digit grouping, bit length and significant-digit display), Periodic Table (standard 18-column layout with the lanthanide / actinide strip, symbol / name / atomic-number search, category legend and click-to-inspect detail cards) and World Clock (live time across 20 zones with UTC offsets and time differences vs. the local zone)

- 物理内核升级：新增 Tet10 / Hex20 二阶单元与单元类型注册表，四阶求积与 3×3×3 高斯积分；3D 全拉格朗日几何非线性 + J2 弹塑性合并求解；面元随动法向压力、远程力 / 点质量与热-力耦合载荷

- Physics kernel upgrade: second-order Tet10 / Hex20 elements with an element-type registry, fourth-order tetrahedral and 3×3×3 hexahedral quadrature; merged 3-D total-Lagrangian geometric nonlinearity with J2 elastoplasticity; face-normal pressure, remote force / point mass and thermal-structural loads

- 求解链增强：结构 HHT-α 瞬态 + 逐步 Newton 非线性迭代与自适应步长；SA-AMG 代数多重网格预条件（非结构网格迭代数不随规模增长）；worker-pool 并行组装与 GPU / WASM 优先的混合求解回退

- Solver chain: structural HHT-α transient with per-step Newton iteration and adaptive time stepping; SA-AMG algebraic multigrid preconditioning with grid-independent iteration counts on unstructured meshes; worker-pool parallel assembly with GPU / WASM-first hybrid solving and CPU fallback

- 平台能力：预应力模态与热-结构耦合步骤依赖图、参数化 DOE 并排云图 / 响应曲线族 / Pareto 前沿、网格收敛性研究与自包含 HTML 验证报告

- Platform: prestressed-modal and thermal-structural step dependency graphs, DOE side-by-side field comparison with response-curve families and Pareto fronts, mesh-convergence studies and a self-contained HTML verification report

- 生态：Gmsh 3D 体网格集成（用户自装外部 runner，不随包分发 GPL 二进制）

- Ecosystem: Gmsh 3D volume meshing through a user-installed external runner (no GPL binary bundled)

- AI Agent 与数据编辑：助手升级为具备工具调用的 Agent（支持图像输入），新增 Agent 工作台页面与侧边栏入口、按工具粒度的能力开关；插件获得声明式数据契约（JSON Schema ↔ Zod v4）与在线数据编辑器，Agent 可感知 schema 直接读写宿主数据文件

- AI agent and data editing: the assistant becomes a tool-calling agent with image input, gaining a dedicated Agent workspace page and sidebar entry plus per-tool capability switches; plugins adopt declarative data contracts (JSON Schema ↔ Zod v4) and an online data editor, letting the agent read and write host data files with schema awareness

- 工作台体验：触控键盘的弹出 / 收起动画与终端窗口统一，活动栏键盘按钮随钉住状态点亮；LaTeX 与报告预览的缩放布局修复（消除双滚动条与偏移）；科研启动器下拉不再混入工具箱条目；交互元素可访问名称覆盖率达到 100%

- Workbench polish: the touch keypad's open / close animations now match the terminal window and its activity-bar button lights up while pinned; fixed the LaTeX / report preview zoom layout (no more double scrollbars or offset); the research launcher dropdown no longer mixes in toolbox entries; interactive elements now reach 100% accessible-name coverage

- 工程：CI 体系重构——共享 `setup-web-build` composite action 收拢 10 处重复样板，release 通过 `workflow_call` 复用 android / linux / windows 打包流程（单一事实来源），PR 不再触发平台打包，e2e 冒烟测试复用 verify 构建产物

- Engineering: CI overhaul — a shared `setup-web-build` composite action replaces 10 duplicated setup blocks, the release workflow reuses the android / linux / windows packaging workflows via `workflow_call` (single source of truth), pull requests no longer trigger platform packaging, and the e2e smoke job consumes the verify build artifact instead of rebuilding

## [v2.1.0] - 2026-11-09 发布 / Release

- LaTeX 手稿工作流：稿件导出为按期刊模板排版的 PDF（双栏 / 单栏、标题与摘要跨栏、模板字号与行距），嵌入 CJK 字体，图表以 300 DPI 栅格化后写入 PDF；工作区 `.tex` / `.pdf` 文件随稿件命名，改名时同步重命名，从文件管理器打开时定位到原稿件

- LaTeX manuscript workflow: manuscripts export to template-aware PDFs (two- / single-column, full-width title and abstract, per-template type scale and leading) with embedded CJK fonts and 300 DPI rasterized figures; workspace `.tex` / `.pdf` files follow the manuscript name, rename together, and resolve back to the same manuscript when opened from the file explorer

- 协作笔记本与分析图表新增内置 PDF 导出与保存；LaTeX 预览支持缩放控制，稿件图表与实时预览保持一致

- Collaboration notebooks and analysis charts gain built-in PDF export and saving; the LaTeX preview gains zoom controls and exported figures now match the live preview

- 工作台体验：全屏 1080P 导出、全屏下右侧面板悬浮、画布标签拖拽重排、外部文件拖入导入、代码模式会话绑定工作区文件、工作区骨架种子（增量写入且不覆盖用户文件）、30 秒首秀引导与数据分析 / 写作引导

- Workbench experience: 1080P full-screen export, a floating right panel while full-screen, drag-to-reorder canvas tabs, external-file drag-and-drop import, code-mode sessions bound to workspace files, incremental workspace skeleton seeding that never overwrites user files, plus a 30-second first-run tour and guided data-analysis / writing flows

- Git 面板升级为 VSCode 风格布局，支持暂存 / 取消暂存、按 URL 克隆仓库和 Git 身份验证

- The Git panel adopts a VSCode-style layout with stage / unstage, clone-by-URL and Git identity authentication

- 新增体验与氛围系统（经验值、徽章、音效与环境音乐）、用户资料卡、强制横屏适配与数据文件重命名同步

- Added the experience and ambience system (XP, badges, sound effects and ambient music), a user profile card, forced-landscape adaptation and data-file rename synchronisation

## [v2.0.0] - 2026-10-13 正式发布 / Official release

- 工作台模块化外壳：左侧活动栏在文件 / Git / 插件三个视图间切换（侧栏可调宽、可收起），中央标签区让插件画布、文件预览、按文件分派的编辑器与内嵌科研工具以标签页共存

- Modular workbench shell: the left activity bar switches among the File / Git / Plugins views (the sidebar is resizable and collapsible), and the central tab area lets plugin canvases, file previews, per-file editors, and embedded research tools coexist as tabs

- 新增第 20 个科研工具「文件资源管理器」：经免 Git 的 VFS 浏览项目工作区，文本预览与下载，附标准项目骨架目录指南；科研工具默认以 ToolShell 嵌入工作台中央区打开

- Added the 20th research tool "File Explorer": browse the project workspace through a Git-free VFS, with text preview and download, plus a directory guide for the standard project skeleton; research tools now open by default embedded via ToolShell in the workbench central area

- 新增工作区文件系统（`src/core/vfs`，LightningFS / IndexedDB 存储）与 Git 适配器（`src/core/git`，自动提交）

- Added a workspace file system (`src/core/vfs`, LightningFS / IndexedDB storage) and a Git adapter (`src/core/git`, auto commit)

- 流程图与积木程序持久化为工作区文件 `.flow.json` / `.block.json`，旧的 `blockGraph` 项目字段兼容读取

- Flowcharts and block programs are persisted as workspace files `.flow.json` / `.block.json`, with backward-compatible reading of the legacy `blockGraph` project field

- 画布级统一「导出」菜单（PNG 下载 / 存工作区 `figures/`，3D 场景透明背景），取代各插件独立的快照按钮；数据级 CSV 导出改为插件自声明的 `exportCsv` 动作

- A unified canvas-level "Export" menu (PNG download / save to workspace `figures/`, transparent background for 3D scenes) replaces the per-plugin snapshot buttons; data-level CSV export moves to the plugin-declared `exportCsv` action

- 顶栏重构：项目名下拉集中最近项目与新建 / 打开 / 导出日志等动作，数据簇带项目文件数徽标，科研启动器支持最近使用 / 学科分组 / 搜索过滤，全局图标簇窄屏折叠进 ⋯ 溢出菜单；新增命令面板（Ctrl+K）与快捷键帮助

- Top bar rework: the project name dropdown concentrates recent projects and actions such as New / Open / Export Log, the data cluster carries a project file count badge, the research launcher supports recent use / discipline grouping / search filtering, and the global icon cluster collapses into the ⋯ overflow menu on narrow screens; adds a command palette (Ctrl+K) and keyboard shortcut help

- 新增环境学科插件组（7 个：空气质量指数、水质判别、温室效应、碳循环、生物多样性指数、污染物扩散、三维全球环境），内置插件总数 59 → 66（56 自动加载 + 10 按需）

- Added an environmental-science plugin group (7 plugins: Air Quality Index, Water Quality Assessment, Greenhouse Effect, Carbon Cycle, Biodiversity Index, Pollutant Diffusion, 3D Global Environment); the total number of built-in plugins grows 59 → 66 (56 auto-loaded + 10 on demand)

- 新增领域子系统：chem（键能 / ΔG°(T) / Arrhenius）、geo（球面几何与地形网格）、markdown（mermaid + KaTeX 增强）、plugin-tools（插件面板工具）、research（统一科研输出总线），`src/core` 子系统目录 34 → 40

- Added domain subsystems: chem (bond energy / ΔG°(T) / Arrhenius), geo (spherical geometry and terrain meshes), markdown (mermaid + KaTeX enhancements), plugin-tools (plugin panel tools), and research (a unified research output bus); the `src/core` subsystem directory grows 34 → 40

- 状态库新增 commandPaletteStore 与 shortcutsStore（共 19 个状态文件）；流程区块目录 40+ → 42 个（`plot.*` 产出可导出 SVG / PDF 的出版级矢量图）；积木 40 种；示例项目拆分为 8 个流程示例 + 3 个插件演示

- The state store adds commandPaletteStore and shortcutsStore (19 state files in total); the flow block catalog grows 40+ → 42 (`plot.*` produces publication-grade vector figures exportable as SVG / PDF); 40 block types; sample projects are split into 8 flow examples + 3 plugin demos

- 开源社区文档（CONTRIBUTING / CODE_OF_CONDUCT / SECURITY / CHANGELOG / PR 与 Issue 模板）完成中英双语化：中文段在前、对应英文段紧随、一一对应交替；README 维持英文单文件 + 中文单文件的标准双语体系

- The open-source community docs (CONTRIBUTING / CODE_OF_CONDUCT / SECURITY / CHANGELOG / PR and issue templates) are now bilingual: each Chinese paragraph is followed by its English counterpart, alternating one-to-one; the README keeps the standard English-file + Chinese-file pair

- 依赖安全台账清零（`npm audit` 零发现，详见 SECURITY.md 2026-10-13 升级窗口）：docs 工作区迁移 vitepress@2.0.0-alpha.6，vite / esbuild 收敛为全树单一已修复节点，并修复该文档中两处 v1 时代截图死链；`argparse` 经 `overrides` 钉至 2.0.1，移除无上游补丁的 sprintf-js 传递链；mermaid 12.2.0 修复其 katex 传递依赖的原型污染；移除未使用的 uuid / @types/uuid / @types/katex / @types/lz-string

- The dependency-security ledger is cleared (`npm audit` reports zero findings, see the SECURITY.md 2026-10-13 upgrade window): the docs workspace moves to vitepress@2.0.0-alpha.6 so vite / esbuild collapse into a single patched node tree-wide, and two v1-era dead screenshot paths in that doc are fixed; `argparse` is pinned to 2.0.1 via `overrides`, removing the sprintf-js transitive chain that has no upstream patch; mermaid 12.2.0 fixes a prototype-pollution advisory in its katex transitive dependency; unused uuid / @types/uuid / @types/katex / @types/lz-string are removed

## [v1.9.0] - 2026-09-24 发布前校准 / Pre-release calibration

- 文档基线校准：内置插件 59 个（49 科学 + 10 趣味）、单元测试文件 123 个、用例 2233 个；补充 R 代码模式优先使用内置 webR 完整运行时的说明

- Documentation baseline calibration: 59 built-in plugins (49 science + 10 fun), 123 unit test files, and 2233 test cases; added a note that the R code mode prefers the built-in full webR runtime

- 新增稀疏矩阵-向量乘（SpMV）WGSL 内核

- Added a sparse matrix-vector multiplication (SpMV) WGSL kernel

- 插件分组与科研工具描述同步更新

- Plugin groupings and research tool descriptions updated in sync

## [v1.8.0] - 2026-09-23 插件生态扩展 / Plugin ecosystem expansion

- 新增 10 个科研级地理插件：太阳高度与昼长、气候图、人口金字塔、空间插值、测距测面、投影变形、地形分析（3D 网格视图）、GPX 轨迹分析等

- Added 10 research-grade geography plugins: Solar Altitude and Day Length, Climograph, Population Pyramid, Spatial Interpolation, Distance and Area Measurement, Projection Distortion, Terrain Analysis (3D mesh view), GPX Track Analysis, and more

- 新增生物学插件套件：酶动力学、传染病模型、序列比对（FASTA/JSON/CSV）、群体遗传学（VCF/基因型计数）

- Added a biology plugin suite: enzyme kinetics, epidemic models, sequence alignment (FASTA/JSON/CSV), and population genetics (VCF / genotype counts)

- 化学反应插件：新增 10 个常见有机反应示例及热力学参数；晶胞按边框裁剪边界视图；自由投料反应模式

- Chemistry reaction plugins: added 10 common organic reaction examples with thermodynamic parameters; unit cells clip the boundary view by their frame; free-feeding reaction mode

- 晶体系统：新增真实 CIF 样品（金刚石、石墨、闪锌矿、石英、方解石等），最小镜像距离计算、键推断与范德华半径空间填充模型

- Crystal system: added real CIF samples (diamond, graphite, zinc blende, quartz, calcite, etc.), minimum image distance computation, bond inference, and van der Waals radius space-filling models

- 3D 场景透明背景导出（点云/体素/曲面/N体/晶体/化学反应）

- Transparent-background export for 3D scenes (point cloud / voxel / surface / N-body / crystal / chemical reaction)

- 地理插件一键发送 Figure Studio 组装多面板图组

- Geography plugins can send figures to Figure Studio in one click to assemble multi-panel figure groups

- 文件导入同名数据替换确认；3D 场景切换对象清理修复

- Confirmation when importing data that replaces an existing same-name dataset; fixed object cleanup when switching 3D scenes

## [v1.7.0] - 2026-09-22 webR 完整 R 运行时 + 化学插件 / Full webR R runtime + chemistry plugins

- webR 更新至 0.6.0 并完整内置（`public/webr/`）：R 代码模式默认优先启动真实 webR 解释器，缺失时无缝回退到内置 IR 引擎

- webR updated to 0.6.0 and fully bundled (`public/webr/`): the R code mode starts the real webR interpreter by default, seamlessly falling back to the built-in IR engine when it is missing

- 新增化学晶胞（CIF/对称展开，含 NaCl 示例）与反应分子动力学插件

- Added chemical unit cell (CIF / symmetry expansion, with an NaCl example) and reaction molecular dynamics plugins

- 移除废弃的 studio 调用转发逻辑，修复 R 代码解析测试

- Removed the deprecated studio call forwarding logic and fixed the R code parsing tests

## [v1.6.0] - 2026-09-21 流体 CFD 双向耦合求解器 / Fluid CFD two-way coupling solver

- 完整实现 1D 管网与 3D 场双向耦合求解器（重命名自 `em-cfd-coupler`）

- Fully implemented a two-way coupling solver for 1D pipe networks and 3D fields (renamed from `em-cfd-coupler`)

- 纯 Python 数值内核（仅依赖 numpy），支持 CLI 与 Pyodide 浏览器运行

- Pure Python numerical kernel (depending only on numpy), runnable via CLI and in-browser through Pyodide

- 多速率时间子循环协调、双向边界耦合与守恒审计、毫秒级阀门控制、精度-效率权衡曲线

- Multi-rate time subcycling coordination, two-way boundary coupling with conservation auditing, millisecond-level valve control, and accuracy-efficiency trade-off curves

- 3D 场体素可视化、一键发送 Figure Studio、「运行全部」一键执行验证与耦合

- Voxel visualization of the 3D field, one-click send to Figure Studio, and a "Run All" one-click execution of verification and coupling

- 拆分插件清单为独立文件，减小首屏打包体积

- Split the plugin manifest into separate files to reduce the first-screen bundle size

## [v1.5.0] - 2026-09-20 电磁谐振特征值求解器 / Electromagnetic resonance eigenvalue solver

- 新增电磁本征求解器插件：Lanczos/LOBPCG/Jacobi-Davidson 算法、WebGPU SpMV 内核与 CPU 多线程 matvec 加速

- Added an electromagnetic eigenvalue solver plugin: Lanczos/LOBPCG/Jacobi-Davidson algorithms, a WebGPU SpMV kernel, and CPU multi-threaded matvec acceleration

- 3D 模式场可视化（场分布图/3D 曲面）、峰值标注、发散色标与导出到 Figure Studio

- Field visualization in 3D mode (field distribution maps / 3D surfaces), peak annotation, diverging color scales, and export to Figure Studio

- 非有限值（NaN/Inf）检测、插件重载自恢复、参数扫描诊断、可复现凭证与诊断报告

- Non-finite value (NaN/Inf) detection, self-recovery on plugin reload, parameter sweep diagnostics, reproducibility credentials, and diagnostic reports

- 新增 `.mtx/.npz/.npy/.geojson` 数据格式；同名文件替换提示

- Added `.mtx/.npz/.npy/.geojson` data formats; prompt when a same-name file is about to be replaced

- 官网下载页与多格式技术文档下载支持

- Official website download page and multi-format technical documentation downloads

## [v1.4.0] - 2026-09-18 AI 助手 + 官方网站打通 / AI assistant + official website integration

- 全局悬浮 AI 助手面板（项目级，各工作台模式可用）

- Global floating AI assistant panel (project-level, available in all workbench modes)

- 插件市场 `.cspkg` 真实可加载打包与安装：签名逻辑、安装后自动激活、ID 冲突检测

- Real loadable `.cspkg` packaging and installation for the plugin market: signing logic, automatic activation after install, and ID conflict detection

- 官方网站项目（画廊/主题市场/插件市场）+ 跨站深链直达工作台

- Official website project (gallery / theme market / plugin market) + cross-site deep links straight into the workbench

- PWA 支持、主题系统、性能监控、WCAG 配色

- PWA support, a theme system, performance monitoring, and WCAG-compliant color schemes

- 插件开发脚手架模板与文档；课程模式重做（身份验证二步流）

- Plugin development scaffold templates and documentation; course mode rework (two-step authentication flow)

## [v1.3.0] - 2026-09-17 统一架构与可靠性层 / Unified architecture and reliability layer

- 统一 ToolShell：全部科研工具迁移到 `/studio/:toolId` 路由，共用工具外壳与最近使用记录

- Unified ToolShell: all research tools migrate to the `/studio/:toolId` route, sharing the tool shell and recent-use records

- 错误处理重构：统一错误注册表、`Result` 类型、断言守卫、重试机制

- Error handling rework: a unified error registry, the `Result` type, assertion guards, and retry mechanisms

- 可组合字段路径校验框架、Pandera 风格数据质量引擎（类型推断与坏行隔离）

- A composable field path validation framework and a Pandera-style data quality engine (type inference and bad row isolation)

- 代码模式：多语言切换互译、Flow DAG ↔ IR 双向转换与合并、函数/空值/循环控制积木块

- Code mode: interconversion across the language modes, bidirectional Flow DAG ↔ IR conversion and merging, and function / null / loop control blocks

- 解析器支持分类/数值混合列；应用版本号注入运行环境

- The parser supports categorical/numeric mixed columns; the application version number is injected into the runtime environment

## [v1.2.0] - 2026-09-16 第二代科研平台 / Second-generation research platform

- Inference Forge：HMC/NUTS 贝叶斯推断（声明式概率模板、WAIC/LOO/PPC、后验轨迹与密度图）

- Inference Forge: HMC/NUTS Bayesian inference (declarative probability templates, WAIC/LOO/PPC, posterior traces and density plots)

- SQL 工作台（DuckDB-WASM）、信号实验室（FFT/PSD/滤波/ACF-PACF/季节分解）

- SQL workbench (DuckDB-WASM) and Signal Lab (FFT/PSD/filtering/ACF-PACF/seasonal decomposition)

- 模型实验室（OLS/逻辑/岭/多项式回归）、数据画像、Sweep 参数扫描、可复现锁（`repro.lock`）

- Model Lab (OLS / logistic / ridge / polynomial regression), data profiling, Sweep parameter scanning, and a reproducibility lock (`repro.lock`)

- 报告生成器（自包含交互式 HTML）、数据血缘（lineage）画布

- Report generator (self-contained interactive HTML) and a data lineage canvas

- GPU 不确定性引擎（WGSL PCG32、GPU bootstrap/MCMC、R-hat + ESS 诊断）

- GPU uncertainty engine (WGSL PCG32, GPU bootstrap/MCMC, R-hat + ESS diagnostics)

- 科研工具升级为独立整页应用，共享统一实验室外壳

- Research tools upgraded to standalone full-page applications sharing a unified lab shell

## [v1.1.0] - 2026-09-13 交互式物理实验室 / Interactive physics laboratory

- 三大旗舰物理实验室插件：电磁场（库仑力/洛伦兹力）、光学（光线追踪/色散）、结构力学（桁架承重/杆件断裂）

- Three flagship physics lab plugins: electromagnetics (Coulomb force / Lorentz force), optics (ray tracing / dispersion), and structural mechanics (truss loading / member fracture)

- 新增 apache-arrow 依赖，增强 Parquet 数据处理

- Added the apache-arrow dependency to enhance Parquet data processing

- 新手引导、示例对话框分组展示、文档技术总结

- Onboarding tutorial, grouped display in the examples dialog, and a technical summary in the documentation

## [v1.0.0] - 2026-09-12 SDK v1 契约冻结 / SDK v1 contract freeze

- 插件 SDK v1 冻结：扩展 `api.log` / `api.cache` / `api.exportFile`，`manifest.signature`（Ed25519，FR-05）、`PluginRunRecord`/`ParameterSnapshot` 观测记录

- Plugin SDK v1 frozen: extended `api.log` / `api.cache` / `api.exportFile`, `manifest.signature` (Ed25519, FR-05), and `PluginRunRecord`/`ParameterSnapshot` observation records

- 插件缓存系统、项目生命周期钩子、运行日志导出

- Plugin cache system, project lifecycle hooks, and run log export

- 插件沙箱与 worker 通信重构（嵌套 API 调用）、局部导入与销毁流程优化

- Reworked plugin sandbox and worker communication (nested API calls); optimized partial import and disposal flows

- 多插件运行时修复：数据加载停止运行、N体 CPU 积分、LBM 流体吸收层/自动恢复、取消滞后修复

- Runtime fixes across plugins: stopping a run during data loading, N-body CPU integration, LBM fluid absorbing layers / auto recovery, and a cancellation lag fix

## [v0.6.0] - 2026-09-06 物理地理插件与原生 Python / Physics and geography plugins and native Python

- 流体 LBM、波动方程、双摆、GeoJSON 地图等物理/地理插件

- Physics/geography plugins such as fluid LBM, the wave equation, the double pendulum, and GeoJSON maps

- 数据分析面板；自托管 Pyodide 运行时（移除 CDN 依赖）

- Data analysis panel; self-hosted Pyodide runtime (CDN dependency removed)

- 插件侧边栏按学科分组折叠；IR 新增原始表达式节点

- The plugin sidebar collapses by discipline grouping; IR adds a raw expression node

- Blockly 媒体资源本地托管

- Blockly media assets hosted locally

## [v0.5.0] - 2026-09-05 第一代科研内核 / First-generation research kernel

- 统计分析子系统：特殊函数库、描述性统计、假设检验、效应量、多重比较校正

- Statistical analysis subsystem: special function library, descriptive statistics, hypothesis testing, effect sizes, and multiple comparison corrections

- 科研二进制导入：HDF5 / Parquet / FITS / NetCDF / Zarr

- Scientific binary import: HDF5 / Parquet / FITS / NetCDF / Zarr

- 纯 TS 矢量绘图引擎（SVG/PDF 出版级导出）与可复现性模块（确定性 RNG、运行清单）

- Pure TS vector plotting engine (SVG/PDF publication-grade export) and a reproducibility module (deterministic RNG, run manifests)

- 鲁棒性修复：编辑器无限重渲染、BOM 剥离、3D 资源释放、sandbox/Pyodide 超时

- Robustness fixes: infinite editor re-rendering, BOM stripping, 3D resource disposal, and sandbox/Pyodide timeouts

## [v0.4.0] - 2026-08-20 四模式互转闭环 / Four-mode interconversion closed loop

- 标准 / 流程 / 积木 / 代码四模式经共享 IR 互转完成

- Mutual conversion among the Standard / Flow / Block / Code modes via the shared IR is complete

- 新增简体中文 README

- Added a Simplified Chinese README

## [v0.3.0] - 2026-08-17 代码模式与插件市场 / Code mode and plugin market

- 代码模式（Monaco + Pyodide Python + REPL + 变量面板）

- Code mode (Monaco + Pyodide Python + REPL + variable panel)

- 插件市场（分类筛选、本地化名称、热度排序）、项目文件管理、10 个趣味/实用插件

- Plugin market (category filtering, localized names, popularity sorting), project file management, and 10 fun/utility plugins

- 浏览器内 AI 训练插件（线性回归/神经网络/逻辑回归/MNIST CNN）

- In-browser AI training plugins (linear regression / neural network / logistic regression / MNIST CNN)

- WASM 加载器模块化、CI WebGPU 适配

- Modularized WASM loader and CI WebGPU adaptation

## [v0.2.0] - 2026-08-16 流程与积木模式 / Flow and block modes

- 可视化流程编辑模式（块系统）与积木编程模式（Blockly，中英双语）

- Visual flow editing mode (block system) and block programming mode (Blockly, bilingual Chinese/English)

- 多款可视化插件（柱状/雷达/网络/气泡/小提琴/桑基）与 2D 视口重构

- Multiple visualization plugins (bar / radar / network / bubble / violin / sankey) and a reworked 2D viewport

- 示例工程与示例数据体系

- Sample projects and a sample data system

## [v0.1.0] - 2026-08-14 初始版本搭建 / Initial version setup

- Ergalics Studio 初始可用版本：Rust/WASM 原生核心 + WebGPU 计算

- Initial usable version of Ergalics Studio: Rust/WASM native core + WebGPU computing

- 插件沙箱隔离（Web Worker）、Three.js 3D 场景托管

- Plugin sandbox isolation (Web Worker) and Three.js 3D scene hosting

- 内置插件：散点/等值线/点云/直方图/热力图/图像查看器等

- Built-in plugins: scatter / contour / point cloud / histogram / heatmap / image viewer, etc.

- 首套单元测试与 E2E 基础设施

- First set of unit tests and E2E infrastructure
