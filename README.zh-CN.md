<div align="center">

<img src="apps/studio/public/icon-192.png" alt="Ergalics Studio" width="88" />

<h1>Ergalics Studio</h1>

<p><b>运行在浏览器里的科学计算工作站。</b></p>

<p>交互式数据探索 · 246 个内置插件 · WebGPU 计算 · 可复现研究 · 期刊模板图表导出</p>

<p>
  <a href="https://snowleopard-io.github.io/ErgalicsStudio/app/"><b>打开工作台</b></a> ·
  <a href="https://snowleopard-io.github.io/ErgalicsStudio/app/docs/">文档</a> ·
  <a href="https://snowleopard-io.github.io/ErgalicsStudio/">官方网站</a> ·
  <a href="README.md">English</a>
</p>

<p>
  <a href="https://github.com/SnowLeopard-io/ErgalicsStudio/actions/workflows/ci.yml"><img src="https://github.com/SnowLeopard-io/ErgalicsStudio/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT License" /></a>
  <a href="https://gitee.com/cnt-code/ergalics-studio"><img src="https://img.shields.io/badge/mirror-Gitee-c71d23?style=flat-square" alt="Gitee 镜像" /></a>
  <a href="https://snowleopard-io.github.io/ErgalicsStudio/app/docs/"><img src="https://img.shields.io/badge/docs-live-0891b2?style=flat-square" alt="文档" /></a>
</p>

<p>
  <a href="https://www.oschina.net/oa2026/winners"><img alt="第四届开放原子开源大赛 · 创新软件奖" src="https://img.shields.io/badge/OpenAtom%202026-%E5%88%9B%E6%96%B0%E8%BD%AF%E4%BB%B6%E5%A5%96-a9801a?style=for-the-badge&labelColor=8a6716" /></a>
  <br/>
  <a href="https://www.oschina.net/os2026/winners"><img alt="2026 上海开源软件应用创新大赛 · 最佳探索奖（商飞 CFD 赛题）" src="https://img.shields.io/badge/Shanghai%20Open%20Source%202026-%E6%9C%80%E4%BD%B3%E6%8E%A2%E7%B4%A2%E5%A5%96%20%C2%B7%20%E5%95%86%E9%A3%9ECFD-1f6fb2?style=for-the-badge&labelColor=143f68" /></a>
</p>

</div>

![标准模式：拖入文件，立即看到结果](apps/docs/assets/screenshots/platform/mode-standard-welcome.png)

*标准模式工作台：拖入数据集，选择插件，右侧调参数——可视化、统计结果和导出随即呈现。*

## Ergalics Studio 是什么

打开一个网页，你就拥有了一台完整的科学工作站：导入数据、交互式探索、搭建分析管线、运行 GPU 加速仿真、用 Python / R / JavaScript 操作同一个项目，最后导出数字可被另一位研究者用一个脚本重新核验的图表与报告。

工作台内的计算与存储都在你的设备上完成——WebGPU、Rust/WASM 核心、Pyodide 中的 CPython 和 webR——作者与读者因此共享同一套运行时。数据保存在本机 IndexedDB 中并带有 Git 式版本历史，同一份静态构建可用于在线、离线与隔离网络部署。在线 AI 智能体是唯一需要外部端点的功能。

### 四种工作模式，一套共享中间表示

| 模式 | 适合 | 你做什么 |
| --- | --- | --- |
| **标准** | "我有数据 → 我要看结果" | 把 CSV / HDF5 / h5ad（AnnData）/ NetCDF / FITS / Zarr / Parquet 文件拖到插件上，结果即刻渲染。 |
| **流程** | 可重复的管线 | 把 74 个内置区块连成 DAG；内容寻址的构建引擎只重跑你改过的分支。 |
| **积木** | 学习与教学 | Scratch 式 Blockly 编辑器，一个绿色"运行"帽启动程序——底层调用同一套 `studio.*` API。 |
| **代码** | 真正写脚本 | Monaco 中的 Python / R / JavaScript；切换语言时通过共享 IR 翻译整个缓冲区。 |

共享 IR 使一个分析可以从积木开始、改成流程、最后用代码完成，每种转换都有往返测试覆盖。同一个分析的教学版本和生产版本使用同一套表示。

![积木模式：加载遥测、归一化、绘图](apps/docs/assets/screenshots/platform/mode-block.png)

*积木模式：一个"运行"帽启动程序，加载遥测数据、归一化并绘制结果。*

![代码模式：Monaco 中的 Python / R / JavaScript](apps/docs/assets/screenshots/platform/mode-code.png)

*代码模式：带语言切换器的 Monaco 编辑器；切换语言时，浮动预览对话框先展示等价代码，确认后才应用。*

## 获奖

| 奖项 | 赛事 | 主办方 | 获奖对象 |
| --- | --- | --- | --- |
| **创新软件奖** | 第四届开放原子开源大赛 · 2026 开源产业解决方案创新赛 | 开放原子开源基金会 / 北京市经济和信息化局 | Ergalics Studio 平台 |
| **最佳探索奖** | 2026 上海开源软件应用创新大赛 | OSCHINA | Fluid 1D/3D 双向耦合求解器（商飞流体 CFD 赛题） |

官方获奖名单：[OpenAtom 2026](https://www.oschina.net/oa2026/winners) · [上海 2026](https://www.oschina.net/os2026/winners)。

![流程模式：已编译的管线与逐节点输出](apps/docs/assets/screenshots/platform/mode-flow.png)

*流程模式：Normalize → Histogram / Scatter / Summary，编译为 DAG 后按拓扑顺序执行，逐节点缓存。*

## 在这里能做什么

**从文件拖放开始分析科学数据。** 246 个内置插件覆盖 19 个学科分组：统计、物理、化学、生物、医学、地球科学、天文、材料、工程、经济等。每个插件在运行前声明所需的列、单位与取值约束，格式不匹配会变成可读的错误提示。结论以结构化数字（R²、RMSE、置信区间）发布在图表旁边，可导出为 CSV 或出版图表。

### 图表与可视化分析

从快速直方图到复变函数定义域着色曲面，每种可视化都是同一数据模型之上的一个插件，带分析叠加层（趋势线、密度直方图、均值标记）与一键 CSV 导出。

| 曲面 | 分布 |
| --- | --- |
| <img src="apps/docs/assets/screenshots/plugins/surface-3d.png" alt="3D 曲面图" height="210" /> | <img src="apps/docs/assets/screenshots/plugins/heatmap.png" alt="热力图" height="210" /> |
| *三维曲面渲染。* | *二维密度热力图。* |
| <img src="apps/docs/assets/screenshots/plugins/sankey.png" alt="桑基图" height="210" /> | <img src="apps/docs/assets/screenshots/plugins/violin.png" alt="小提琴图" height="210" /> |
| *桑基流量分解。* | *小提琴分布比较。* |

### GPU 计算与仿真

14 个可复用 WGSL 内核加上编译为 WebAssembly 的 Rust 核心，支撑粒子系统、N 体与格子玻尔兹曼求解器、稀疏线性代数、FEM（弹性、塑性、模态分析、瞬态动力学）、特征值问题，以及 1D–3D 流体网络双向耦合。每个内核都配有 CPU 实现；当 WebGPU 不可用或数据量低于配置阈值时，执行会自动回退到 CPU 路径。2D 画布与 Three.js 场景共用一个视口，3D 场景可导出为 GLB/STL。

![Fluid 1D/3D 耦合器：耦合 CFD 算例输出](apps/docs/assets/screenshots/plugins/fluid-cfd-coupler/field-voxels-case-a.png)

*Fluid 1D/3D 双向耦合求解器——在 2026 上海开源软件应用创新大赛商飞 CFD 赛题中获得最佳探索奖——运行在工作台内。*

| N 体 | 格子玻尔兹曼 |
| --- | --- |
| <img src="apps/docs/assets/screenshots/plugins/nbody-3d.png" alt="N 体模拟" height="210" /> | <img src="apps/docs/assets/screenshots/plugins/lbm-fluid.png" alt="格子玻尔兹曼流体" height="210" /> |
| *GPU 全对全引力 N 体模拟。* | *D2Q9 格子玻尔兹曼流动，按涡量着色。* |
| <img src="apps/docs/assets/screenshots/plugins/wave-interference.png" alt="波动干涉" height="210" /> | <img src="apps/docs/assets/screenshots/plugins/terrain-3d-mesh.png" alt="三维地形网格" height="210" /> |
| *二维波动方程干涉。* | *共享视口中的 Three.js 地形网格。* |

### 用 SQL 查询大文件

数 GB 的文件以 Arrow 批次流式送入浏览器内的 DuckDB。一个 1 GB 的 CSV（约 500 万行 × 20 列）可导入为可查询表，设计目标为 `GROUP BY` 十秒左右完成、JS 峰值内存低于 500 MB、界面全程保持响应。这些是设计目标，并非各平台上的实测结果。工作集始终只有一个 Arrow 批次，因此文件上限跟随磁盘与 DuckDB 的落盘溢出预算，而不是标签页内存。

### 统计、因果与贝叶斯推断

Inference Forge 在 WebAssembly 中运行 HMC/NUTS 采样，输出与桌面统计软件同级的诊断——94% HDI、MCSE、R-hat/ESS、WAIC/PSIS-LOO 模型比较、后验预测检验和 trace 图。Model Lab 提供 OLS、逻辑回归、岭回归与多项式回归及残差诊断；Causal Lab 计算后门调整集、IPW 与双重差分。

![Inference Forge：浏览器内的 NUTS 后验](apps/docs/assets/screenshots/platform/laboratory/inferenceforge-posterior.png)

*Inference Forge：浏览器内 NUTS 采样得到的后验摘要、模型比较与 trace/密度图。*

### 出版图表与可复现性

Figure Studio 在 IEEE / Elsevier 模板上合成多面板图表，支持 SVG / PDF / 600 dpi PNG 导出、双语图注起草和期刊投稿预检。每个导出的面板记录其 `sourceResultId`；对应的运行记录保存了产生该结果的参数、数据指纹与执行后端。Report 工具把叙述、图表、表格和交互筛选打包成一个自包含的 HTML。

![Figure Studio：多面板出版级图表](apps/docs/assets/screenshots/platform/laboratory/figurestudio-em.png)

*Figure Studio，IEEE 单栏模板。*

每次运行写入一条 `ResultRecord`：插件与版本、完整参数、输入字节的 SHA-256 指纹、环境与导出哈希。一键生成 `repro.lock`、可独立运行的 `reproduce.py`（对照这些指纹重新核对报告中的数字），以及包含溯源、代码和数据的论文随附补充包 ZIP；校验脚本随该捆绑包一并交付。

### 工程仿真

工业套件把 DXF、STEP、Gmsh、Abaqus、VTK、Nastran、Ansys 和 OpenFOAM 文件解析成一个中立工程研究——节点、单元、分组、材料、工况与场——由所有下游工具共享。几何只需导入一次，就能贯穿网格、工况、2D/3D FEM 求解、后处理、设计扫描和免网格快速计算器（管路压降、热阻堆叠、梁校核、疲劳、公差链、安全系数）。

| 结构 | 电路 |
| --- | --- |
| <img src="apps/docs/assets/screenshots/plugins/eng-truss.png" alt="工程桁架" height="210" /> | <img src="apps/docs/assets/screenshots/plugins/eng-circuit.png" alt="电路分析" height="210" /> |
| *桁架杆件内力与变形。* | *交互式电路分析。* |

### 同一窗口内的科研工具

项目由 Git 管理（isomorphic-git 运行在 IndexedDB 之上），侧边栏 Git 面板、Conventional-Commit 历史、运行与出图自动提交。科研界面中注册的 52 个工具——误差传播、信号分析、Notebook、参数扫描、数据溯源、LaTeX 写作、文献管理——共享同一套项目、内核和存储，因此图表、Notebook 和导出数据集可以关联到同一次运行。

![Signal Lab：振动信号的 Welch PSD](apps/docs/assets/screenshots/platform/laboratory/signallab-psd.png)

*Signal Lab：加速度时间序列的 Welch 功率谱，主峰清晰；另有 FFT 频谱、窗函数与滤波。*

![SQL Workbench：对项目文件执行 DuckDB 查询](apps/docs/assets/screenshots/platform/laboratory/sql-workbench.png)

*SQL Workbench：DuckDB-WASM 对项目文件执行连接、聚合与窗口查询，结果接入数据溯源。*

![Reproducibility Lock：已验证的可复现捆绑包](apps/docs/assets/screenshots/platform/laboratory/reproducibility-lock.png)

*Reproducibility Lock：`repro.lock` 导出、漂移检查、一键复现与验证过的捆绑包导出。*

| Notebook | 数据溯源 |
| --- | --- |
| <img src="apps/docs/assets/screenshots/platform/laboratory/notebook.png" alt="Notebook" height="210" /> | <img src="apps/docs/assets/screenshots/platform/laboratory/data-lineage.png" alt="数据溯源" height="210" /> |
| *Markdown + Python 单元格，可对当前项目重新执行。* | *由运行历史重建的文件→运行溯源 DAG。* |
| <img src="apps/docs/assets/screenshots/platform/laboratory/parameter-sweeps.png" alt="参数扫描" height="210" /> | <img src="apps/docs/assets/screenshots/platform/laboratory/report-builder.png" alt="报告生成" height="210" /> |
| *网格与拉丁超立方扫描及响应曲面。* | *叙述 + 图表 + 表格 → 一个自包含 HTML。* |

### 覆盖各学科

| 化学 | 天文 |
| --- | --- |
| <img src="apps/docs/assets/screenshots/plugins/chem-titration.png" alt="化学滴定插件" height="210" /> | <img src="apps/docs/assets/screenshots/plugins/astro-hrdiagram.png" alt="天文 HR 图插件" height="210" /> |
| *滴定曲线与等当点分析。* | *由恒星星表构建的赫罗图。* |

| 材料 | 经济 |
| --- | --- |
| <img src="apps/docs/assets/screenshots/plugins/mats-xrd.png" alt="材料 XRD 插件" height="210" /> | <img src="apps/docs/assets/screenshots/plugins/econ-blackscholes.png" alt="经济 Black–Scholes 插件" height="210" /> |
| *粉末 XRD 谱图分析。* | *Black–Scholes 期权定价曲面。* |

## 科学计算内核

工作台只是表层；上面的每一项能力都由带独立测试套件的共享 TypeScript 内核支撑，并由 Rust 核心与 WebGPU 内核加速。下表把科研中常见的失败模式与对应的内核逐一对应。

| 科研痛点 | 内核提供 |
| --- | --- |
| 选错检验方法，或漏掉多重比较校正 | 统计内核：假设检验、效应量、多重比较校正、统计功效、特殊函数——所有插件调用的都是同一套例程。 |
| 单位错误一路存活到发表 | 类型化单位系统：量纲安全的 `Quantity`；`units.check` 在计算前拒绝量纲不一致的组合，`units.convert` 让转换显式化。 |
| 数据问题由审稿人而非作者发现 | Pandera 风格的数据质量引擎（契约 / 画像 / 隔离）加模式推断：列类型、取值范围、类别域、函数依赖、JSON Schema 生成与模式漂移检测。 |
| 报告了不确定度，却从未传播过 | Uncertainty 工具：自助法置信区间、蒙特卡洛误差传播、CPU 或 WGSL GPU 引擎上的 MCMC，附 R-hat / ESS 收敛诊断。 |
| 贝叶斯工作流被困在桌面版 R / Stan 里 | Inference Forge：WebAssembly 中的 HMC/NUTS 采样、WAIC / PSIS-LOO 模型比较、后验预测检验。 |
| 从相关数据得出因果结论 | 因果内核：DAG d-分离、后门路径枚举与最小调整集、IPW 与双重差分估计量。 |
| 六个月后回答"这个数字是哪来的" | 可复现内核：带种子的随机数、跨平台稳定哈希、运行清单，以及支撑 `repro.lock` 与增量构建系统的 DAG→Python 代码生成。 |
| 文件大到浏览器装不下 | 流式管线：增量 CSV 解析、O(1) 内存的流式统计（Welford、t-digest、HyperLogLog）与 Apache Arrow 灌入 DuckDB。 |
| 手工化学计算偏离实验记录本 | 湿实验化学套件：覆盖全部 118 种元素的化学式解析器、方程式守恒校验（元素 + 电荷）、稀释配液计算、强电解质/混合体系/缓冲体系的酸碱与 pH 计算、产率与原子经济性、浓度单位换算——外加湿实验装置模型，带实验台上下文写入运行记录。 |
| 均值与相关系数在相消数据上漂移 | 统计内核采用 Neumaier 补偿求和。对 `[1e16, 1, -1e16, 1]`，朴素求和得到 1，正确值为 2；均值、方差与相关系数都使用修正后的求和结果。 |

### Rust 计算核心

`native/` 是一个 Rust workspace：共享的 `ergalics-core` 编译为 `wasm32-unknown-unknown` 并通过 wasm-bindgen 绑定到 JS，另提供 Node（`ergalics-node`）、Python（`ergalics-python`）与 Android（`ergalics-android`）原生宿主绑定。部署到网页的版本内嵌编译好的 WASM 核心；本地未安装 Rust 工具链时改用 stub 模块，执行 TypeScript / WebGPU 路径。

| 能力 | 内容 |
| --- | --- |
| 常驻表 / 张量句柄 | `TableHandle` / `TensorHandle` 将解析后的列保存在 Rust/WASM 线性内存或原生堆中；`ColumnView` 暴露指针、长度、偏移、步长与类型，JS 只按渲染需要切片，`drop_handle` 显式释放内存。 |
| 原生流水线算子 | 16 个算子在 Rust 侧端到端实现：`normalize-table`、`filter-table`、`resample-table`、`ols-regression`、`histogram-from-data`、`fft-spectrum`、`smooth-series`、`series-derivative`、`interpolate-series`、`merge-series`、`matrix-to-series`、`matrix-normalize`、`heat-diffusion`、`gradient-magnitude`、`golden-section-min`、`export-bundle`，输出与 `ResearchArtifact` 兼容。 |
| Rust DAG 执行器 | `DagSpec` 经 `execute_dag_ports` / `execute_dag_parallel_ports` 在 Rust 中调度流水线，支持 BLAKE3 内容寻址缓存、checkpoint 续跑、取消与节点级错误定位。 |
| 显式后端分流 | 统一决策层按数据规模、算子支持度与硬件能力在 `wasm` / `native` / `gpu-f32`（带迭代精化）/ `ts` 之间选择；每次运行报告实际后端与可见的 `fallback_reason`，流程工作台显示当前后端并支持在自动 / 原生 / TS 之间切换。 |
| 可复现执行账本 | `ExecutionRecord` 对内核清单哈希、精度契约、随机种子、实际后端、源数据指纹与参数快照构成哈希链；`verify` 可检测篡改。 |
| 求解器与科研格式 | AMG、Newton、Newmark-β 与 HHT-α 求解器；FITS、EDF、NetCDF3、mzML 与最小 HDF5 读取器，原生宿主另支持 Arrow IPC 与 Parquet。 |
| 确定性并行与体积门禁 | `rayon` 支撑并行矩阵乘、CSR SpMV 与按层同步的 DAG 执行，归约采用固定顺序；WASM 核心按 feature 裁剪并受 260 KB gzip 预算约束，端到端 `normalize → OLS` 基准由 CI 强制检查。 |

FEM/求解器栈由以下部分组成：

| 层 | 内容 |
| --- | --- |
| 单元 | P2 二次三角形（4 阶积分）、Hex8 三维实体（2×2×2 高斯积分，通过 patch 检验的弹性）、平面应变弹塑性 |
| 直接与迭代求解器 | 带 RCM 与最小度排序的稀疏直接 LDLᵀ；面向非对称系统的 ILU(0) 预条件重启 GMRES；Jacobi 预条件 CG；GPU 稀疏层（CSR 上传、SpMV、双点积归约）驱动原生核心上的 CG |
| 特征值问题 | 带完全重正交化与紧缩重启的 Lanczos；子空间迭代；带一致质量矩阵的广义模态分析 (K, M) |
| 非线性与动力学 | J2 塑性径向回退 + 一致切线，通用 Newton 驱动；Newmark-β 结构动力学 + Rayleigh 阻尼 |
| 后处理 | 雨流计数 + Basquin / Goodman / Miner 疲劳评估 |
| 性能契约 | 计数排序 CSR 组装、求解卸载到专用 Worker、GPU 暖启动 + f64 CPU 精化——由 `bench/` 基线强制约束 |

WGSL 内核库——radix-2 FFT、稀疏 SpMV、矩阵乘、k-means、D2Q9 格子玻尔兹曼碰撞/流动、全对全 N 体与波动方程 leapfrog——每个 GPU 内核都配有确定性 CPU 实现，用于验证与回退；基于 WGSL 的 FEM 特征值求解器遵循同样的双路径契约。

## 内置插件目录

246 个插件分为**随工作台自动加载的 236 个科学插件**与**按需启用的 10 个趣味插件**，在侧边栏按 **19 个学科分组**组织：图表、数学与统计、物理、化学、生物、医学、地球科学、环境、天文、材料、工程、经济、心理、社会科学、数据、计算机科学、特效、音乐与艺术科学、趣味。

| 机制 | 说明 |
| --- | --- |
| 声明式契约 | 每个插件清单携带研究就绪等级（`research` / `quasi-research` / `demonstration` / `educational`）、声明的物理单位、基准测试 id 与可复现标志——在插件市场和详情面板中以彩色徽章呈现。 |
| 科学结论总线 | 插件把结构化结论（R²、RMSE、LOOCV、置信区间、收敛与守恒诊断）发布到视口下方的统一输出条，每张图都附带数字和可引用的 result id。 |
| 策展式发现 | 带标签、热度与分类筛选的插件市场目录，`research` 级插件与可视化图表插件均可一键「发送到 Figure Studio」。 |

![电磁特征值求解器——工作台内的腔体模式报告](apps/docs/assets/screenshots/plugins/em-eigensolver/solve-report.png)

*电磁特征值求解器插件：腔体模式求解及其报告、诊断与导出操作。*

学科分组抽样一览——量子力学、传染病动力学、结构工程、气候统计、地球观测与统计学：

| 物理 | 生物 |
| --- | --- |
| <img src="apps/docs/assets/screenshots/plugins/physics-schrodinger.png" alt="薛定谔求解器" height="210" /> | <img src="apps/docs/assets/screenshots/plugins/bio-epidemic/seir.png" alt="SEIR 传染病模型" height="210" /> |
| *薛定谔方程本征态。* | *SEIR 传染病动力学。* |
| <img src="apps/docs/assets/screenshots/plugins/eng-control.png" alt="控制系统" height="210" /> | <img src="apps/docs/assets/screenshots/plugins/climatograph.png" alt="气候图" height="210" /> |
| *控制系统阶跃响应。* | *以气候图呈现的气候常年统计。* |
| <img src="apps/docs/assets/screenshots/plugins/env-earth3d.png" alt="3D 地球" height="210" /> | <img src="apps/docs/assets/screenshots/plugins/stats-clt.png" alt="中心极限定理" height="210" /> |
| *交互式 3D 地球可视化。* | *中心极限定理抽样。* |

## 插件平台

插件系统通过一套稳定的 SDK v1 契约同时服务内置目录与第三方包：插件声明输入、参数、输出和可选的 3D 渲染器；宿主负责文件路由、参数持久化和结果记录，并通过代理 API 把数据交给插件。

第三方插件以 `.cspkg` 包发布，包含经过校验的清单和可选的 **Ed25519 签名**。它们在 **Web Worker** 中经 postMessage RPC 桥接执行，并使用转移的 `OffscreenCanvas`——插件获得数据与渲染能力，DOM 和网络访问权保留在宿主一侧。内置插件经过同一套契约与同一个沙箱，因此"已安装"和"已隔离"对第一方与第三方代码意味着同一件事。

文档：[插件系统](apps/docs/technical/03-plugin-system.md) · [插件指南](apps/docs/guide/plugins.md) · [SDK 契约](apps/docs/sdk/v1-contract.md)。

## 工作台功能

| 能力 | 说明 |
| --- | --- |
| 项目外壳 | 多视图侧边栏（文件 / Git / 插件）、标签页中央视口、右侧参数面板、带 GPU 与性能指标的状态栏；项目自动保存并在下次启动时恢复。 |
| 文件浏览器与编辑器 | 全工作区搜索（大小写 / 全词 / 正则）、从操作系统拖入文件并按魔数自动识别格式、变更文件带 Git 状态徽章；按扩展名打开对应编辑器——`.py` / `.js` / `.r` 进 Monaco，`*.flow.json` 进 Flow DAG 编辑器，`*.block.json` 进 Blockly——每个都带一键跳转到完整工作模式的桥接。 |
| 终端 | 多会话终端，包含 Python REPL（历史记录、块续行）和直接操作项目文件树的 shell 风格命令（`ls`、`grep`、`tree`、`run` 等）。 |
| 命令面板 | `Ctrl/Cmd+K` 跳转到工具、插件、文件与动作；首次运行的引导之旅覆盖工作台与项目模板。 |
| 3D 模型查看器 | 导入 GLB / GLTF / STL / OBJ / PLY，支持 Draco 与 meshopt 解码、着色 / 线框 / 法线 / X 光视图、裁剪平面、动画播放与距离测量。 |
| 中央导出菜单 | 当前画布导出为 600 dpi PNG（可选透明背景），3D 场景导出为 GLB / STL，研究表格导出为 CSV；可下载，也可直接写入项目的 `figures/` 与 `data/` 目录。 |
| 编辑器标签 | 拖拽重排、固定常用标签、中键关闭，右键可「关闭其他」或「关闭右侧」；未保存的编辑器一律先走保存或放弃的确认。 |
| 通知 | 悬浮或聚焦时暂停消息倒计时，确保操作按钮始终可点击；通知中心按类别归组历史记录，提供两步清空与未读计数。 |

### 各套件一致的界面

标准、Flow、Block、Code 四种模式，科研与工程套件、工具箱以及设置页，均基于同一套共享组件库与设计变量构建。页面标题、卡片布局、表格与标签遵循统一的视觉语言，在套件之间切换无需重新适应界面。

交互细节贯穿各处：命令面板支持上下循环导航以及 Home / End / Page Up / Page Down，标签条采用阻尼滚轮与拖拽平移并在溢出边缘渐隐，侧面板可拖拽调整宽度、双击恢复默认宽度，长列表平滑滚动而非跳动。通用设置提供通知停留时长与启动时是否恢复上次项目；两项默认均保持既有行为。

## AI 助手

工作台内的一个面板，两个引擎：

| 引擎 | 何时应答 | 方式 |
| --- | --- | --- |
| **在线智能体** | 配置了 OpenAI 兼容端点并获得用户授权时 | 基于声明式宿主工具的工具调用循环，流式输出中间推理与工具事件，可选画布视觉。 |
| **离线规则引擎** | 默认模式，以及网络调用失败时的兜底 | 意图匹配，并从当前项目的数据文件合成代码。 |

智能体通过 JSON-Schema 工具发出结构化调用——插件激活与参数设置、画布快照、数据文件读写、带自动列映射的模式感知数据修补，以及代码执行。数字返回时附带其 `resultId`，助手逐字引用已记录的结果，而不是自行重新推导。变更类工具与只读工具分别授权，单个工具可在策略面板中关闭。

## 数据规模

| 规模 | 能做什么 |
| --- | --- |
| ≤ 24 MB | 全部支持格式——全精度内存解析、画像、绘图、ETL。 |
| 24 MB – ~2 GB | CSV/TSV 以 Arrow 批次流式送入 DuckDB-WASM；连接、聚合与窗口查询照常运行。 |
| ~2 – 10 GB | 同样的流式导入，在 DuckDB 内存预算内运行并自动落盘溢出；工作集始终只是一个 Arrow 批次。 |

流式统计（Welford、t-digest、HyperLogLog）在同一遍扫描中完成，因此 GB 级列画像对每列只需 O(1) 内存。

## 测试与质量

| 质量防线 | 覆盖范围 |
| --- | --- |
| Vitest 单元测试 | 数据与 I/O、统计内核、插件与沙箱、GPU 计算、Git 适配器、工作区 VFS、科学输出记录、三种模式的 IR 往返。 |
| 11 个 Playwright E2E 脚本 | 冒烟、UI、3D、插件、WebGPU、积木 / 代码模式、AI 样例与科研模块。 |
| L4 验收门禁 | 30 张证据卡，每张要求默认结果、一次非默认运行、导出对账、刷新恢复与独立重算。对账把页面指标绑定到结果 sidecar 与产物 SHA-256；当前 30 张全部通过，`pnpm run l4:gate` 还会在发版前重新计算每个 ResultRecord 指纹。 |
| 性能基准 | 基线保存在 `bench/` 与 `native/ergalics-core/benches/numeric.rs`，由 CI 中的 `scripts/check-rust-bench.mjs` 与 `scripts/build-budget.mjs` 强制执行（含 260 KB gzip 的 WASM 核心预算）。 |

## 底层引擎

| 层 | 实现 |
| --- | --- |
| 数值内核 | WebGPU 上的 14 个可复用 WGSL 内核；Rust 核心（`ergalics-core`）编译为 WebAssembly，提供常驻数据句柄、DAG 执行、显式后端分流与可复现执行账本 |
| Python | Pyodide 中的 CPython，独立 Worker；科学包在导入时自动安装 |
| R | webR 运行时（R 的 WASM 构建） |
| JavaScript / IR | 积木与代码模式共享的解释器 |
| 大规模 SQL | DuckDB-WASM 运行于 Apache Arrow 批次 |
| 存储 | IndexedDB 之上的 VFS 抽象；Git 管理的项目历史 |
| 扩展 | SDK v1 插件契约；第三方 `.cspkg` 包在 Web Worker 中经 RPC 桥接运行，由 Ed25519 签名把关 |

工作台内的计算在你的设备上执行，数据保存在浏览器存储中；同一份构建可用于在线、离线与隔离网络部署。可选的在线 AI 智能体需要另行配置端点。

## 本地运行

建议使用与 CI 一致的 **Node.js 22** 和 `package.json` 指定版本的 pnpm。在仓库根目录运行以下命令，Turbo 会按应用名选择工作区。`pnpm build:web` 无需安装 **Rust 工具链**（`wasm32-unknown-unknown` 目标和 `wasm-bindgen-cli`）。

```bash
pnpm install
pnpm dev           # 工作台，等同于 pnpm dev:studio
pnpm dev:website   # 官网
pnpm dev:docs      # 文档站
pnpm dev:all       # 同时启动三个开发服务器

pnpm build:studio  # 单独构建工作台
pnpm build:website # 单独构建官网
pnpm build:docs    # 单独构建文档站
pnpm build:all     # 分别构建三个应用
pnpm build         # WASM → 类型检查 → 工作台 → 嵌入文档
pnpm build:web     # 构建工作台并嵌入文档，跳过 Rust 编译
pnpm build:wasm    # 编译 Rust 核心
```

使用 `pnpm preview:studio`、`pnpm preview:website` 或 `pnpm preview:docs` 预览独立构建产物。`pnpm preview` 默认预览工作台。

生产构建输出到 `apps/studio/dist/`。`deploy/` 下的桌面端与移动端包装保留各自的 npm lockfile。

验证改动：

```bash
pnpm run verify     # 类型检查 + 单元测试
pnpm run test:e2e   # Playwright 端到端测试
```

构建 Studio 后，运行 `pnpm run test:e2e pcb` 可单独检查 PCB 导入、间隙、直流分析和导出。全套测试也会运行这一项。默认使用脚本生成的测试板和软件 WebGL。同时设置 `PCB_GERBER_ZIP` 和 `PCB_BOM_HTML` 可追加 550W 样例，设置 `PCB_VERIFY_HARDWARE=1` 可启用硬件 WebGL。

### 550W PCB 真机回归

在有硬件 WebGL 的机器上，从仓库根目录运行。输入使用 550W V3.0 原始 Gerber ZIP 和 InteractiveBOM HTML，脚本会校验两个文件的 SHA-256。可用 `BROWSER_PATH` 指定 Chrome 或 Edge。

```powershell
$env:PCB_GERBER_ZIP = 'D:/fixtures/Gerber_PCB_550W电路板V3.0_2025-12-08(1).zip'
$env:PCB_BOM_HTML = 'D:/fixtures/InteractiveBOM_PCB_550W电路板V3.0_2025-12-8.html'
pnpm --silent bench:pcb:550w
```

基准以 1 A 求解 +5V 的 H5.1 → C17.2，覆盖曾经误判开路的 0.078、0.080、0.090 mm、默认 0.280 mm 的回退，以及三档实际网格（约 0.07354、0.03677、0.02451 mm）。每档检查压降、总功耗、关键孔壁的电流方向与损耗，以及电流和功耗平衡。

真机测试在 1800 × 1125 分辨率下保留全部 94 个 OBJ 元件实例。先分别关闭和开启电压热力图环绕整板，再保持最细档热力图开启，测试元件区近景、连续缩放、H5 排针和背面回流过孔。每个场景采样 6 秒。开启热力图的每个场景都要达到平均 59.5 fps、P95 帧间隔不超过 20 ms、P99 不超过 25 ms，才算通过 60 fps 检查。JSON 报告还会记录最长帧间隔和超过 25 ms 的帧数，任一检查失败会返回非零退出码。

## 仓库结构

| 路径 | 内容 |
| --- | --- |
| `apps/studio/` | 工作台：React 界面、核心引擎、插件宿主与测试 |
| `apps/docs/` | VitePress 文档站（英文与简体中文） |
| `apps/website/` | 官网、画廊与市场 |
| `packages/sci-kernels/` | 共享科学与统计内核 |
| `packages/plugin-sdk/` | 插件契约、宿主 API 类型与结果记录 |
| `packages/plugins/` | 内置插件与插件目录 |
| `packages/plugin-signing/` | Ed25519 签名与校验 |
| `native/` | Rust workspace：`ergalics-core`（WASM/原生内核）、`ergalics-node`、`ergalics-python`、`ergalics-android`、`ergalics-sandbox`、`ergalics-gpu`；需求见 `REQUIREMENTS.md` |
| `deploy/` | Windows、Linux、Android 与桌面端打包 |
| `tests/` | 单元、集成与验收测试 |
| `bench/` | 性能基线与验收证据 |

## 文档

- [快速开始](apps/docs/guide/getting-started.md)
- [架构](apps/docs/guide/architecture.md)
- [四种工作模式](apps/docs/technical/04-four-working-modes.md)
- [科研工具集](apps/docs/technical/05-research-toolset.md)
- [测试与质量](apps/docs/guide/testing.md)
- [原生核心与 WebGPU](apps/docs/zh-CN/guide/native-core.md)
- [Rust 需求文档](native/REQUIREMENTS.md)
- [文档站](https://snowleopard-io.github.io/ErgalicsStudio/app/docs/)

缺陷与需求请提交到 [GitHub Issues](https://github.com/SnowLeopard-io/ErgalicsStudio/issues)。安全问题见 [`SECURITY.md`](SECURITY.md)。

## 许可证

[MIT](LICENSE) © 2026 [SnowLeopard-io](https://github.com/SnowLeopard-io)。
如在学术工作中使用 Ergalics Studio，请按 [`CITATION.cff`](CITATION.cff) 引用。
