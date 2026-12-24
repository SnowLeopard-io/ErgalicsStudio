# Ergalics Studio

Ergalics Studio 是一款完全运行在浏览器中的科学计算工作站：无需安装，打开即用，数据保存在本机。四种工作模式共享同一份数据，从看图、搭流程到写代码连贯不换工具，并可交付可复现的研究成果。

> 本文由 `scripts/build-tech-summary.mjs` 从各分篇自动汇编，请勿手改；修订请改分篇后重新运行脚本。
>
> 本文是 Ergalics Studio 的完整技术总结，覆盖系统架构、插件体系、四种工作模式、科研工具集、GPU 计算引擎与测试质量保障，另附使用指南与文档索引。当前数字以各分篇为准；请修改分篇后重新汇编，不要在这里维护第二套基线。

## 第一章 项目概览

### 1.1 项目概览

- **浏览器内零安装的全栈科学计算工作台。** 从拖入 CSV 看图、搭数据流管线、拼积木到写 Python / R / JavaScript，全链路在网页内完成，支持离线使用。
- **本地优先，数据不出本机。** 项目与数据存于浏览器 IndexedDB / OPFS，可导出 .clproj 文件离线流转，不存在云端副本；项目同时是 Git 仓库，版本历史留在本机。
- **MIT 开源。** 全部源码、483 个测试文件与 8 条 CI 工作流公开可查，发版经 Zenodo 归档并铸造 DOI。

| 领域 | 现状 |
| --- | --- |
| 内置插件 | 245 个（235 个科学/分析类插件随启动自动加载，10 个趣味工具按需加载），按 19 个学科分组 |
| 科研工具 | 33 个，按测量与评估、建模与推断、数据与谱系、信号与记录、报告与复现、写作与发表、工具箱七组组织 |
| 流程区块 | 63 个，覆盖数据源、变换、过滤、数学、统计、单位、可视化与绘图 |
| 工作模式 | 标准 / 流程 / 积木 / 代码四模式；三种脚本模式共享同一中间表示（IR） |
| GPU 内核 | 14 个可复用 WGSL 计算内核，每个都配数学一致的 CPU 实现 |
| 竞赛级求解器 | 2 个：十万阶稀疏厄密特征值求解器、1D 管网–3D 场双向耦合求解器 |
| 测试与 CI | 483 个测试文件中的 5862 个单元测试（另有 2 个在无 GPU 环境跳过）、14 套端到端套件、8 条 CI 工作流 |

![电磁谐振特征值求解器：微波腔体 3D 模式场](../../assets/screenshots/plugins/em-eigensolver/mode3d-cavity.png)

*电磁谐振特征值求解器：三内核求十万阶稀疏厄密特征对并做真实残差认证，图为微波腔体 3D 模式场。*

![1D-3D 双向耦合求解器：耦合场体素（Case A）](../../assets/screenshots/plugins/fluid-cfd-coupler/field-voxels-case-a.png)

*1D-3D 双向耦合求解器：1D 管网与 3D 场双向耦合的瞬态仿真，图为耦合场体素渲染。*

### 1.2 功能全景

245 个内置插件按学科分 19 组（235 个科学/分析类插件随启动加载，10 个趣味工具按需加载）；逐插件清单见自动生成的《[12 插件全表](./12-插件全表.md)》。

| 学科 | 数量 | 代表插件 |
| --- | --- | --- |
| 图表可视化 charts | 22 | 散点、热力图、三维曲面 |
| 数学与统计 math | 21 | 直方图、小提琴图、傅里叶级数逼近 |
| 物理模拟 physics | 18 | 电磁谐振特征值求解器、1D-3D 双向耦合求解器、格子 Boltzmann 流体 |
| 化学 chem | 5 | 晶胞 3D 预览、反应动力学 3D、酸碱滴定曲线 |
| 生物学 bio | 6 | 序列比对、群体遗传学、蛋白质相互作用 |
| 医学与公共卫生 med | 6 | 心电图分析仪、医学影像查看器、生物统计工具箱 |
| 地理 geo | 16 | GeoJSON 地图、DEM 地形分析、放射性碳定年实验室 |
| 环境 env | 8 | 空气质量 AQI、碳循环推演、高斯烟羽扩散 |
| 天文 astro | 3 | 天文 CCD 管线、凌星光变拟合、赫罗图 |
| 材料学 materials | 3 | XRD 图谱分析、DSC/TGA 热分析、应力-应变分析 |
| 工程仿真 engineering | 11 | 平面桁架 FEM、控制系统实验室、FEM Lab |
| 经济与金融 econ | 2 | Black-Scholes 期权定价、空间囚徒困境演化博弈 |
| 心理与行为 psych | 2 | 简单反应时实验室、信号检测论 ROC / d′ 分析 |
| 社会科学 socio | 5 | 人口预测模型、社会网络分析器、不平等分析器 |
| 音乐与艺术科学 artsci | 5 | 声学实验室、音律系统计算器、色彩科学实验室 |
| 计算机科学 cs | 7 | 算法可视化器、密码学实验室、网络协议模拟器 |
| 数据与智能 data | 8 | AI 训练器、AutoML 流水线、模型解释器 |
| 特效渲染 fx | 7 | 黑洞 3D 光线追踪、水波 3D 流体、体积云天空渲染 |
| 趣味工具 fun | 10 | 科赫雪花、巴恩斯利蕨、生命游戏 |

科研主线由 33 个面向任务的工具页承担，按七组组织（详见 05 篇）：

| 分组 | 数量 | 代表工具 |
| --- | --- | --- |
| 测量与评估 | 2 | 不确定性套件（Bootstrap / 蒙特卡洛 / MCMC）、数据画像 |
| 建模与推断 | 4 | 模型工作台、Inference Forge（HMC / NUTS）、模型推理（ONNX）、参数扫描 |
| 数据与谱系 | 9 | SQL 工作台（DuckDB-WASM）、数据血缘、Figure Studio、清洗向导、工作区文件浏览 |
| 信号与记录 | 3 | 信号实验室（FFT / Welch PSD / ACF-PACF）、Notebook、运行历史 |
| 报告与复现 | 5 | 报告构建、复现锁 repro.lock、补充材料打包、课程模式、作品画廊 |
| 写作与发表 | 4 | LaTeX 编辑器、文献管理器、协作 Notebook、预印本 |
| 工具箱 | 6 | 单位换算、计算器、格式转换、有效数字、摩尔质量、快速统计 |

流程模式由 63 个内置区块（数据源 / 变换 / 过滤 / 数学 / 统计 / 单位 / 可视化 / 绘图）构成"词汇表"：编译器做结构校验、端口匹配与环检测，执行器按节点增量缓存，统计类区块含 t 检验族、方差分析、Bootstrap 与 MCMC 采样等十四种。

## 第二章 系统架构

### 2.1 总体分层

整个应用是单页应用（Vite 8 构建，React 19 加 TypeScript 5.7 严格模式），自上而下分为四层，低层从不反向导入高层。核心原则是：**领域核心保持纯 TypeScript 且可单测，UI 层保持薄，第三方代码仅可进入沙箱**。

```mermaid
flowchart TB
    subgraph L1["界面层（src/pages 与 src/components）"]
        A1["欢迎页：硬件自检 · 模式卡片 · 科研启动网格"]
        A2["工作台：顶栏 · 活动栏 · 多视图侧栏 · 中央标签区 · 右侧面板 · 状态栏"]
        A3["流程画布 · 积木画布 · Monaco 代码编辑器"]
        A4["37 个科研工具整页（ToolShell 统一外壳）"]
    end
    subgraph L2["状态层（src/stores）"]
        B1["19 个 Zustand 状态文件（含流程同步钩子）"]
    end
    subgraph L3["核心服务层（src/core 根模块）"]
        C1["存储 · 工作区 VFS · Git 适配器 · 事件总线 · i18n · 主题包 · 性能监控 · 会话日志"]
        C2["文件格式检测 · WASM 加载 · GPU 服务 · 3D 场景 · 沙箱 · 插件签名"]
    end
    subgraph L35["领域核心层（src/core 已落地子目录，纯 TS 可单测）"]
        E1["stats · io · plot · repro · uncertainty · units"]
        E2["model · signal · sweep · profiler · sql · report · inference"]
        E3["experiment · lineage · chunked · figure · notebook · package"]
        E4["errors · validation · data-quality · cleaning · gallery · course"]
        E5["git · vfs · research · markdown · plugin-tools · geo 等 54 个"]
    end
    subgraph L4["运行时层"]
        D1["插件运行时（src/plugins）：245 个内置插件 · 市场目录 · cspkg · Worker 沙箱"]
        D2["原生核心（native/ergalics-core，Rust 编译 WASM；纯前端构建使用占位桩）"]
        D3["语言运行时 Worker：Pyodide（Python）· vendored webR 0.6.0（R，资源缺失时回退 IR 引擎）· 内置 IR 引擎（JavaScript）"]
    end
    L1 --> B1
    B1 --> C1
    B1 --> C2
    B1 --> L35
    B1 --> D1
    C2 --> D1
    D1 --> D2
    B1 --> D3
```

**分层约束**

| 层 | 允许依赖 | 禁止依赖 |
| --- | --- | --- |
| 界面层 | 核心服务、状态库、领域核心 | 直接操作运行时细节（一律经服务层） |
| 领域核心 | 纯 TS 标准库、内部模块 | DOM、React、浏览器专属 API |
| 核心服务 | 领域核心、浏览器 API | React 组件 |
| 运行时层 | 浏览器 API、WASM | 领域核心反向依赖 |

各层职责与技术选型：

| 层 | 职责 | 主要技术 |
| --- | --- | --- |
| 界面层 | 路由、工作台模块化外壳（多视图侧栏 + 中央标签区 + 按文件分派的编辑器）、三种编辑器、科研工具整页、对话框与引导 | React 19、react-router-dom 7（HashRouter） |
| 状态层 | 19 个领域状态文件与跨界面事件 | Zustand 5 |
| 核心服务层 | 横切服务（存储、i18n、主题、性能、沙箱、签名等） | 纯 TypeScript、IndexedDB、Web Workers、WebCrypto 之外的纯 TS 密码学实现 |
| 领域核心层 | 科学计算、科研工作流与可靠性内核，全部纯 TS 可 Node 单测 | 纯 TypeScript |
| 运行时层 | 插件注册与生命周期、沙箱执行、语言运行时、原生加速 | fflate（ZIP）、lz-string（压缩）、Rust 与 wasm-bindgen 0.2 |

`deploy` / `release` 工作流会把 Rust 核心编译为 WASM 并内嵌到发布的 Web 构建中，承担表/张量句柄、原生流水线算子与 Rust DAG 执行；CI `verify` 等未安装 Rust 工具链的纯前端构建则由 `scripts/make-wasm-stub.mjs` 生成占位桩，运行 TypeScript / 浏览器原生 WebGPU 路径，并在缺少 GPU 时回退到数学一致的 CPU 实现。

### 2.2 路由与页面组织

应用采用 HashRouter（静态部署兼容），全部路由懒加载并以 `location.pathname` 为 key 重放 `.route-stage` 入场动画。路由表：

| 路径 | 页面 | 说明 |
| --- | --- | --- |
| `/` | 欢迎页 | 硬件自检（WebGPU · WASM · IndexedDB）、四模式卡片、科研工具启动网格、最近项目 |
| `/workbench` | 工作台 | 标准 / 流程 / 积木 / 代码四模式容器；中央标签区容纳插件画布、文件预览、按文件分派的编辑器（`.py`/`.js`/`.r` → Monaco、`*.flow.json` → 流程图、`*.block.json` → 积木）与内嵌科研工具 |
| `/studio/:toolId` | 科研工具页 | 由 `RESEARCH_TOOLS` 注册表驱动，统一 ToolShell 外壳 |
| 旧哈希路径（如 `/#/signal`） | 重定向 | 客户端重定向到 `/studio/:toolId` |
| `/settings` | 设置 | 全局设置、主题市场、PWA 面板、存储管理 |
| `/plugin/:pluginId` | 插件视图 | 单插件详情 |
| `/share/:payload` | 分享 | 分享载荷渲染 |
| `*` | 重定向 | 回欢迎页 |

#### 2.2.1 科研工具注册表（RESEARCH_TOOLS）

`src/pages/research/toolRegistry.ts` 是科研界面的唯一事实来源：每个工具声明一次 `id`、`path`、`legacyPath`、图标、i18n 标题与描述键、分组、是否进入启动网格、是否要求项目上下文与懒加载组件，由 `/studio` 路由、顶栏启动器与欢迎页启动网格共同消费。

当前共 **37 个科研工具**，分七组：

| 分组 | 工具 |
| --- | --- |
| 测量与不确定性 measure | uncertainty（不确定性）、profiler（数据画像） |
| 建模与推断 model | model-lab（回归建模）、inference（Inference Forge）、model-inference（ONNX 推理）、sweeps（参数扫描） |
| 数据与图谱 data | sql（SQL 工作台）、lineage（数据血缘）、etl（ETL 清洗）、schema（模式检查）、synth（合成数据）、figures（Figure Studio）、analysis（快速分析）、cleaning（数据清洗）、files（工作区文件浏览） |
| 信号与扫描 signal | signal（信号实验室）、notebook（笔记本）、runs（运行历史） |
| 交付与复现 deliver | report（报告构建）、reprolock（复现锁）、supplement（补充材料）、course（课程模式）、gallery（作品长廊） |
| 写作与发表 publish | latex-editor（LaTeX 编辑器）、citation-manager（文献管理器）、collab-notebook（协作 Notebook）、preprint（预印本） |
| 通用小工具 utils | unit-convert（单位换算）、calc（计算器）、format-convert（格式转换）、sigfig（有效数字）、molar-mass（摩尔质量）、quick-stats（快速统计） |

其中快速分析 `analysis` 的 `inGrid` 为 `false`——它保留顶栏独立按钮入口，不占启动网格位；通用小工具组不要求项目上下文，可零门槛直接使用。新科研工具必须注册进该表并配置 `legacyPath`，禁止散落路由。

### 2.3 启动时序

应用启动遵循"先自检、再加载、后恢复"的固定顺序，任何一步的环境缺失都会如实报告而不是静默降级：

```mermaid
sequenceDiagram
    participant U as 用户
    participant W as 欢迎页
    participant P as 插件运行时
    participant S as 项目存储
    U->>W: 打开应用
    W->>W: 硬件自检（WebGPU · WASM · IndexedDB）
    W->>P: 进入工作台，自动加载 235 个核心插件
    P-->>W: 注册表就绪，市场目录呈现全部 245 个
    W->>S: 恢复上次项目或自动保存
    S-->>U: 工作台外壳就位，等待拖入数据
```

应用装配阶段还会执行 `initProjectStore` / `initExperimentStore` / `initLineageStore`，使项目、实验记录与血缘图在任何页面进入前就绪；`main.tsx` 另行预热插件签名模块（含公钥信任注册表）与 OPFS 迁移逻辑。

欢迎页的自检结果同时决定后续行为的"档位"：部署构建下已编译的 Rust WASM 核心承担受支持的流水线与 DAG 计算；纯前端占位桩构建下，WebGPU 可用则走 GPU 加速，不可用时插件以数学一致的 CPU 实现完成同样的计算，并显示当前后端与降级原因（详见 06 篇）。

### 2.4 状态管理

`src/stores/` 下共 **19 个文件**，承载全部应用状态；跨界的 UI 通信走一个小型类型化事件总线（`src/core/events.ts`），例如插件参数变化、宿主文件选择对话框等事件。状态库之间通过事件总线协作而非直接引用，避免环状依赖。

| 状态库 | 职责 |
| --- | --- |
| appStore | 宿主状态、横幅与通知、性能指标、面板开关 |
| projectStore | 当前项目、最近列表、保存与自动保存、分享、参数持久化 |
| pluginStore | 插件注册表、加载与激活生命周期、文件分发、宿主容器、内置插件加载失败重试 |
| settingsStore | GPU 模式、自动保存间隔、语言、PWA、主题包等偏好；语言以 i18n 模块为唯一权威源并双向订阅 |
| blockStore | 流程模式图状态、运行编排、节点输出缓存、运行取消 |
| editorStore | 积木与代码模式的会话（IR、代码文本、变量、控制台、语言），载入时逐字段净化 |
| analysisStore | 快速分析页的列选择、图型与分析结果 |
| researchStore | 科研工具页的公共上下文（当前文件、最近使用工具） |
| experimentStore | 实验运行记录的读写与筛选（IndexedDB runs 存储） |
| lineageStore | 数据血缘图的重建与查询 |
| chunkStore | 分块加载任务队列与进度 |
| figureStore | Figure Studio 的面板布局、图注与投稿检查状态 |
| notebookStore | 笔记本单元、执行状态与输出 |
| aiPanelStore | AI 助手面板的会话、模式（离线/在线）与授权状态 |
| commandPaletteStore | 命令面板（Ctrl+K）的开关与动作注册 |
| shortcutsStore | 键盘快捷键帮助对话框（ShortcutsDialog）的开关与条目注册 |
| tourStore / templateTourStore | 引导流程与模板引导的进度 |
| useFlowSync | 流程图 ↔ 共享 IR 的双向同步钩子，含注水签名守卫 |

项目生命周期：创建、打开、保存、自动保存与分享。项目格式为 `.clproj`，内容经 lz-string 压缩后存入 IndexedDB；积木程序、代码会话与笔记本单元全部持久化进项目文件，重新打开时完整恢复。项目同时以 Git 仓库为底座（`src/core/git`，isomorphic-git + LightningFS），侧栏 GitPanel 提供分支切换、变更审阅与一键暂存提交。流程图与积木程序另以 `.flow.json` / `.block.json` **工作区文件**（经 `src/core/vfs/`）持久化，文件资源管理器的按文件编辑器可直接打开编辑，旧的 `blockGraph` 项目字段仍兼容读取。分享链接由随机 UUID 标识，载荷在解析端做大小与结构双重校验，拒绝畸形数据。大文件场景下 `src/core/opfs.ts` 提供 OPFS 分块存储，`opfs-migration.ts` 负责把既有 IndexedDB 数据平滑迁移。

### 2.5 渲染管线

中央视口拥有三个绘图表面，宿主集中管理其可见性：

1. **共享 2D canvas**：所有 2D 插件（散点、折线、直方图、热力图、等值线、箱线、小提琴、桑基等）画在同一个画布上，由统一的 2D 视口抽象（`viewport2d`）提供快照式访问。
2. **DOM 容器**：供需要 DOM 元素的插件使用，也是沙箱插件经 OffscreenCanvas 转移后挂载画布的位置。
3. **宿主管理的 Three.js 3D 场景**：只有声明了 `renderToScene` 能力的插件激活时才按需创建，并配套轨道控制、灯光网格与尺寸自适应。

可见性判定流程：

```mermaid
flowchart TD
    A["插件被激活"] --> B{"插件声明 renderToScene 能力？"}
    B -- 是 --> C["创建或复用 Three.js 场景<br/>清除 2D 帧残留 · 相机自动适配"]
    B -- 否 --> D["立即隐藏 3D 场景<br/>2D 插件绘制到共享画布"]
    C --> E["轨道控制 · 灯光网格 · 尺寸自适应"]
    D --> F["参数面板绑定插件声明的参数表"]
```

这保证 3D 坐标系永远不会渗透进 2D 视图，反之亦然；端到端测试对两种视口的互斥有专门断言。三维数据侧另有 `src/core/mesh3d.ts`（三维网格数据管线，纯函数）与 `src/core/pointcloud-gpu.ts`（百万级点云的 GPU 预算与降采样策略）。

### 2.6 目录结构

`src/` 顶层目录为 blocks、components、core、editor、hooks、i18n、native、pages、plugins、stores、styles、theme、types。主要位置如下：

| 位置 | 内容 |
| --- | --- |
| src/core（根模块，42 个） | storage、events、settings、perf、logger、gpu、compute、gpu-kernels、wgsl、wasm、fileFormat、parse-tasks、parse-worker、worker-pool、scene3d、viewport2d、mesh3d、pointcloud-gpu、three-utils、sandbox、plugin-worker、pluginCache、cspkg、plugin-signing、crypto-primitives、dataFiles、exampleAssets、examples、download、opfs、opfs-migration、pwa、recentTools、site-links、citation、workspace-artifacts、boot、cpu-info、labHandoff、debut、lazyRetry、orientation（国际化词典另置于 src/i18n） |
| src/core（子目录，54 个） | stats、io、plot、repro、uncertainty、units、model、signal、sweep、profiler、sql、report、inference、experiment、lineage、chunked、cleaning、figure、notebook、package、gallery、course、templates、theme-pack、submit、bench、validation、errors、data-quality、ai、r、pyodide、chem、monaco、geo、git、markdown、plugin-tools、research、vfs、astro、raytrace、sanitize、ambience、audio、dataeng、fem、numerics、pdf、platform、publish、search、terminal、workspace |
| src/blocks | 流程模式区块系统：类型、注册表、编译器、执行器、ops 与 DataTable 运算、区块目录（catalog，63 个区块）、本地化（l10n）、渲染桥接（render.ts） |
| src/editor | 积木与代码模式：ir（types、validate、hash、serialize）、flow 与 block 的互转、block（Blockly 引擎、积木定义、工具箱、主题、示例）、code（解析与示例）、codegen（Python、R、JS 三个生成器）、runtime（解释器与 Studio API） |
| src/components | 工作台外壳组件（TopBar / ActivityBar / Sidebar / CentralArea / RightPanel / StatusBar / GitPanel）、按文件分派的编辑器（editor/fileEditors）、流程模式画布组件、积木与代码模式的编辑器面板组件、ScienceOutputStrip 科学输出条带、反馈与错误边界、图标集 |
| src/pages | welcome、workbench、studio、research（toolRegistry）、labs（16 个科研工具页组件）、figures、gallery、notebook、signal、sql、report、sweeps、utils、publish、settings、share、plugin、plugin-dialog |
| packages/plugins/src | 内置插件（builtin，245 个：235 个随启动自动加载 + 10 个趣味工具）、市场目录（marketplace.ts）、示例包（marketplace-demo-packages.ts）、分类表（categories.ts） |
| src/stores | Zustand 状态库（19 个文件） |
| src/hooks / src/i18n / src/styles / src/theme | 跨组件复用钩子（CPU 信息、模式同步、面板宽度）、中英双语词典与类型、全局样式表、主题基座 |
| src/types | 插件、项目、区块、编辑器与 DataTable 契约类型 |
| src/native | 构建生成的 WASM 绑定（不入库） |
| native/ergalics-core | Rust 原生核心（lib、device、buffer、compute、utils、numeric），编译为 WASM 与原生宿主绑定 |
| examples | 示例数据（data）、示例项目（projects，11 个 .clproj：8 个流程示例 + 3 个插件演示）、代码模式示例（code，9 个 Python 程序） |
| scripts | 约 50 个工程脚本：WASM 构建与占位桩生成、示例数据生成、签名 CLI、SBOM / CITATION 生成、部署合并，以及 1 个冒烟 + 13 个 verify 端到端脚本 |
| tests | Vitest 单元测试（483 个测试文件、5864 个用例，其中 5862 通过、2 个在无 GPU 环境跳过） |
| docs | VitePress 文档站与本技术文档目录（technical） |
| website | 官方站点（作品长廊 · 主题市场 · 插件市场），部署到 Pages 根路径 |

### 2.7 依赖规则与分包策略

- 界面层依赖状态层，状态层依赖核心服务与领域核心，核心服务层绝不导入界面层。
- 领域核心禁止访问 DOM 与 React，测试在 Node 环境运行（Vitest）；新能力优先落在 `src/core/` 的纯 TS 模块，再在 UI 层装配，禁止在组件内实现领域逻辑。
- 运行类操作（流程 / 积木 / 代码 / 笔记本 / 扫描 / 不确定性 / 建模 / 推断）必须通过事件总线汇入实验记录与血缘，禁止绕过。
- 插件契约（`src/types/plugin.ts`）是宿主与第三方代码之间唯一的共享词汇表；渲染桥接（`src/blocks/render.ts`）是区块系统唯一带副作用的模块，负责把可视化输出送进插件渲染器，使编译器与执行器保持可测。
- 重依赖全部懒加载分包：Blockly（约 828 KB）在首次进入积木模式时才拉取，TensorFlow.js 在首次点击训练时才拉取，Pyodide 运行时在首次运行 Python 时才引导，vendored webR 0.6.0（`public/webr/`）在首次运行 R 时引导、资源缺失时回退内置 IR 引擎，Monaco 与 DuckDB-WASM 同理；标准与流程模式的首屏不受影响。WASM 与 Blockly 媒体资源经自定义 Vite 插件同源 vendoring 到 `public/`，不依赖外部 CDN。
- 应用版本号经 `define.__APP_VERSION__` 从 package.json 注入，禁止硬编码。
- 错误边界按区域隔离（顶栏、状态栏独立包裹），边界重置通过递增 key 实现有界重试，避免错误死循环。

### 2.8 可观测性

| 设施 | 能力 |
| --- | --- |
| 性能监控（perf） | 帧时间与 GPU 时间聚合，超阈值时经通知系统提示用户而非静默卡顿 |
| 运行日志（logger 加 download） | 会话事件序列可导出为文件，用于问题反馈与回归定位 |
| 状态栏 | 常驻显示 GPU 可用性、当前引擎与性能指标，用户随时知道"现在是谁在算" |
| 基准套件（`src/core/bench/`） | 导入、GPU 内核、渲染帧率与内存四类基准，配合 `scripts/bench-*.mjs` 与 `budget-baseline.json` 在 CI 中做性能回归门禁（详见 08 篇） |
| 可靠性内核（`src/core/errors/`） | 结构化错误分类法、`Result` 类型、退避重试、去重错误注册表与全局 `error` / `unhandledrejection` 捕获，把"静默失败"转成可上报的事件 |

## 第三章 插件系统

### 3.1 宿主与插件的契约

每个插件实现统一的 `Plugin` 接口（`src/types/plugin.ts`）。`manifest`、`init`、`getParams` 为必选，其余方法均可选——宿主以可选调用探测，这正是第三方包可以只实现 `render` 就跑起来的原因：

| 方法 | 作用 |
| --- | --- |
| init / destroy | 初始化与销毁，宿主负责 GPU 安全的资源回收 |
| activate / deactivate | 激活与去激活，驱动 2D/3D 视口切换与残留帧清理 |
| render / updateParams | 绘制与参数更新（右侧面板响应式表单） |
| getParams / compute | 参数定义读取与计算（`compute` 带进度回调） |
| loadData / loadValidatedData / getSupportedFormats | 接收宿主分发的数据（`loadValidatedData` 直接接收经 Zod 校验与列映射后的结构化载荷）；声明支持的文件格式 |
| renderToScene | 3D 能力声明，激活时获得宿主 Three.js 场景句柄 |
| onProjectSave / onProjectLoad | 项目保存与加载后的生命周期钩子 |

#### 3.1.1 3D 插件标准接法：renderToScene 与 Scene3DHandle

3D 插件不自行创建渲染器，而是实现 `renderToScene(scene)` 获取宿主统一管理的 `Scene3DHandle`：成员即真实的 Three.js 对象（`scene` 根节点、预置机位的 `camera`、`controls` 轨道控制器、`renderer`），插件向其中添加网格与灯光并通过 `render()` 驱动渲染循环；`setVisible/isVisible` 保证非 3D 插件激活时三维坐标系不会渗入二维视口；`snapshot({ transparent: true })` 导出去除背景与参考物件的透明 PNG；`dispose()` 释放 GPU 资源并停止渲染循环。WebGL 不可用时自动回退 2D 提示。

#### 3.1.2 PluginApi：宿主提供的能力面

| 能力组 | 内容 |
| --- | --- |
| 本地化 | `locale`、`t()` 与语言切换订阅，参数面板随语言重建 |
| 状态上报 | `setStatus` 向状态栏上报 ready/computing/paused/loading/saving/error |
| 性能上报 | `reportGpuTime` 与 `reportDataScale` 进入性能监控与告警 |
| 通知 | `notify` 按严重级别的横幅与提示 |
| 日志 | `log` 输出到 `plugin:<id>` 作用域，随运行历史导出 |
| 取消与激活态 | `onCancel` 订阅状态栏取消；`isActive` 防止后台插件绘制共享画布 |
| 文件访问 | `openFile / readText / readBinary`（项目自有文件、内置示例与代码模式文件共享同一套逻辑） |
| 参数读写 | `getParam / setParam` 项目级持久化；`reload` 自恢复实例 |
| 临时缓存 | `cache` 插件作用域异步缓存，卸载即释放 |
| 文件保存 | `exportFile` 把文本/二进制保存到用户下载 |
| GPU 计算面 | `gpu`（createBuffer、write、read、compileKernel、run，详见 06 篇） |

#### 3.1.3 参数面板与控件

插件在清单中声明参数表，宿主据此自动生成本地化的响应式参数面板，支持八类控件：

| 控件 | 用途示例 |
| --- | --- |
| 范围（滑杆） | 引力常数、阻尼系数 |
| 下拉 | 场景预设、投影方式、调色板 |
| 数字 | 分箱数、步长 |
| 复选框 | 轨迹线、网格显示 |
| 文本 | 列名、标签 |
| 文件 | 附加数据选择 |
| 按钮 | 重新播种、导出 |
| 开关 | 运行 / 暂停之外的布尔状态 |

参数可声明 `group` 与 `inline`，同一组控件并排自动换行布局。

#### 3.1.1 数据契约（`dataSchema`）、预检列映射与在线数据编辑

为避免"用户不知道插件期望何种列结构、导错 CSV 直接抛异常、只能切到外部软件造表"的割裂体验，插件系统引入基于 **JSON Schema（Draft 2020-12）↔ Zod v4 双向生成** 的声明式数据契约（`src/types/dataSchema.ts`、`src/core/data-schema/`）：

- **纯 JSON 契约 + 共享语义预设**：内置 22 套高频共享预设（覆盖全部 22 个图表插件、全部 7 个统计学插件及 30+ 学科插件），支持通过 `PluginManifest.dataSchema` 或内置绑定表声明，不向首屏 bundle 引入 `zod`。
- **右侧面板契约卡片**：激活数据型插件后直接在参数上方呈现必填/可选列、数据类型、单位与范围约束，提供 **在线编辑 / 项目数据 / 上传文件 / 载入模板** 四个直达入口。
- **预检与智能列映射**：导入 CSV/TSV/JSON 时先由 Zod v4 执行严格校验（空值与 `NA` 绝不静默转 `0`）；表头不一致时通过 4 级打分自动映射或弹出交互式列映射窗口，违规时呈现精确定位到 `行号 · 列` 的错误诊断面板并可一键跳入修复。
- **双态在线数据编辑器**：插件内默认以画布底部可拖拽抽屉打开，支持 **300ms 防抖实时联动**（改数即时看画布与 `ScienceOutputStrip` 指标刷新），右上角可一键切换大浮窗且保留草稿。表格类支持 Excel/CSV 块粘贴（`Ctrl+V`）、撤销/重做与单元格级实时 Zod 校验；JSON 类内置 Monaco JSON Schema 补全与诊断。保存后自动同步全局项目数据（`project.data.files` + VFS `data/`），并广播给关联插件。
- **全局数据兼容感知**：顶栏「数据」弹窗根据当前激活插件自动标注项目文件的 `✓ 兼容` / `⇄ 需映射` / `✕ 不匹配` 徽章，并支持行内直达在线编辑。

#### 3.1.4 生命周期与懒加载

插件运行时统一编排生命周期；模块本身是懒加载的——注册表中先登记 manifest，模块代码只在加载该插件时经动态 `import()` 实例化，未加载的插件不占运行时资源：

```mermaid
flowchart LR
    A["注册（manifest 入注册表）"] --> B["加载（动态 import 模块实例化）"]
    B --> C["激活（视口判定 · 参数面板生成）"]
    C --> D["渲染与参数更新循环"]
    D --> E["去激活（资源保留 · 视口释放）"]
    E --> F["销毁（GPU 安全回收）"]
```

销毁时宿主回收插件持有的缓冲与事件监听；自动加载失败可重试：插件运行时把"初始化完成"作为状态机节点，失败后注册表不会进入就绪态，用户重试不会被误判为重复加载。

#### 3.1.5 导出

导出能力分两层：**画布级**由中央区的统一"导出"菜单承担——把当前激活插件的 2D 画布或 3D 场景下载为 PNG（3D 场景额外提供透明背景选项），或保存为工作区 `figures/` 下的文件（经 `src/core/vfs/`）；**数据级**由各插件在参数面板以按钮动作自声明（`exportCsv` 动作），把所属表格数据导出为 RFC-4180 CSV（UTF-8 BOM，仿真类带行数上限与抽样）。

### 3.2 245 个内置插件（19 个学科分组）

`BUILTIN_PLUGINS` 当前登记 245 个插件：235 个科学/分析类插件随启动自动加载，10 个趣味工具声明 `autoload: false` 按需手动加载。侧栏通过 `DISCIPLINE_BY_PLUGIN` 把注册表分成 19 个学科分组，未映射的第三方插件 ID 回落到"图表可视化"。

完整的逐插件清单——插件 ID、中英文名、一句话说明与自动加载标记——由 `docs/scripts/gen-plugin-catalog.mjs` 从各插件清单自动生成，见《[12 插件全表](./12-插件全表.md)》。本节只给出注册表总览与运行截图。

#### 3.2.1 学科分组总览

| 学科分组 | 分组 ID | 插件数 | 自动加载 | 手动加载 |
| --- | --- | ---: | ---: | ---: |
| 图表可视化 | `charts` | 22 | 22 | 0 |
| 数学与统计 | `math` | 31 | 31 | 0 |
| 物理模拟 | `physics` | 23 | 23 | 0 |
| 化学 | `chem` | 11 | 11 | 0 |
| 生物学 | `bio` | 13 | 13 | 0 |
| 医学与公共卫生 | `med` | 12 | 12 | 0 |
| 地理 | `geo` | 22 | 22 | 0 |
| 环境 | `env` | 13 | 13 | 0 |
| 天文 | `astro` | 8 | 8 | 0 |
| 材料学 | `materials` | 8 | 8 | 0 |
| 工程仿真 | `engineering` | 18 | 18 | 0 |
| 经济与金融 | `econ` | 7 | 7 | 0 |
| 心理与行为 | `psych` | 6 | 6 | 0 |
| 社会科学 | `socio` | 10 | 10 | 0 |
| 音乐与艺术科学 | `artsci` | 5 | 5 | 0 |
| 计算机科学 | `cs` | 7 | 7 | 0 |
| 数据与智能 | `data` | 12 | 12 | 0 |
| 特效渲染 | `fx` | 7 | 7 | 0 |
| 趣味工具 | `fun` | 10 | 10 | 10 |
| **合计** | 19 组 | **245** | **235** | **10** |

#### 3.2.2 运行截图集

下列 95 张截图取自内置插件载入示例数据后的真实运行画面，图注说明各自的输入与算法。

![散点图：三簇点云](../../assets/screenshots/plugins/scatter.png)

*散点图：三簇点云，第三列数值映射为颜色。*

![时间序列绘图：趋势折线](../../assets/screenshots/plugins/timeseries.png)

*时间序列绘图：趋势叠加噪声的折线。*

![桑基图：流量带](../../assets/screenshots/plugins/sankey.png)

*桑基图：按比例缩放的彩色流量带。*

![气泡图：气泡编码](../../assets/screenshots/plugins/bubble.png)

*气泡图：位置与大小编码三维数值。*

![3D 表面图：网格曲面](../../assets/screenshots/plugins/surface-3d.png)

*3D 表面图：高度场网格曲面。*

![热力图：Viridis 色带](../../assets/screenshots/plugins/heatmap.png)

*Viridis 热力图渲染二维数值网格。*

![3D 体素渲染：半透明球体](../../assets/screenshots/plugins/voxel-3d.png)

*3D 体素：半透明球体等值面。*

![柱状图：月度数据](../../assets/screenshots/plugins/bar_chart.png)

*月度数据的柱状图。*

![雷达图：五维指标](../../assets/screenshots/plugins/polar.png)

*雷达图：五维指标对比。*

![网络图：力导向布局](../../assets/screenshots/plugins/network.png)

*力导向网络图。*

![平行坐标图：鸢尾花](../../assets/screenshots/plugins/parallel.png)

*平行坐标图：鸢尾花数据。*

![矩形树图：层级数据](../../assets/screenshots/plugins/treemap.png)

*矩形树图：层级数据。*

![点云查看器：二维点云](../../assets/screenshots/plugins/point-cloud.png)

*二维点云渲染。*

![马尔可夫链：转移图与轨迹](../../assets/screenshots/plugins/stats-markov.png)

*马尔可夫链分析：转移图与轨迹模拟。*

![Zipf 定律：双对数拟合](../../assets/screenshots/plugins/stats-zipf.png)

*Zipf 定律：双对数词频拟合。*

![直方图：双峰分布](../../assets/screenshots/plugins/histogram.png)

*直方图：双峰分布。*

![小提琴图：内置箱线叠加](../../assets/screenshots/plugins/violin.png)

*小提琴图：内置箱线叠加。*

![箱线图：离群点](../../assets/screenshots/plugins/boxplot.png)

*箱线图：须线与离群点。*

![误差带图：均值置信区间](../../assets/screenshots/plugins/errorband.png)

*均值折线与半透明误差带。*

![QQ 图：偏离参考线](../../assets/screenshots/plugins/qqplot.png)

*QQ 图：样本偏离参考线。*

![中心极限定理：均值正态叠加](../../assets/screenshots/plugins/stats-clt.png)

*抽样均值分布叠加正态曲线。*

![傅里叶级数：方波部分和](../../assets/screenshots/plugins/math-fourier.png)

*傅里叶级数：方波部分和逼近。*

![复变函数域着色](../../assets/screenshots/plugins/math-domaincolor.png)

*复变函数域着色：f(z) 逐像素成像。*

![ODE 向量场与流线](../../assets/screenshots/plugins/math-odefield.png)

*ODE 向量场与流线积分。*

![电磁场：回旋加速器示例](../../assets/screenshots/plugins/electromagnetism.png)

*电磁场插件：在画布上拖动并释放电荷，电荷受库仑力与匀强磁场的洛伦兹力共同作用做回旋运动，磁场强度与方向可单独设置。*

![光学实验：棱镜色散](../../assets/screenshots/plugins/optics-prism.png)

*光学实验室：白光束经三棱镜折射发生色散，凸凹透镜与元件均可在画布上拖动，用于薄透镜成像与色散演示。*

![结构力学：桁架受力着色](../../assets/screenshots/plugins/structure-truss.png)

*结构力学插件：铰接桁架实时承重，杆件按轴力着色，超载时依次断裂直至整体垮塌，直观展示材料极限与失效传播。*

![二维伊辛模型：自旋构型与热容峰](../../assets/screenshots/plugins/physics-ising.png)

*二维伊辛模型：自旋构型与热容峰。*

![扩散方程：数值与解析解对比](../../assets/screenshots/plugins/physics-diffusion.png)

*扩散方程：数值解与解析解对比。*

![衍射实验室：单缝衍射条纹](../../assets/screenshots/plugins/physics-diffraction.png)

*衍射实验室：单缝衍射条纹。*

![轨迹运动学：抛体拟合与能量分解](../../assets/screenshots/plugins/physics-trajectory.png)

*轨迹运动学：抛体拟合与能量分解。*

![一维量子力学求解器：方势阱波函数](../../assets/screenshots/plugins/physics-schrodinger.png)

*一维薛定谔：方势阱波函数。*

![热机循环：奥托循环 p-V 图](../../assets/screenshots/plugins/physics-heatengine.png)

*热机循环：奥托循环 p-V 图。*

![粒子模拟：GPU 计算](../../assets/screenshots/plugins/particles.png)

*GPU 粒子模拟。*

![晶胞 · 3D 预览（Rutile，COD 1530150）](../../assets/screenshots/plugins/chem-crystal/cell3d.png)

*晶胞 · 3D 预览：加载 CIF 格式晶胞以球棍模型查看原子、周期性化学键与晶胞框，Rutile 示例含 8 个原子，并可结合有效组成与密度估算。*

![反应 · 自由反应动力学 3D](../../assets/screenshots/plugins/chem-reaction/md3d.png)

*自由反应动力学 3D：内置 NumPy / Langevin 引擎在设定温度与催化剂条件下积分真实轨迹——酯化反应（乙醇 + 乙酸）中键越过 Arrhenius 势垒断裂、自由基重组而成键，原子运动来自真实物理而非脚本动画。*

![酸碱滴定曲线：pH 突跃](../../assets/screenshots/plugins/chem-titration.png)

*酸碱滴定曲线：pH 突跃。*

![反应级数判定：积分法拟合](../../assets/screenshots/plugins/chem-reaction-order.png)

*反应级数判定：积分法线性化拟合。*

![Gray–Scott 图灵斑图](../../assets/screenshots/plugins/chem-turing.png)

*Gray–Scott 反应扩散图灵斑图。*

![酶动力学：Michaelis-Menten 饱和曲线 v=f(S)](../../assets/screenshots/plugins/bio-enzyme/saturation.png)

*酶动力学：以 v=f([S]) 饱和曲线对照无抑制 / 竞争性 / 非竞争性 / 反竞争性四种情形，并用 Levenberg-Marquardt 从含噪初速度数据反解 Vmax、Km，输出 kcat 与催化效率。*

![传染病分室模型：SEIR（N=100,000，R₀=2.8）](../../assets/screenshots/plugins/bio-epidemic/sirseir.png)

*传染病分室模型：确定性 SIR / SEIR 用经典 RK4 积分，图中 SEIR 显示 S/E/I/R 随时间演化，给出感染峰值时刻、总感染率（attack 92.1%）与群体免疫阈值。*

![序列比对：Needleman-Wunsch 全局比对（BLOSUM62）](../../assets/screenshots/plugins/bio-seqalign/alignment.png)

*序列比对：BLOSUM62 打分矩阵的双序列全局（NW）或局部（SW）比对与仿射空位罚分，图中给出两条蛋白序列的对齐、一致性 46.4%、9 个空位及 GC 分析。*

![群体遗传学：Hardy-Weinberg 平衡检验](../../assets/screenshots/plugins/bio-popgen/hwe.png)

*群体遗传学 HWE 检验：输入三个基因型计数，χ² 检验观察值与 HWE 期望值之差（图中 χ²=0.832、p=0.86），p ≥ 0.05 判定处于平衡。*

![群体遗传学：Wright-Fisher 遗传漂变（N=50，40 次重复）](../../assets/screenshots/plugins/bio-popgen/drift.png)

*群体遗传学遗传漂变：可复现的 Wright-Fisher 模拟，40 条轨迹展示等位基因频率的随机游走，记录固定 / 丢失次数与平均固定代数，支持可选隐性 / 加性 / 显性选择。*

![酶动力学：v–[S] 抑制拟合](../../assets/screenshots/plugins/bio-enzyme/inhibition.png)

*酶动力学：v–[S] 抑制拟合。*

![孟德尔 F₂ χ² 检验](../../assets/screenshots/plugins/bio-mendel.png)

*孟德尔 F₂ 分离比 χ² 检验。*

![Hodgkin–Huxley 神经元：动作电位与门控变量](../../assets/screenshots/plugins/bio-neuron.png)

*Hodgkin–Huxley 神经元：动作电位与门控变量。*

![Wright–Fisher 遗传漂变：40 条轨迹](../../assets/screenshots/plugins/bio-popgen/drift-replicates.png)

*Wright–Fisher 遗传漂变：40 条重复轨迹。*

![Needleman-Wunsch 全局比对](../../assets/screenshots/plugins/bio-seqalign/nw-global.png)

*Needleman–Wunsch 全局序列比对。*

![SEIR 传染病模型：分室曲线](../../assets/screenshots/plugins/bio-epidemic/seir.png)

*SEIR 传染病模型：分室时间曲线。*

![蛋白质相互作用：残基网络](../../assets/screenshots/plugins/protein-network.png)

*蛋白质相互作用：残基相互作用网络图。*

![药代动力学：药时曲线与治疗窗](../../assets/screenshots/plugins/bio-pk.png)

*药代动力学：药时曲线与治疗窗。*

![气候直方图：北京月度气温与降水](../../assets/screenshots/plugins/climatograph.png)

*气候直方图：以气温折线（左轴）+ 降水柱状（右轴）双轴绘制月度气候图，图上北京自动汇总年均温 12.7 ℃、年降水 527 mm、年较差 29.9 ℃并判读气候类型。*

![人口金字塔：中国 2020](../../assets/screenshots/plugins/population-pyramid.png)

*人口金字塔：背靠背年龄性别分组（左男右女），自动计算 0-14 / 15-64 / 65+ 占比、性别比（105.7）并判读增长型 / 稳定型 / 缩减型结构。*

![空间插值：IDW 对 31 个站点的网格化](../../assets/screenshots/plugins/spatial-interpolation.png)

*空间插值：将离散站点观测值网格化——图中 IDW（p=2）对 31 站点生成热力面与等值线，附 LOOCV 交叉验证 RMSE / MAE 与 Moran's I 空间自相关检验。*

![投影变形：Mollweide 等积投影上的 Tissot 圆](../../assets/screenshots/plugins/projection-distortion.png)

*投影变形（Tissot 圆）：在七种投影下绘制世界海岸线与 Tissot 变形圆，圆面积比表征面积变形、扁率表征角度（形状）变形；图中为保持等积性质的 Mollweide 投影。*

![DEM 地形分析：3D 网格视图](../../assets/screenshots/plugins/terrain-3d-mesh.png)

*DEM 地形分析（3D Mesh 视图）：解析 ESRI ASCII Grid 高程数据，三维曲面按高程设色、垂直夸张系数可调，并可叠加等高线。*

![DEM 地形分析：坡度视图与等高线叠加](../../assets/screenshots/plugins/terrain-slope.png)

*DEM 地形分析（坡度视图）：按 Horn 法计算坡度（0-72°）并叠加等高线，另一模式给出山体阴影，用于提取地形坡度与坡向。*

![GPX 轨迹分析：轨迹按海拔着色 + 海拔-距离剖面](../../assets/screenshots/plugins/gpx-track.png)

*GPX 轨迹分析：解析 GPX 轨迹点，左图按海拔着色显示路径（46 点、11.19 km、+217 m / −217 m），右图绘制海拔-距离剖面，并统计总里程与累计爬升 / 下降。*

![交互地球仪（3D）：自然地球海岸线 + 球面 Tissot 圆](../../assets/screenshots/plugins/globe-3d.png)

*交互地球仪（3D）：可拖拽旋转、滚轮缩放的真三维地球仪，Natural Earth 110m 海岸线贴于球面，叠加球面 Tissot 变形圆并支持自动自转。*

![距离与面积量算：多段线测距 + 标准差椭圆](../../assets/screenshots/plugins/standard-deviation-ellipse.png)

*距离与面积量算：画布点选加点后逐段给出大圆距离与累计里程，对 ≥3 点还可计算标准差椭圆（SDE a / b 半轴与方位角）与围合面积——图中为长江沿岸 6 城测距与标准差椭圆。*

![太阳高度与昼夜长短](../../assets/screenshots/plugins/geo-solar.png)

*太阳高度与昼夜长短：全年昼长曲线。*

![距离与面积量算](../../assets/screenshots/plugins/geo-measure.png)

*距离与面积量算：测距与测面。*

![投影变形：Mollweide 投影 Tissot 圆](../../assets/screenshots/plugins/tissot-mollweide.png)

*投影变形：摩尔威德投影的 Tissot 圆。*

![气候直方图：开罗](../../assets/screenshots/plugins/climatograph-cairo.png)

*气候直方图：开罗月度气温与降水。*

![放射性碳定年：校准曲线](../../assets/screenshots/plugins/geo-carbondating.png)

*放射性碳定年：IntCal20 校准曲线。*

![土壤水分特征曲线拟合](../../assets/screenshots/plugins/geo-soilwater.png)

*土壤水分特征曲线拟合。*

![SCS 降雨径流：过程线](../../assets/screenshots/plugins/geo-hydrology.png)

*SCS 降雨径流过程线。*

![空气质量评价：AQI 分日柱状图](../../assets/screenshots/plugins/env-aqi.png)

*AQI 分日柱状图。*

![生物多样性：物种丰度堆叠](../../assets/screenshots/plugins/env-biodiversity.png)

*三样点物种丰度堆叠。*

![污染物扩散：高斯烟羽浓度场](../../assets/screenshots/plugins/env-plume.png)

*高斯烟羽地面浓度。*

![3D 全球环境：反照率图层](../../assets/screenshots/plugins/env-earth3d.png)

*3D 地球反照率层。*

![水质评价：指标雷达图](../../assets/screenshots/plugins/env-water.png)

*水质雷达图与 WQI 评级。*

![温室效应模拟：0D 能量平衡](../../assets/screenshots/plugins/env-greenhouse.png)

*温室效应模拟：零维能量平衡 ΔT。*

![碳循环推演：箱式模型](../../assets/screenshots/plugins/env-carbon.png)

*碳循环推演：四碳库箱式模型。*

![捕食者-猎物：相轨线](../../assets/screenshots/plugins/env-predator-prey.png)

*捕食者-猎物：Lotka–Volterra 相轨线。*

![天文 CCD 管线：模拟星场与源检测圈](../../assets/screenshots/plugins/astro-pipeline.png)

*天文 CCD 管线：模拟星场与源检测圈。*

![凌星光变拟合：光变曲线与相位折叠](../../assets/screenshots/plugins/astro-transit.png)

*凌星光变拟合：光变曲线与相位折叠。*

![赫罗图：色-星等散点与主序参考线](../../assets/screenshots/plugins/astro-hrdiagram.png)

*赫罗图：色-星等散点与主序参考线。*

![XRD 图谱：衍射峰与 d 值标注](../../assets/screenshots/plugins/mats-xrd.png)

*硅样品 XRD 衍射峰与 d 值标注。*

![热分析：DSC/TGA 曲线](../../assets/screenshots/plugins/mats-thermal.png)

*DSC/TGA 失重台阶曲线。*

![平面桁架 FEA：轴力着色与变形](../../assets/screenshots/plugins/eng-truss.png)

*平面桁架 FEM 轴力着色与变形叠加。*

![控制系统实验室：阶跃响应与 Bode 图](../../assets/screenshots/plugins/eng-control.png)

*控制系统：阶跃响应与 Bode 图。*

![直流电路：节点电压与拓扑](../../assets/screenshots/plugins/eng-circuit.png)

*直流电路：节点电压与拓扑图。*

![Black-Scholes：期权价与 MC 收敛](../../assets/screenshots/plugins/econ-blackscholes.png)

*BSM 期权价曲线与蒙特卡洛收敛。*

![空间囚徒困境：策略网格](../../assets/screenshots/plugins/econ-evogame.png)

*空间囚徒困境策略网格与合作率。*

![简单反应时：直方图与箱线图](../../assets/screenshots/plugins/psych-rt.png)

*反应时直方图与箱线图。*

![图像处理：锐化前后对比](../../assets/screenshots/plugins/data-imageproc.png)

*图像处理锐化前后对比。*

![黑洞 · 3D 光线追踪](../../assets/screenshots/plugins/fx-blackhole.png)

*黑洞 · 3D 光线追踪渲染。*

![水波 · 3D 流体：三维水面](../../assets/screenshots/plugins/fx-water.png)

*水波 · 3D 流体：三维水面波动。*

![星空 · 夜天渲染器：银河星空](../../assets/screenshots/plugins/fx-stars.png)

*星空 · 夜天渲染器：银河星空渲染。*

![配色探索器：色板色阶](../../assets/screenshots/plugins/fun-palette.png)

*调色板 12 色阶。*

![科赫雪花：迭代分形](../../assets/screenshots/plugins/fun-koch.png)

*科赫雪花 6 层迭代。*

![巴恩斯利蕨：IFS 分形](../../assets/screenshots/plugins/fun-barnsley.png)

*巴恩斯利蕨 30 万点。*

![谐振记录仪：摆线艺术](../../assets/screenshots/plugins/fun-harmonograph.png)

*谐振记录仪缠绕摆线。*

### 3.3 科研级元数据、科学输出与 Figure Studio 联动

#### 3.3.1 manifest.research 四级研究就绪度

插件清单可声明 `research` 元数据（`PluginResearchMeta`），在插件市场与详情界面渲染为分级徽章；不声明即不评级（第三方包默认无徽章）。四个层级为：

| 层级 | 含义 |
| --- | --- |
| research | 文献算法 + 参考解对拍 + 真实残差认证 + 基准/测试 |
| quasi-research | 真实数据输入与正确内核，可能尚缺部分科学输出/诊断/复现钩子 |
| demonstration | 可加载数据，但输出以可视为主、无数值结论 |
| educational | 参数滑杆驱动、内置/近似数据或零维模型，仅作教学演示 |

字段包括：`tier`（上述四级之一）、`units`（关键量的物理单位，如 `{ length: 'm', time: 's' }`）、`benchmarks`（可在插件内运行的验证基准场景 id）、`reproducible`（同一种子与输入下结果确定）、`notes`（随徽章展示的适用范围说明）。`.cspkg` 清单校验会拒绝未知层级；声明 research 级的包必须携带非空 `benchmarks`（同时覆盖 `reproducible: true` 的声明）。

#### 3.3.2 统一科学输出总线

`src/core/research/scienceOutput.ts` 是纯 TypeScript 的结构化科学输出总线：插件在"计算然后绘制"之外，把拟合质量、残差、置信区间、收敛/守恒诊断等数值结论以 `ScienceMetric`（key/label/value/unit/severity/hint）发布（`setScienceOutputs`），`ScienceOutputStrip` 订阅后渲染在视口旁的专属条带内。指标按插件 id 存放，切换插件自动换显对应结论；插件无有效结果时清空发布，保证过期结论不残留。数值格式化采用自适应精度（4 位有效数字，极值转指数），NaN/Infinity 显示为"—"而非静默。

#### 3.3.3 发送到 Figure Studio

科研级套件插件（化学、物理、工程、生物与环境、地学、数学、统计、经济与心理、天文与数据九个套件共 32 个）与 8 个地理插件均提供"发送到 Figure Studio"按钮动作：把当前分析组装为多面板科研图组（含中英双语标题与图注、公式标注）一键送入图表工作台；两个求解器插件（电磁谐振特征值求解器、1D-3D 双向耦合求解器）亦支持。可视化插件组（散点、时间序列、直方图、柱状图、热力图、等值线图、误差带图、QQ 图、箱线图、小提琴图、气泡图、平行坐标、矩形树图、网络图）同样提供该动作，发送由当前数据生成的矢量 `PlotSpec`；Figure Studio 无法表达的编码（气泡尺寸、误差带填充、树图嵌套布局、节点旁文本）会在双语图注中明确说明。集中桥接在 `packages/plugin-sdk/src/bridges/figureSheet.ts` 的 `pushPanelsToFigure`：创建图组表 → 逐面板加入（336×252 标准面板、三列行优先、a/b/c 面板标签）→ 附加双语 caption → 通知用户；无数据或无打开项目时给出明确提示而不是静默失败。

### 3.4 市场目录与两级加载

市场目录（`packages/plugins/src/marketplace.ts`）把每个内置插件以精选标签、流行度与分类筛选（科学、趣味、工具）的形式呈现，社区"敬请期待"条目以占位符列出；`marketplace-demo-packages.ts` 提供可真正安装的签名示例包，使"签名 → 信任 → 沙箱安装"全流程可在界面中演练。加载策略分两级：

```mermaid
flowchart LR
    A["应用启动"] --> B["自动加载 235 个插件"]
    A --> C["10 个趣味工具插件保持未加载"]
    C --> D["用户从插件面板或市场标签页手动加载"]
    B --> E["注册表就绪<br/>首屏保持轻量"]
    D --> E
```

内置注册表的每条记录声明 manifest、`autoload` 标志与动态 `import()` 加载器：模块代码只在加载该插件时才拉取，未加载的插件只占一条 manifest 记录。

### 3.5 第三方包（.cspkg）、沙箱与签名

`.cspkg` 包是包含 `manifest.json`、入口模块与资源的 ZIP 压缩包（fflate 打包）。加载前先做清单校验（`src/core/cspkg.ts`）：必填字段、插件 id 格式、入口路径必须是包内相对路径（拒绝 `..`、绝对路径与盘符）与沙箱枚举；归档键名会归一化，路径穿越键与绝对路径键被丢弃，压缩包超大在解压前即被拒绝（防 zip 炸弹）。清单声明 `sandbox` 字段：

```jsonc
{
  "id": "com.example.analyzer",
  "name": "Analyzer",
  "version": "1.2.0",
  "author": "Example Corp",
  "description": "…",
  "entry": "dist/index.js",
  "sandbox": "isolated",        // "isolated"（默认）| "trusted"
  "formats": [{ "extension": ".dat" }]
}
```

- **isolated（默认）**：入口代码运行在 Web Worker 内，拥有独立全局作用域，无法访问宿主页面的全局变量、DOM 与状态库；画布渲染通过转移的 OffscreenCanvas 完成，宿主与 Worker 之间只走类型化 RPC 协议（`src/core/sandbox.ts` 与 `src/core/plugin-worker.ts`）。
- **trusted**：在宿主上下文中执行，拥有完整 DOM 访问权，仅建议用于自研包。

第三方插件加载与通信流程：

```mermaid
sequenceDiagram
    participant U as 用户
    participant H as 宿主（cspkg 加载器）
    participant V as 清单与签名校验
    participant W as Worker 沙箱
    U->>H: 选择 .cspkg 文件
    H->>V: 解压并校验 manifest 与签名
    V-->>H: 校验通过（id 格式、入口路径、沙箱枚举、信任来源）
    H->>W: 在 Worker 内执行入口模块
    W-->>H: 通过 postMessage RPC 上报渲染与状态
    H-->>U: 画布经 OffscreenCanvas 呈现
```

#### 3.5.1 包签名与信任注册表

签名能力回答"**这个包是谁发布的**"，与沙箱回答的"**它运行时能做什么**"互相独立——合法签名不会削弱沙箱隔离。

| 环节 | 实现 |
| --- | --- |
| 算法 | Ed25519（RFC 8032）与 SHA-256（FIPS 180-4），纯 TypeScript 在 BigInt 上自实现，不依赖 WebCrypto（各浏览器与 Node 对 Ed25519 支持不齐） |
| 签名载荷 | 规范化后的包载荷：manifest 递归排序键、去空白、丢弃 undefined 的稳定 JSON 加入口字节；签名 CLI 与浏览器校验端字节级一致 |
| 指纹 | `ed25519:<hex32>`——公钥 SHA-256 的前 16 字节 |
| 信任模型 | `verifyPackageSignature` 返回结构化结果，结论含 `unsigned` / `untrusted-key` / 通过三类；未签名包默认拒绝，未知密钥的合法签名提示用户核对指纹后显式信任 |
| 信任注册表 | 内置官方公钥常量 `OFFICIAL_TRUSTED_KEYS`，用户新增的受信密钥经 `storage.ts` 持久化，IndexedDB 不可用时优雅降级 |
| 工具链 | `node scripts/sign-cspkg.mjs --genkey <keyfile>` 生成密钥对；`<package-dir> --key <keyfile>` 签名产出 .cspkg；`--verify <file.cspkg> [--trust <keyfile>]` 复验 |

已知限制（如实记录）：Worker 与页面共享同源的 IndexedDB；当 Worker 不可用时的遗留回退方案（`new Function` 加遮蔽全局变量）只是尽力而为的近似，并非安全边界，回退启用时界面会明确告警。

### 3.6 文件路由与示例数据

用户把任意文件拖入中央区或插件列表时，宿主按魔数与扩展名（可选 WASM 辅助检测）识别格式并路由到匹配插件：

```mermaid
flowchart TD
    A["文件拖入中央视口"] --> B["读取文件头（魔数）"]
    B --> C["扩展名辅助匹配"]
    C --> D{"科研二进制格式？"}
    D -- 是 --> E["科研数据调度器<br/>（HDF5 · NetCDF · FITS · Zarr · Parquet）"]
    D -- 否 --> F{"唯一匹配插件？"}
    E --> F
    F -- 是 --> G["直接路由并激活"]
    F -- 否 --> H["弹出选择对话框由用户决定"]
    G --> I["示例数据对话框可一键加载该插件附带的示例数据"]
    H --> I
```

导入对话框本身也按文件格式过滤，未识别的文件不会进入解析器。大文件在进入解析前会先经 `src/core/chunked/` 的行窗口读取与内容指纹，配合 `parse-worker.ts` 与 `worker-pool.ts` 把解析放到 Worker 池中执行，避免阻塞主线程。

示例数据经 `examples` 模块统一注册（`src/core/examples.ts` 的 `BUILTIN_EXAMPLES`，每条记录把示例文件映射到插件 id）并在顶部栏"示例数据"对话框中按插件展示；`examples/data/` 含 189 个数据文件，`examples/projects/` 含 11 个 `.clproj` 示例项目，`examples/code/` 含 9 个 Python 示例程序。内容指纹（`citation.ts` 与存储层共用）让同一份数据的重复导入可被识别与复用。

## 第四章 四大工作模式

### 4.1 标准模式

默认落地体验。工作台为模块化外壳：顶栏（品牌与项目下拉、四模式切换、数据与科研入口）、左侧活动栏在文件、Git 与插件三个视图间切换（侧栏可调宽、可收起）、中央标签区（激活插件画布、文件预览、按文件分派的编辑器与内嵌科研工具以标签页共存，首次启动为拖放区）、右侧参数面板（把激活插件声明的参数转成响应式表单），状态栏常驻显示 GPU 可用性与性能指标。文件拖入后由宿主按魔数与扩展名路由，多插件匹配时弹选择框。

顶栏动作按语义分簇，以分隔线区隔：项目名下拉（上半区切换最近项目，下半区集中新建 / 打开 / 打开文件夹 / 重命名 / 另存为 / 删除 / 导出日志）、`[标准 | 流程 | 积木 | 代码]` 模式开关（旁有 IR 同步状态点）、`[数据 | 示例]` 数据簇（数据按钮带项目文件数徽标）、`[保存 | 分享]` 项目簇、`[分析 | 科研▾]` 科研簇（科研启动器按学科分组列出 25 个启动网格工具，支持搜索过滤与最近使用，见 05 篇）、右侧全局图标簇（命令面板、快捷键、AI 助手、引导、性能、语言、主题，窄屏折叠进 ⋯ 溢出菜单）。

适合"我已经知道哪个插件能回答我的问题，只想把文件指给它"的场景。

![标准模式](../../assets/screenshots/platform/mode-standard-welcome.png)

*标准模式：模块化外壳工作台，中央标签区承载插件画布、文件预览与编辑器，右侧参数面板实时联动，是默认探索入口。*

### 4.2 流程模式（Flow）

可视化数据流管线编辑器。左侧调色板、中间画布（节点加边）、右侧参数编辑器、底部结果预览。整个图持久化为工作区文件 `.flow.json`（`{ version, kind: 'ergalics-flow', graph }`，经 `src/core/vfs/` 写入），由文件资源管理器的流程编辑器打开，旧的 `blockGraph` 项目字段仍兼容读取，并共享 `.clproj` 的自动保存与分享管线。

#### 4.2.1 区块目录（63 个内置区块）

| 类别 | 数量 | 区块 |
| --- | --- | --- |
| 数据源 source | 4 | 示例数据、随机数据生成、网格生成、文件加载 |
| 变换 transform | 5 | 列选取、列重命名、新增列、归一化、排序 |
| 过滤 filter | 3 | 数值范围过滤、条件值过滤、Top-K 选取 |
| 数学 math | 6 | 加、减、乘、除（列对列或列对标量）、平方根、绝对值 |
| 统计 stats | 14 | 摘要统计、直方图分箱、单样本 / 独立双样本 / 配对 t 检验、单因素方差分析、Mann-Whitney U 检验、卡方独立性检验、相关分析、Cohen's d 效应量、多重比较校正、Bootstrap、蒙特卡洛传播、MCMC 采样 |
| 单位 units | 2 | 量纲换算（units.convert）、量纲一致性检查（units.check） |
| 可视化 viz | 25 | 散点、折线、直方图、二维点云、三维曲面、等值线、网络、桑基等（经渲染桥接走插件出图） |
| 绘图 plot | 4 | 折线、散点、直方图、柱状（出版级绘图引擎渲染） |

`viz.*` 与 `plot.*` 的分工是刻意的：`viz.*` 把 `RenderedView` 交给**插件渲染器**，与标准模式看到的是同一个插件；`plot.*` 走 `src/core/plot/` 的**纯 TS 矢量引擎**，产出可直接导出 SVG / PDF 的出版级图。数学与统计区块直接调用 `src/core/stats` 与 `src/core/units` 的纯函数实现（详见 07 篇）；区块元数据（名称、描述）内建中英双语，经 `src/blocks/l10n.ts` 统一解析，新增语言是纯数据改动。

控制流区块（if/else、repeat、parallel）刻意推迟——`BlockInstance` 上的 `region` 接缝已就位，后续可作为扩展嵌入而非重构。

#### 4.2.2 编译器与执行器

编译器是一个纯函数：结构校验（端口匹配、必需输入、类型兼容）、环检测、Kahn 式拓扑排序，错误以结构化 `diagnostics` 返回，画布据此绘制红色边与内联诊断条，全程不抛异常。

执行器带节点级增量缓存与脏值传播失效：修改单个区块的参数，只有它及其下游会重新执行。运行支持取消与并发去重——重复触发运行不会产生并行执行，取消会真正终止进行中的计算节点。

```mermaid
flowchart LR
    A["区块图<br/>（节点 + 连线）"] --> B["编译器（纯函数）<br/>校验 · 拓扑排序 · 诊断"]
    B -- 有错误 --> C["画布绘制红色边与诊断条"]
    B -- 通过 --> D["执行器<br/>增量缓存 · 脏值传播 · 可取消"]
    D --> E["逐节点输出缓存"]
    E --> F["渲染桥接（唯一副作用）"]
    F --> G["RenderedView 送入插件渲染器<br/>DataTable 渲染为只读表格<br/>Scalar 内联显示"]
```

#### 4.2.3 结果预览

底部预览随所选节点输出类型自适应：`RenderedView` 走既有插件渲染器（散点、直方图等）；`plot.*` 区块产出的 `svg-plot` 矢量视图以独立 SVG 就地渲染，可直接导出 SVG / PDF；`DataTable` 输出（如 `stats.summary`、`stats.histogram` 的分箱结果）渲染为只读表格，使非可视化输出也看得见；`Scalar` 内联显示。管线有多个输出时由芯片切换器选择检视节点。

![流程模式](../../assets/screenshots/platform/mode-flow.png)

*流程模式：以 DAG 管线连接数据源 / 变换 / 统计 / 可视化区块，编译后增量执行、就地预览。*

#### 4.2.4 示例管线

8 个流程示例项目以真实 `.clproj` 文件存放在 `examples/projects`（同目录另有 3 个插件演示项目，见 01 篇），构建期经 `import.meta.glob` 自动发现，新增示例只需放入文件并在元数据表登记：

| 示例 | 主题 |
| --- | --- |
| block-01-signal-analysis | 信号分析 |
| block-02-random-distribution | 随机分布 |
| block-03-grid-scatter | 网格散点 |
| block-04-range-filter | 范围过滤 |
| block-05-dual-pipeline | 双管线对比 |
| block-06-topk-pipeline | Top-K 选取 |
| block-07-binning-stats | 分箱统计 |
| block-08-normalize-grid | 归一化网格 |
| crystal-lattice-demo | 晶格演示 |
| particles-demo | 粒子演示 |
| point-cloud-demo | 点云演示 |

全部 8 个流程示例都通过共享 IR 解释器执行，并由 `examples-roundtrip` 单元测试逐一验证。

### 4.3 积木模式（Blockly）

类 Scratch 的积木编辑器，面向学习者与想要命令式体验的用户。唯一执行入口是绿色"运行时"帽子区块，帽子下方未连接的孤立区块永不运行，从根本上杜绝"误执行破损代码"。40 种内置积木按十个类别组织：

| 类别 | 积木 |
| --- | --- |
| 开始 | 运行时帽子区块（唯一入口） |
| 数据 | 载入 CSV、载入 XYZ、随机数、范围、列表、列表取值 |
| 变量 | 赋值与读取 |
| 运算符 | 数字 / 文本 / 布尔 / 空值字面量、算术、比较、逻辑、一元 |
| 变换 | 归一化、排序、列选取、过滤、添加列 |
| 统计 | 摘要、直方图 |
| 绘图 | 散点、折线、直方图、点云 |
| 控制流 | 如果、重复、当循环、遍历、跳出、继续 |
| 函数 | 定义、返回、调用 |
| 工具 | 打印、原始文本 |

![积木模式](../../assets/screenshots/platform/mode-block.png)

*积木模式：类 Scratch 画布以帽子区块启动脚本，积木拼图编译为共享 IR 执行。*

技术要点：

- Blockly 13 驱动画布，包为懒加载分包（约 828 KB），不影响标准与流程模式首屏；媒体资源同源 vendoring，不依赖 CDN。
- 区块名称、提示、下拉选项与工具箱类别经 Blockly 的 `BKY_*` 键系统本地化，切换语言时以重新标注的积木重建工作区，有专门单元测试（`tests/editor/block-i18n.test.ts`）验证。
- 运行按钮提供实时结果预览、变量面板与控制台面板三张卡片。
- 5 个内置示例程序（星系散点图、温度折线图、随机数直方图、标准化后散点、循环打招呼）位于 `src/editor/block/samples.ts`，经顶栏"示例"对话框加载。
- 积木图编译为共享 IR 后由内置解释器执行，解释器调用与代码模式相同的 Studio API。

### 4.4 代码模式（Monaco · Python / R / JavaScript）

真正的脚本编辑器。工具栏提供 **Python / R / JS** 分段语言开关与一个引擎徽标，明示当前缓冲区将由谁执行。

| 语言 | 执行引擎 | 说明 |
| --- | --- | --- |
| Python | Pyodide Web Worker 中的完整 CPython | 自由语法（推导式、f-string、可导入包），`studio` 作为正经可导入模块注入，支持 REPL 单表达式求值 |
| R | vendored webR 0.6.0 运行时（`public/webr/`，资源缺失时回退 IR 引擎） | 优先由真实 R 解释器执行；webR 资源缺失或 `studio.*` 桥接降级时回退到共享 IR 引擎；`<-` 赋值 |
| JavaScript | 进程内 IR 引擎 | 缓冲区解析为共享 IR，由与积木模式相同的解释器执行；`const/let/var` 声明 |

公共能力：

| 能力 | 行为 |
| --- | --- |
| studio 接口跨语言一致 | `load / random / range / exampleData / grid / normalize / sort / select / addColumn / addConstantColumn / filter / filterRange / topK / renameColumn / summary / histogram / plot / print / notify / getParam / setParam`。`studio.plot(...)` 经渲染桥接落到与流程模式 `viz.*` 区块完全相同的插件 |
| 一键语言互译 | 切换语言标签时弹出"语言切换预览"悬浮对话框，以内置 Monaco 编辑器呈现可编辑的参考翻译：可直接修改译文后点"应用"换入新语言，或点"放弃并清空"从空白开始，或"取消"留在原语言；放弃清空后出现一条"撤销清空"提示条，一键恢复切换前的代码。切换流程带防清空守卫——翻译结果为空时绝不静默清空非空缓冲区，只有显式"放弃并清空"经一次性放行标记真正清空 |
| 中断 | 停止运行会终止并重启 Worker，失控循环不会卡死页面；Worker 的引导地址与引导 Promise 做了记忆化，重启不重复初始化 |
| 快捷键 | `Ctrl/⌘ + Enter` 运行缓冲区（并停止进行中的 Python 任务）；键盘输入防抖 150 ms 后同步回 IR，使积木与流程在打字过程中保持实时 |
| DSL 边界显式化 | R / JS 解析器无法建模的语句保留为原始代码节点，运行时跳过并在控制台报告一次计数；完整语法随时在 Python 标签页可用 |

| 方法 | 说明 |
| --- | --- |
| load | 装载项目数据文件为表格 |
| random / range / exampleData / grid | 生成随机数、整数序列、内置示例与网格数据 |
| normalize / sort / select / addColumn / addConstantColumn / filter / filterRange / topK / renameColumn | 表格变换 |
| summary / histogram | 摘要统计与分箱 |
| plot | 绘图（经渲染桥接走插件渲染器） |
| print / notify | 控制台输出与通知 |
| getParam / setParam | 项目参数读写 |

9 个示例程序以真实文件存放在 `examples/code`（EDA 管线、蒙特卡洛估圆、信号分析、遥测探索、星系散点、随机直方图、范围循环、添加列绘图、归一化过滤），经"示例"对话框加载。

![代码模式](../../assets/screenshots/platform/mode-code.png)

*代码模式：Monaco 编辑器 + 控制台 / 变量面板，Python 运行于 Pyodide Worker，注入 `studio` 模块。*

### 4.5 三模式互转（共享 IR）

IR（`src/editor/ir`，含校验、哈希与序列化）是积木、流程、代码三种模式的唯一事实来源，各模式与 IR 之间都有纯函数往返转换：

| 转换 | 模块 |
| --- | --- |
| IR 与流程 DAG 互转 | `src/editor/flow/convert.ts`（irToFlow、flowToIR，Kahn 拓扑排序，参数与区块目录 1:1 对齐） |
| Blockly JSON 与 IR 互转 | `src/editor/block/convert.ts` |
| 代码缓冲区解析回 IR | `src/editor/code/parse.ts`（无法解析的行保留为原始代码节点） |
| IR 生成代码 | `src/editor/codegen`（Python、R、JS 三个生成器） |
| IR 直接解释执行 | `src/editor/runtime/interpreter.ts`（调用与流程区块相同的 Studio API） |

```mermaid
flowchart TD
    IR["共享 IR<br/>（校验 · 哈希 · 序列化）"]
    FL["流程模式 DAG"] <--> IR
    BL["积木模式 Blockly JSON"] <--> IR
    CD["代码模式缓冲区<br/>Python / R / JavaScript"] -- 代码解析 --> IR
    IR -- 代码生成 --> CD
    IR -- 解释执行 --> SA["Studio API<br/>load · transform · stats · plot"]
    SA --> RB["插件渲染桥接"]
```

在流程模式搭一条管线，切到积木就能看到同样的逻辑以积木呈现，跳到代码就能看到生成的 Python；反向亦然。流程编辑会**合并**进 IR 而不是把它拍平（`mergeFlowIR`）：print / loop / if / function 语句留在原位，只替换 DAG 节点；`src/stores/useFlowSync.ts` 中的图签名守卫会忽略注水产生的防抖回声，使反复切换模式不会丢失节点。

代码生成器按目标语言处理方言差异：Python 生成器输出真实 Python 语法，R 生成器处理 R 的语法习惯（循环写法、真值字面量、整除与逻辑运算符等），JS 生成器输出可直接求值的脚本。

往返一致性由 `sync-threeway`、`flow-convert`、`editorStore`、`examples-roundtrip` 与 `roundtrip-all-langs`（Python / R / JavaScript 三语言自由往返）等单元测试钉住，并由 `verify-lang-modes` 端到端套件做真实浏览器的 R/JS 编辑、R→JS 互译、Flow ⇄ Block ⇄ Code 无损循环与真实管线运行验证。

## 第五章 科研工具集

### 5.1 统一注册表

`src/core/capabilities/builtins.ts` 是工具集的**唯一事实来源**：每个套件在这里声明一个带 `ui` 面的能力，`src/pages/research/toolRegistry.ts` 现在只是 `capabilityRegistry` 的视图，由 `/studio` 路由、顶栏启动器、欢迎页启动网格与智能体工具共同消费。新增一个工具的成本是"一条 `suite(...)` 描述 + i18n 加标题与描述两个键"，不需要改动路由、导航或启动器。

```mermaid
flowchart TD
    R["capabilities/builtins.ts<br/>SUITE_CAPABILITIES（51 条）"]
    R --> A["toolRegistry.ts：RESEARCH_TOOLS 视图<br/>37 科研 + 14 工业"]
    R --> B["顶栏启动器 ResearchLauncher<br/>最近使用 + 分组 + 搜索"]
    R --> C["欢迎页启动网格 ToolGrid<br/>GRID_TOOLS（36 个）"]
    A --> D["StudioToolPage<br/>Suspense 骨架 · 项目门禁"]
    D --> E["ToolShell 统一外壳<br/>返回 · 图标名称 · 语言主题 · StatusBar"]
    E --> F["lazy 加载的工具页面"]
    F --> G["src/core 领域内核"]
```

`ResearchTool` 记录的字段：

| 字段 | 含义 |
| --- | --- |
| `id` | 稳定标识，同时是 `/studio/<id>` 的路径段 |
| `path` | 规范路由 `/studio/<id>`，由 id 推导 |
| `legacyPath` | 改造前的 hash 路径（默认 `/<id>`），作为客户端重定向保留，使旧书签不失效 |
| `icon` | `ToolIconKind` 图标种类 |
| `titleKey` / `descKey` | i18n 键；描述默认取 `tool.<id>.desc` |
| `group` | 七个学科分组之一 |
| `inGrid` | 是否出现在欢迎页启动网格与顶栏启动器（默认是） |
| `requireProject` | 无激活项目时是否渲染 `EmptyProject` 门禁页（默认否） |
| `component` | `React.lazy` 包装的页面组件，每个工具一个独立分包 |

配套导出：`GRID_GROUPS`（七个分组的显示顺序）、`GRID_TOOLS`（入网格的子集，37 减 1 为 **36** 个）、`getTool(id)`、`TOOLS_BY_LEGACY_PATH` 与 `openToolEmbedded`（把工具嵌入工作台标准模式中央画布打开：切换到标准模式、在 appStore 记录嵌入工具 id，再视需要导航到 `/workbench`）。

**路由**。`App.tsx` 只声明 6 条显式路由：`/`（欢迎页）、`/workbench`（工作台）、`/studio/:toolId`（全部科研工具）、`/settings`、`/plugin/:pluginId`、`/share/:payload`，其余一律回落到欢迎页。51 条旧路径的重定向由 `RESEARCH_TOOLS` 在模块加载时**自动生成**，因此数量永远与注册表一致，不存在手工维护的重定向表。应用使用 `HashRouter`，因此深度链接形如 `#/studio/uncertainty`。

**项目门禁**。`StudioToolPage` 承担三件事：为懒加载页面提供 `Suspense` 骨架；深度链接或冷启动时**一次性**恢复最近项目（与工作台行为一致）；对声明了 `requireProject` 的工具，在项目未激活时渲染 `EmptyProject`（明示的"新建 / 打开"动作）而不是自动创建一个空项目——避免用户在深链接进入时莫名其妙多出一个空项目。未知的 `toolId` 渲染 `EmptyState`（"工具不存在"），而不是白屏或抛错。

**外壳**。所有工具页共用 `ToolShell`：顶部是返回工作台、工具图标与名称（右侧可挂工具自己的动作区），以及设置、语言与主题切换；主体是工具自己的内容区（居中列、页面级滚动）；底部是工作台同一个 `StatusBar`，常驻显示 GPU / WASM / 存储状态与帧率。嵌入工作台中央区的标签页由路由判定，只渲染工具主体与一条精简动作栏（顶栏与状态栏由工作台提供），体验一致。访问工具页本身会计入"最近使用"，供启动器排序。

### 5.2 七个分组的 37 个工具

分组按学科划分，互斥且穷尽。下表是注册表中的完整清单（名称与用途取自实际发布的中文 i18n 文案）：

| 分组 | 工具 id | 名称 | 路由 | 用途 | 需项目 |
| --- | --- | --- | --- | --- | --- |
| **测量与评估**（3） | `uncertainty` | 不确定性套件 | `/studio/uncertainty` | Bootstrap / 蒙特卡洛传播 / MCMC 置信区间与收敛诊断 | |
| | `profiler` | 数据画像 | `/studio/profiler` | 列剖析、相关矩阵、质量分与问题清单 | |
| | `performance` | 性能剖析 | `/studio/performance` | 帧率 / GPU / 内存 / 数据规模监控与告警 | |
| **建模与推断**（5） | `model-lab` | 模型工作台 | `/studio/model-lab` | OLS / 逻辑 / 岭 / 多项式回归 + 系数表 + 残差诊断 | |
| | `inference` | 贝叶斯推断 | `/studio/inference` | HMC/NUTS 贝叶斯推断 + WAIC/LOO/PPC | |
| | `model-inference` | 模型推理 | `/studio/model-inference` | ONNX 模型浏览器内 WebGPU 推理 | |
| | `sweeps` | 参数扫描 | `/studio/sweeps` | 网格 / 列表 / 拉丁超立方扫描 + 响应面 | ● |
| | `causal-lab` | 因果实验室 | `/studio/causal-lab` | 因果图识别、do 演算查询与效应估计 | |
| **数据与谱系**（8） | `sql` | SQL 数据工作台 | `/studio/sql` | 直接对项目数据文件运行 DuckDB-WASM SQL | ● |
| | `lineage` | 数据血缘 | `/studio/lineage` | 文件 → 运行的 DAG 血缘图谱 | |
| | `etl` | ETL 管线 | `/studio/etl` | 不可变的过滤 / 映射 / 连接 / 分组 / 透视步骤，逐步统计并可导出 pandas、dplyr 或 SQL | |
| | `schema` | 模式检查 | `/studio/schema` | 列类型推断、正则指纹、主键与函数依赖候选、JSON Schema 导出与漂移比对 | |
| | `synth` | 合成数据 | `/studio/synth` | 带种子的边缘分布拟合与高斯 Copula 合成，支持 AR(1) 时序与 ε-差分隐私 | |
| | `figures` | 图表工作台 | `/studio/figures` | Figure Studio 多面板出版级图组 | ● |
| | `analysis` | 数据分析 | `/studio/analysis` | 快速图表 + 描述统计 + t / Mann–Whitney 检验 | |
| | `cleaning` | 数据清洗向导 | `/studio/cleaning` | 分步引导完成表格数据的转换、清洗与去重 | ● |
| **信号与记录**（3） | `signal` | 信号实验室 | `/studio/signal` | FFT / Welch PSD / 窗函数 / Savitzky–Golay / ACF-PACF / 季节分解 | ● |
| | `notebook` | Notebook | `/studio/notebook` | Markdown + Python 单元的可复现实验记录 | ● |
| | `runs` | 实验记录 | `/studio/runs` | 运行历史台账、自动记录与 A/B 对比 | |
| **报告与复现**（5） | `report` | 报告生成器 | `/studio/report` | 叙事 + 图 + 表 + 交互筛选 → 自包含 HTML | ● |
| | `reprolock` | 可复现锁 | `/studio/reprolock` | repro.lock 导入导出 + 漂移检查 + 一键复现 | |
| | `supplement` | 补充材料打包 | `/studio/supplement` | 论文附件 ZIP：manifest + runs + 血缘 + 数据/代码 + 可选 repro.lock | |
| | `course` | 课程模式 | `/studio/course` | 布置作业、收集与离线批改 | ● |
| | `gallery` | 作品画廊 | `/studio/gallery` | 浏览并重新打开可复现作品 | |
| **写作与发表**（4） | `latex-editor` | LaTeX 编辑器 | `/studio/latex-editor` | 结构化稿件模型、期刊模板与零依赖实时预览 | ● |
| | `citation-manager` | 文献管理器 | `/studio/citation-manager` | BibTeX 解析去重、DOI 元数据抓取、引用样式与 CITATION.cff | ● |
| | `collab-notebook` | 协作 Notebook | `/studio/collab-notebook` | 无服务端 RGA CRDT 文本，经 BroadcastChannel 跨标签页同步 | ● |
| | `preprint` | 预印本打包 | `/studio/preprint` | arXiv 就绪 ZIP：main.tex、参考文献、图、repro.lock、徽章与 CITATION.cff | ● |
| **工具箱**（9） | `unit-convert` | 单位换算 | `/studio/unit-convert` | 常见物理量纲的单位换算 | |
| | `calc` | 计算器 | `/studio/calc` | 科学计算器 | |
| | `format-convert` | 格式转换 | `/studio/format-convert` | 数据文件格式互转 | |
| | `sigfig` | 有效数字 | `/studio/sigfig` | 有效数字修约与表示 | |
| | `molar-mass` | 摩尔质量 | `/studio/molar-mass` | 化学式摩尔质量计算 | |
| | `quick-stats` | 快速统计 | `/studio/quick-stats` | 粘贴即算的描述统计 | |
| | `base-convert` | 进制转换器 | `/studio/base-convert` | 二进制、十进制、十六进制与任意进制互转 | |
| | `periodic-table` | 元素周期表 | `/studio/periodic-table` | 浏览元素数据与性质 | |
| | `world-clock` | 国际标准时间 | `/studio/world-clock` | 跨时区对比当前时间 | |

合计：测量与评估 3 + 建模与推断 5 + 数据与谱系 8 + 信号与记录 3 + 报告与复现 5 + 写作与发表 4 + 工具箱 9 = **37**。其中 12 个绑定项目（`sweeps`、`sql`、`figures`、`signal`、`notebook`、`report`、`course`、`cleaning`、`latex-editor`、`citation-manager`、`collab-notebook`、`preprint`），`analysis` 不进入启动网格（`inGrid: false`），因为它同时由工作台顶栏的独立按钮发起，避免同一入口出现两次，因此启动网格实际展示 36 个。工具箱 9 个均无需项目；另有 14 个工业能力套件注册在同一能力目录中，由工业侧栏呈现。

#### 5.2.1 测量与评估

- **不确定性套件（`uncertainty`）**——把"这个数字有多确定"变成可计算的对象。提供 Bootstrap 置信区间、蒙特卡洛传播与 MCMC 采样三条路径，并给出 R-hat、有效样本量 ESS、HDI 与 MCSE 等收敛诊断；样本量足够大时自动切到 WGSL GPU 引擎（每链一个 workgroup），未达阈值或设备不可用时回落到 CPU，两条路径在同一随机数序列下结果在数值容差内一致（内核细节见 07 篇）。

![不确定性套件：Bootstrap 置信区间](../../assets/screenshots/platform/laboratory/uncertainty-bootstrap.png)

*不确定性套件以 Bootstrap 重采样给出分位数置信区间，配合蒙特卡洛传播与 MCMC，输出 HDI、R-hat、ESS 与 MCSE 等收敛诊断。*

- **数据画像（`profiler`）**——数据体检。流式单遍计算：数值列用 Welford 递推求精确均值与方差、蓄水池采样求分位数与 MAD，并以修正 z 分数标记离群；文本列用 HyperLogLog 估计基数、Space-Saving 求 Top-K；表级给出 Pearson / Spearman 相关与重复率，最终综合成 0–100 的确定性质量分与问题清单，按内容指纹缓存以支持重复打开。

![数据画像：相关矩阵与列统计质量报告](../../assets/screenshots/platform/laboratory/data-profiler.png)

*数据画像对一份 CSV 生成相关矩阵、列级直方图与缺失统计，并综合成 0–100 的确定性质量分与问题清单。*

- **性能剖析（`performance`）**——把帧率、帧耗时、GPU、内存与数据规模监控做成独立工具页，便于完整查看工作台状态栏中的同类告警。

#### 5.2.2 建模与推断

- **模型工作台（`model-lab`）**——拟合与诊断。支持普通最小二乘（Householder QR）、逻辑回归（IRLS）、岭回归（K 折交叉验证选参）与多项式拟合，产出含估计值、标准误、p 值与置信区间的系数表，并附 2×2 残差诊断图（残差-拟合、QQ、尺度-位置、残差-杠杆），支持多模型横向对比。

![模型工作台：OLS 拟合与残差诊断](../../assets/screenshots/platform/laboratory/model-lab.png)

*模型工作台拟合线性模型并附 2×2 残差诊断图（残差-拟合、QQ、尺度-位置、残差-杠杆），系数表含估计值、标准误、p 值与置信区间。*

- **贝叶斯推断（`inference`）**——Inference Forge。HMC / NUTS 采样器（NUTS 带 U 形回旋判据与 Dual Averaging 步长自适应，无须手工设步数）、声明式似然模板配数据尺度化的弱先验、R-hat 与 bulk / tail-ESS 等后验诊断，以及 WAIC 与 PSIS-LOO 模型比较。

![贝叶斯推断：浏览器内的 NUTS 采样与后验诊断](../../assets/screenshots/platform/laboratory/inferenceforge-posterior.png)

*Inference Forge 在浏览器内（WebAssembly）跑 NUTS 采样，并把收敛情况讲完整：后验摘要给出 94% HDI、MCSE、R-hat 与 ESS，另有逐链诊断、WAIC / PSIS-LOO 模型比较、后验预测检验，以及轨迹图与后验密度图。*

- **模型推理（`model-inference`）**——把已训练好的模型搬进浏览器：用 WebGPU 运行 ONNX 模型并查看推理结果，适合"模型在别处训练、结论要在这里复现"的场景。

![模型推理：浏览器内运行 ONNX 情感分类](../../assets/screenshots/platform/laboratory/model-inference.png)

*模型推理在浏览器内用 WebGPU 运行 ONNX 情感分类模型，逐样本给出预测、置信度与端到端延迟。*

- **参数扫描（`sweeps`）**——`expandPlan` 把扫描计划展开为确定性设计点：全网格 / 列表轴走完整笛卡尔积，全拉丁超立方轴按维度分层抽样；混合 lhs 与 grid 的方案被显式拒绝，因为样本量此时没有无歧义的定义。执行后可看响应面。

![参数扫描：扫描计划配置](../../assets/screenshots/platform/laboratory/parameter-sweeps.png)

*参数扫描把扫描计划展开为确定性设计点（全网格 / 拉丁超立方按维度分层抽样），执行后可查看响应面。*

- **因果实验室（`causal-lab`）**——在同一项目上下文中构建因果图、执行识别查询并估计效应。

#### 5.2.3 数据与谱系

- **SQL 数据工作台（`sql`）**——DuckDB-WASM 引擎，首次使用时懒加载；项目数据文件注册进 DuckDB 虚拟文件系统并直接暴露为表，因此可以对 `.clproj` 里的文件写 SQL。查询支持超时与 `AbortSignal`，中止或超时会终止 Worker 并丢弃单例，下次调用重建实例——一次跑疯的查询不会拖垮整个页面。
- **数据血缘（`lineage`）**——以运行记录上的文件 id 把项目文件（源）连到运行（变换），绘制成 Sugiyama 式分层 DAG（最长路径分层、单趟重心排序、行居中）。领域层无 React / store / DOM 依赖，画布可独立测试。
- **ETL 管线（`etl`）**——在不可变 `EtTable` 模型上搭一条可序列化的显式变换管线：CSV / JSON 摄取并推断类型，随后是过滤、映射、归约、连接、分组、透视、逆透视、缺失填补、标准化与类型转换。每一步都返回新表，因此管线确定、可单元测试；运行器记录每步行数与耗时，同一份步骤列表可导出为 pandas、dplyr 或 SQL。
- **模式检查（`schema`）**——覆盖数据画像刻意不做的部分：日期 / 时间列定型、定长字符串的正则指纹、主键候选、函数依赖（A → B）与数值相关。它输出 draft-07 JSON Schema、按错误 / 警告分级逐行校验、比对模式漂移并序列化数据契约。与 `src/core` 其他内核一样不使用时钟与随机数，相同输入必得相同输出。
- **合成数据（`synth`）**——在不暴露原始数据的前提下生成可共享数据：带种子的边缘分布拟合（按最小 KS 统计量在正态 / 对数正态 / 均匀 / 指数间选择，类别与布尔按频率），高斯 Copula 多变量合成（相关矩阵经特征值截断修正为半正定后做 Cholesky 采样），AR(1) 时序模式，以及 Laplace ε-差分隐私噪声。只凭种子即可逐位重放一份数据。

- **图表工作台（`figures`）**——出版级组图。`FigureSpec` 是挂在期刊模板网格（IEEE / Elsevier 栏宽、色盲友好调色板）上的多面板容器，`composeFigure` 渲染为单张独立 SVG（嵌套面板 viewport 加 a / b / c 面板标签），`exportFigure` 处理 SVG / PDF / PNG-600dpi 下载。组图只重新定尺寸，绝不修改原 `PlotSpec`。

![图表工作台：IEEE 单栏模板 2×3 的模式场组图](../../assets/screenshots/platform/laboratory/figurestudio-em.png)

*图表工作台在 IEEE 单栏模板上排一张 2×3 的特征值模式场组图：逐面板布局、统一色标、投稿前检查，以及 SVG / PDF / 600dpi PNG 导出。*

- **数据分析（`analysis`）**——假设检验、相关性与基础统计分析的常规入口：t 检验族、单因素方差分析、Mann-Whitney U、卡方独立性检验、Cohen's d 效应量，以及 Bonferroni 与 Benjamini-Hochberg 多重比较校正；结果可直接转写成中英双语的出版级句子。
- **数据清洗向导（`cleaning`）**——分步引导。步骤模型是五类可序列化操作：类型转换、缺失值策略（删除 / 均值 / 中位数 / 零 / 前向填充）、离群标注（IQR / z 分数）、去重、列重命名。每一步永不改写输入表，因此可以逐步前进、回退、跳转或"撤销该步"；质量侧的期望契约由 `data-quality` 提供（见 07 篇）。

![数据清洗向导：类型转换分步预览](../../assets/screenshots/platform/laboratory/data-cleaning.png)

*数据清洗向导以分步卡片引导完成类型转换、缺失值处理、去重与列重命名，每一步预览前后差异且不改写原表。*

- **文件资源管理器（`files`）**——回答"我的运行记录、图表和脚本到底存在哪"。页面经免 Git 的 VFS（`src/core/vfs/`）直接浏览项目工作区：左侧按目录懒加载的文件树，右侧对 UTF-8 文本（md / txt / json / csv / 代码等）做预览并支持下载，其余按二进制处理；页面另附标准项目骨架的静态目录指南（`project.clproj`、`runs/`、`figures/`、`data/`、`code/`、`manuscript/`、`.ergalics/`、`.git/` 等），每类目录带一行说明。

#### 5.2.4 信号与记录

- **信号实验室（`signal`）**——频谱、滤波与时域处理。基 2 FFT 与幅值谱（与 GPU 端 `fftKernelWGSL` 数学一致）、Hann / Hamming / Blackman 等窗函数、Welch 功率谱、Savitzky-Golay 平滑与滑动平均、自相关 ACF 与偏自相关 PACF，以及经典加性时序分解 x = 趋势 + 季节 + 残差。滤波后的列可作为派生文件保存回项目，并自动进入血缘图。

![信号实验室：振动信号的 Welch PSD 功率谱](../../assets/screenshots/platform/laboratory/signallab-psd.png)

*信号实验室对加速度时序做频谱分析：Welch PSD（矩形窗、nfft=256、7 段）主峰落在约 0.02 Hz 并伴谐波，支持 FFT 幅值谱 / 窗函数 / 滤波与时域处理，可将图表发送到 Figure Studio 或存回项目文件。*

- **Notebook（`notebook`）**——Markdown 与 Python 单元混排的可复现实验记录，执行走代码模式同一个 Pyodide 运行时，因此 notebook 与脚本看到的是同一个 `studio` API；单元列表持久化在 `project.state.notebook`。
- **实验记录（`runs`）**——全工具的运行台账。流程、积木、代码、笔记本、扫描、不确定度、建模、推断的每一次执行都会自动留下耐久快照（参数、指标、耗时、来源），支持指标差异与成对 A/B 对比。记录存于 IndexedDB 的 `runs` 存储而**不**写进 `.clproj`，使项目文件保持小巧，并随项目删除一并清理。

#### 5.2.5 报告与复现

- **报告生成器（`report`）**——`buildReport` 把有序章节（标题、Markdown、图表工作台的图、数据表、运行摘要、交互筛选器）构建成**单一自包含 HTML**：内联 CSS、内联 SVG、内联 JSON 数据与零依赖原生 JS 控制器。所有用户字符串先转义，内嵌 JSON 以 `<script type="application/json">` 输出并把 `<` 做 unicode 转义，杜绝 `</script>` 载荷逃逸——报告可以安全地直接投递给他人。

![报告生成器：交互式 HTML 报告](../../assets/screenshots/platform/laboratory/report-builder.png)

*报告生成器把标题、图表工作台的组图、数据表与运行摘要构建成单一自包含 HTML，零依赖控制器，可安全投递。*

- **可复现锁（`reprolock`）**——导出与校验 `repro.lock`：数据指纹、参数哈希、种子与代码快照，支持五类漂移判定与一键重跑；环境快照（版本、平台与内核可用性）一并纳入锁文件，使"漂移发生在数据还是环境"有明确答案。

![可复现锁：五类指纹漂移校验](../../assets/screenshots/platform/laboratory/reproducibility-lock.png)

*可复现锁校验数据指纹、参数哈希、种子与代码快照并纳入环境快照，给出漂移发生在数据还是环境的判定。*

- **补充材料打包（`supplement`）**——`manifest.json`（项目元数据、运行记录、血缘图、作者与许可表单）加可选的原始数据文件与代码会话、可选的 repro.lock，用 fflate 打成研究者随论文一起上传的 ZIP。

![补充材料打包：manifest 与数据代码的 ZIP 打包](../../assets/screenshots/platform/laboratory/supplementary-materials.png)

*补充材料打包把 manifest、原始数据与代码会话用 fflate 打成随论文上传的 ZIP。*

- **课程模式（`course`）**——本地优先的教学闭环：教师创建课程（由本地身份字符串标识，无账号体系）、发布绑定学科模板的作业；学生领取任务、在项目中作业并提交运行结果的 `repro.lock` 快照；教师查看学生 × 作业矩阵、记录评分与评语，并把整个班级按学生一目录导出为包。持久化在 IndexedDB `courses` 存储。

![课程模式：教师与学生角色界面](../../assets/screenshots/platform/laboratory/course-mode.png)

*课程模式以本地优先实现教师布置作业、学生提交 repro.lock 快照、教师批改并整班导出的教学闭环。*

- **作品画廊（`gallery`）**——本地"我的分享"存储（localStorage），记录分享出去的作品元数据与净化后的快照 HTML，使详情弹窗可离线重开。v1 不上传任何内容，下架只做标记（保留审计轨迹）并从所有列表过滤。

![作品画廊：按学科整理的可复现作品库](../../assets/screenshots/platform/laboratory/workgallery-gallery.png)

*作品画廊陈列按学科整理的可复现作品，每件标注主题与可复现锁状态（已锁定 / 检测到漂移 / 未锁定）以及作者与许可，便于发现与引用。*

#### 5.2.6 写作与发表

- **LaTeX 编辑器（`latex-editor`）**——编辑的是结构化 `LatexDocument` 而非原始源码：章节、段落、行内 / 行间公式、图、表、列表、verbatim 块、`\cite` 与 `\ref`。`renderLatex()` 输出完整可编译的 `.tex`，`latexPreview()` 把同一模型渲染成零依赖 HTML（数学用 KaTeX），作者无须安装 TeX 发行版即可实时预览；期刊模板提供导言区、栏宽与图幅设置。
- **文献管理器（`citation-manager`）**——容错解析 BibTeX（花括号条目、圆括号条目、引号值、`#` 拼接、花括号保护大小写），检测重复条目，并经 CSL-JSON 内容协商端点（`doi.org` → Crossref / DataCite）抓取 DOI 元数据。引用样式与 LaTeX 编辑器共用同一份规范化 `BibEntry` 模型，因此稿件参考文献与管理器不可能不一致，并可导出 `CITATION.cff`。
- **协作 Notebook（`collab-notebook`）**——基于纯 TypeScript RGA CRDT 的无服务端实时编辑器：每个字符带全局唯一 id 与插入位置引用，并发插入按 `(逻辑时钟, 站点)` 确定性排序，删除留下墓碑，因此各副本无需中心服务器即可收敛。`BroadcastChannel` 负责同源标签页间的实时同步，快照格式日后可换任意传输层。
- **预印本打包（`preprint`）**——按 arXiv 要求组装文件集（`main.tex`、参考文献、图资源与可选元数据），并附上工作室的可复现产物（`repro.lock`、可复现徽章与 `CITATION.cff`），打成 ZIP 保存在本地，不上传任何内容。

#### 5.2.7 工具箱

六个轻量工具，均不依赖打开的项目，覆盖科研中的高频小操作：

- **单位换算（`unit-convert`）**——常见物理量纲间的单位换算，与全局单位系统（见第五章）同一套换算内核。

![单位换算：长度"米"换算全单位表](../../assets/screenshots/platform/laboratory/unit-convert.png)

*单位换算对长度"米"给出全部常用单位的换算结果表。*

- **计算器（`calc`）**——科学计算器，支持表达式求值。

![科学计算器：表达式求值与物理常数](../../assets/screenshots/platform/laboratory/calc.png)

*科学计算器对含物理常数的表达式直接求值并显示结果。*

- **格式转换（`format-convert`）**——在支持的表格与科学数据格式之间互转。

![格式转换：CSV→JSON 互转界面](../../assets/screenshots/platform/laboratory/format-convert.png)

*格式转换在 CSV 与 JSON 等表格与科学数据格式间互转。*

- **有效数字（`sigfig`）**——按有效数字规则修约与表示数值。

![有效数字：修约结果与科学记数](../../assets/screenshots/platform/laboratory/sigfig.png)

*有效数字按修约规则给出结果并以科学记数法表示。*

- **摩尔质量（`molar-mass`）**——由化学式计算摩尔质量。

![摩尔质量：NaCl 58.44 g/mol 与元素占比](../../assets/screenshots/platform/laboratory/molar-mass.png)

*摩尔质量由化学式 NaCl 算得 58.44 g/mol 并列出元素占比。*

- **快速统计（`quick-stats`）**——粘贴一列数据即得均值、标准差等描述统计，并可一键进入不确定性套件做区间估计。

![快速统计：粘贴即得均值/SD/置信区间](../../assets/screenshots/platform/laboratory/quick-stats.png)

*快速统计对粘贴的一列数据即得均值、SD 与置信区间。*

- **进制转换器（`base-convert`）**——在二进制、十进制、十六进制与任意进制之间转换。
- **元素周期表（`periodic-table`）**——浏览元素数据与派生性质。
- **国际标准时间（`world-clock`）**——跨时区对比当前时间。

### 5.3 入口与导航

同一份注册表驱动多个入口，行为统一：

| 入口 | 行为 |
| --- | --- |
| 欢迎页启动网格（`/`，`ToolGrid`） | 按七个分组陈列 36 个工具卡片，附过滤框；搜索时分组被打平成一列。卡片点击即记录使用，并经 `openToolEmbedded` 嵌入工作台中央区打开 |
| 顶栏科研启动器（工作台顶栏的"科研▾"，`ResearchLauncher`） | 顶部是"最近使用"分组（最近 3 个，带角标），其下按学科分组列出全部工具；每项显示图标、名称与一行描述，使工具在打开前就能被识别；支持过滤输入与完整键盘导航。选择工具默认嵌入工作台中央区打开 |
| 命令面板与侧栏 | 命令面板与工作台侧栏同样消费注册表，选择后嵌入打开 |
| 旧路径重定向 | 改造前形如 `#/uncertainty` 的书签会被自动生成的重定向送到 `#/studio/uncertainty` |
| 独立整页 | 任意工具可经右侧面板的"独立页面打开"动作或 `/studio/<id>` 深度链接进入独立页，外壳与嵌入态一致 |

"最近使用"由 `src/core/recentTools.ts` 维护，存储在 localStorage（键 `ergalics:recent-tools`），最多保留 8 条、界面只展示前 3 条——留出余量是为了让裁剪永远不产生空位。

### 5.4 工具之间的流转

工具是分立的页面，但**不是孤岛**。它们通过四条共享通道协作，这也是把 51 个能力套件放在同一注册表下的实际意义：

```mermaid
flowchart LR
    DF["项目数据文件<br/>（dataFiles 注册表）"]
    DF --> T1["工具 A"]
    T1 -- "派生输出回写项目" --> DF
    T1 -- "PlotSpec 交接" --> FS["图表工作台<br/>Figure Studio"]
    T1 -- "运行记录" --> RUN["实验记录<br/>（IndexedDB runs）"]
    RUN --> LIN["数据血缘"]
    FS --> REP["报告生成器"]
    RUN --> REP
    LIN --> REP
    REP --> SUP["补充材料打包"]
    RUN --> RL["可复现锁"]
    RL --> SUP
```

| 通道 | 机制 |
| --- | --- |
| 共享数据文件注册表 | `src/core/dataFiles.ts` 让项目自有文件、内置示例与代码模式的 `_FILES` 走同一套解析逻辑；`src/pages/research/researchUi.ts` 是这一层之上的薄胶水（无 React 依赖），负责"装载表格并识别数值列""把 PlotSpec 送进图表工作台""把派生输出组装成 CSV 存回项目"。因此数据清洗的结果能被信号实验室直接读取，滤波后的列又能被模型工作台拟合 |
| PlotSpec 交接 | 任何工具画出的图都是同一个 `PlotSpec` 数据结构，可以被图表工作台接收为组图的一个面板，从而复用期刊模板、面板标签与矢量导出；工作台里的科研级插件同样经"发送到 Figure Studio"把多面板图组推入图表工作台（见 03 篇） |
| 实验记录作为主干 | 每一次执行都进入 `experiment` 台账，血缘图据此把文件与运行连成 DAG，报告生成器再从中取运行摘要。科研工具集的"可复现"因此不是某几个功能，而是贯穿全部工具的一条数据流 |
| 科研对象交接（artifact handoff） | 插件与工具产出的是**带语义的研究对象**，而不再只是一张图或一段 CSV。`ResearchArtifact`（`packages/plugin-sdk/src/types/artifact.ts`）是一个自描述信封：类型化载荷（表 / 序列 / 矩阵 / 模型 / 诊断 / 测量 / 工作流）、列角色（x / y / group / weight / error …）、单位，以及完整的来源信息（产出工具、结果记录 id、数据指纹、随机种子、全部参数、上游链路）。宿主按对象而非按粗粒度类型匹配目标：`checkArtifactCompatibility` 会说明某个工具**为什么**可用或不可用（类型不符、缺少列角色、行数不足），不可用的目标直接隐藏而不是给出一个注定失败的动作。图表工作台只是其中一个下游 |

#### 5.4.1 研究对象交接的形状

```mermaid
flowchart LR
    P["科研插件<br/>（表格 + 序列 + 指标）"] --> A["ResearchArtifact<br/>载荷 / 列角色 / 来源"]
    A --> FS["图表工作台"]
    A --> ML["模型工作台"]
    A --> AN["数据分析"]
    A --> SIG["信号实验室"]
    A --> UNC["不确定性套件"]
    A --> CLN["数据清洗"]
    A --> RPT["报告生成器"]
```

交接时对象与 CSV 传输并行：接收方既拿到数据，也拿到**列角色与来源**，因此模型工作台能直接按角色选出因变量与预测变量，而不是靠列序猜测。

### 5.5 四点五、插件侧的科研能力

科研插件（`packages/plugins/src/builtin/*/specs.ts`）不再只是"能算能画"，而是共享一套科研能力层：

- **共享数据预处理参数**（`dataPrep.ts`）：缺失值策略（保留 / 删行 / 填零 / 填均值 / 填中位数 / 插值）、离群值策略（MAD 缩尾 / σ 区间截断）、标准化方式（无 / Z 分数 / Min–Max / 稳健 MAD Z）。这些参数在**核函数之前**作用于输入表，改变的是被测量的量，而不只是画法；时间轴、分组、类别等结构列永不被重标定。每一处改动都被计数并作为科学输出发布：参与分析行数、丢弃行数、插补单元格数、截断数值数、标准化列数。
- **数值守卫**（`numericGuards.ts`）：安全除法、截断、分位数、MAD、稳健 σ（在 MAD 退化为零时回退到 IQR 与标准差，否则离群检测会悄悄失效）、Winsorize、插补、完整行筛选。
- **统计推断内核**（`inference.ts`）：最小二乘连同标准误、t 统计量、p 值与置信区间，协方差可选经典 / HC1 / HC3 / HAC（Newey–West，Bartlett 核）；杠杆值、条件数、Durbin–Watson、AIC/BIC。正规方程奇异时回退到最小范数伪逆并**明确说明系数不可单独识别**。
- **自助法**（`bootstrap.ts`）：按行重抽样给出百分位区间；失败的重复被计数而不是悄悄丢弃。
- **Paramboot**：研究外壳把核函数当作黑盒，在重抽样行上重复运行，得到头部指标的百分位区间——相当于 R 的 `paramboot`，因此**每个插件**都有可辩护的不确定度陈述，而不是只有两个插件有。
- **求解器收敛报告**（`solvers.ts`）：梯度下降、二分法、带保护的牛顿法与 RK4 都返回迭代次数、最终残差、容差与**停止原因**；到达迭代上限与真正收敛不再长得一样。
- **比例与诊断指标区间**（`proportions.ts`）：Wilson 得分区间、Hanley–McNeil 的 AUC 标准误、预测值。

所有这些参数都受同一份"死参数审计"约束：任何参数若不能改变任何输出，就会被测试拦下。

### 5.6 配套内核

工具页之下是一组与具体工具解耦的领域内核（`src/core/`），供多个工具与插件复用：

- **单位系统（`units`）**——Quantity / convert / check 三件套：带量纲的数量构造、量纲安全的换算与单位一致性检查；单位换算工具与需要单位标注的插件共享同一实现。
- **分块读取（`chunked`）**——大文件的行窗口读取与内容指纹，为数据画像、清洗向导与文件路由提供不占满内存的摄取路径。
- **组图引擎（`figure`）**——`FigureSpec` 多面板容器挂在期刊模板网格上（`JOURNAL_TEMPLATES`：IEEE / Elsevier 单双栏尺寸、Okabe-Ito 色盲友好调色板、毫米级栏宽换算）；`composeFigure` 输出单张独立 SVG（嵌套逐面板 viewport + a/b/c 面板标签），`exportFigure` 处理 SVG / PDF / 600dpi PNG 下载；图表工作台另提供投稿前检查、双语 caption 起草与 3D 场图面板。组图只重新定尺寸，绝不修改原 `PlotSpec`。
- **运行 → 血缘 → 附件链条**——`experiment` 台账记录每次执行的参数、指标与耗时；`lineage` 以文件 id 把源与变换连成 DAG；`supplement` 把 manifest、运行记录、血缘、数据与代码打成论文附件 ZIP；`repro.lock` 漂移检查与一键复现贯穿其中。
- **结果记录携带完整参数**——科学输出总线随指标一起传递**实际生效的参数与随机种子**（包括用户从未触碰过的默认值），结果记录因此能说明这些数字是在什么条件下算出来的。
- **报告的方法段**——报告生成器新增"方法与参数"章节：插件与版本、输入 SHA-256、随机种子、结果标识、完整参数快照与所报告的指标。没有方法的报告无法复现，因此这一段与图、表同等重要。

### 5.7 小结

37 个工具覆盖了从数据入库到论文交付的完整链路：**测量与评估**回答"结果有多确定"，**建模与推断**回答"数据支持什么结论"，**数据与谱系**回答"数据从哪来、改过什么"，**信号与记录**回答"过程是否被完整记录"，**报告与复现**回答"别人能否原样重跑"，**写作与发表**把结果变成稿件与 arXiv 就绪的投稿包，**工具箱**承接单位换算、修约与快查等高频小操作。它们共享同一个项目、同一批数据文件、同一组 `src/core` 内核与同一条插件渲染通路，因此从工作台切换到工具集（或反向）时，上下文零损耗。

每个工具背后的算法内核、依赖库与导出格式，见 07 篇《科学计算子系统》；工具的运行记录、血缘与复现链条如何被测试与门禁约束，见 08 篇《测试与质量保障》。

## 第六章 GPU 计算与原生核心

### 6.1 Rust 原生核心

`native/ergalics-core`（crate 版本 0.1.0，edition 2021，`crate-type = ["cdylib", "rlib"]`）编译目标为 `wasm32-unknown-unknown`，经 wasm-bindgen 0.2 绑定到 `apps/studio/src/native`。WebGPU 绑定依赖 web-sys 的实验性 GPU API 面（GpuAdapter、GpuDevice、GpuBuffer、GpuComputePipeline、GpuBindGroup 等约四十项 feature 显式开启）。依赖为 wasm-bindgen、wasm-bindgen-futures、js-sys、web-sys、console_error_panic_hook、serde 与 serde_json；release profile 开启 `lto`、`codegen-units = 1` 与 `opt-level = 3`。Rust 源码按职责分为五个模块：

| 源文件 | 职责 |
| --- | --- |
| lib.rs | 对外导出、版本查询（core_version）与初始化 |
| device.rs | GpuDeviceManager 与 GpuInfo：适配器与设备获取，`webgpu_available` 探测，带 CPU 回退选项 |
| buffer.rs | GpuBuffer：以显式 usage 掩码创建存储 / 只读 / 均匀缓冲，write 上传、read 经专用回读缓冲读回 |
| compute.rs | KernelDescriptor 与 BindingDescriptor、ComputeKernel 编译、绑定组物化与 dispatching，ComputeQueue 封装 |
| utils.rs | detect_file_kind 等辅助（基于魔数的文件类型检测）与日志 |
| numeric/ | Rust 接管计算：句柄竞技场、原生流水线算子、DAG 执行、后端分派、执行账本、高阶求解器、科研格式读取器与 `rayon` 确定性并行 |

该 crate 编译为浏览器 WASM 及原生宿主绑定（`ergalics-node`、`ergalics-python`、`ergalics-android`）；未安装 Rust 工具链的纯前端构建生成占位模块（见第五节），改走 TypeScript / WebGPU 路径。

### 6.2 宿主侧计算服务

`src/core/gpu.ts` 持有适配器与设备生命周期：`initGpu(mode)`（支持 `auto` 与 `cpu-fallback` 两种模式，带并发合并与 epoch 守卫，避免用户显式释放设备后被在途初始化覆盖）、`getGpuBackend` / `resetGpu` / `subscribeGpu`。后端状态 `GpuBackend` 包含可用性、适配器信息（vendor / architecture 等，经 `adapter.info` 读取）、设备引用、CPU 回退标志与显存不足（`oom`，由设备未捕获错误置位）跟踪。

其上的 `src/core/compute.ts` 是面向插件的计算面（即 `PluginApi.gpu`）：`createBuffer`、`write`、`read`、`compileKernel`、`compilationInfo` 与一次性 `run`。`getGpuCompute()` 依据设备可用性返回计算服务或 `null`——为 `null` 时插件回退 CPU 实现。执行路径经 `backend` 字段区分：原生 WebGPU 直连路径（`NativeCompute`，`backend = 'webgpu'`）直接以 `GPUDevice` 创建缓冲、编译 WGSL 管线并 dispatch，只读缓冲按 usage 分流 `mapAsync` 直映射或 `COPY_SRC → MAP_READ` 回读拷贝；当本地构建编译出真实原生模块时，`WasmCompute`（`backend = 'wasm'`）适配器以同一接口转发到 `src/native` 绑定。两条路径暴露完全相同的原语：

```mermaid
flowchart TD
    A["插件调用 api.gpu 接口"] --> B{"原生模块含 GPU 绑定？"}
    B -- 是（本地完整构建） --> C["WASM 适配器路径"]
    B -- 否（交付构建为占位模块） --> D{"WebGPU 可用？"}
    C --> E["GPU 执行"]
    D -- 是 --> E
    D -- 否 --> F["api.gpu 为空<br/>插件回退 CPU 实现"]
```

> 当 WebGPU 不可用时，`api.gpu` 为 `undefined`，插件回退到 CPU 实现——行为一致，不要求 GPU 存在。

这一设计保证开发与生产环境的加速计算均可用：浏览器原生 WebGPU 直连是交付构建的实际计算路径，而每个内置插件的 CPU 回退跑的是与 GPU 内核数学一致的实现。

### 6.3 可复用 WGSL 内核

`packages/sci-kernels/src/gpu/wgsl.ts` 收纳可复用的 WGSL 计算内核，并配套与内核数学一致的宿主侧打包 / 解包辅助函数供 CPU 回退使用（如 `packParticles` / `unpackParticles` / `advanceParticleCPU`、`packBodies` / `unpackBodies` / `advanceNBodyCPU` 与 `nbodyTotalEnergy`、`histogramCPU` 等）。当前共 **14 个内核**：

| 内核 | 数学内容 | 主要使用方 |
| --- | --- | --- |
| particleKernelWGSL | 交错式 [x, y, vx, vy] 单缓冲积分 | 粒子插件 |
| nbodyKernelWGSL | 三维全对引力 O(N²) 直接求和 | N-Body 引力插件 |
| histogramKernelWGSL | 分箱计数 + 对数刻度 | 直方图插件与统计区块 |
| heatmapKernelWGSL | 网格标量到颜色映射（viridis 停靠点） | 热力图插件 |
| pointCloudKernelWGSL | 点云投影与密度输出 | 点云插件、百万级点云增强 |
| fluidCollideKernelWGSL | D2Q9 格子 Boltzmann 碰撞 | 流体插件 |
| fluidStreamKernelWGSL | D2Q9 迁移 | 流体插件 |
| fluidCurlKernelWGSL | 涡量计算（涡街可视化） | 流体插件 |
| waveKernelWGSL | 二维波动方程 leapfrog 时间推进 | 波动方程插件 |
| matmulKernelWGSL | 分块矩阵乘法（TILE = 16） | 领域内核线性代数加速 |
| fftKernelWGSL | 按级迭代的基 2 FFT（最大 N = 4096） | 信号实验室 |
| kmeansKernelWGSL | K-means 指派与质心累加 | 数据画像与聚类 |
| binningKernelWGSL | 键值分箱聚合（sum / mean / count） | 分箱统计与扫描 |
| spmvKernelWGSL | 稀疏矩阵-向量乘（CSR 行式逐步） | 宿主侧稀疏线性代数内核库（暂无内置插件直接调用；em-eigensolver 改在 Pyodide 上以 NumPy 求解） |

两种典型的内核调用路径：

1. **单缓冲路径**（粒子演示）：上传交错式数据加均匀参数，dispatch WGSL 积分器，读回结果并上报真实 GPU 时间。
2. **乒乓缓冲路径**（N-Body、流体、波动方程演示）：成对缓冲交替读写，每个积分步完全留在设备上，无逐步回读开销。

以 N-Body 为例的逐步流程：

```mermaid
flowchart LR
    A["上传天体初始状态<br/>（位置 + 质量）"] --> B["创建两份存储缓冲"]
    B --> C["编译全对引力内核"]
    C --> D["步进：ping 缓冲算力<br/>写入 pong 缓冲"]
    D --> E["交换 ping 与 pong"]
    E -- 继续 --> D
    D -- 停止 --> F["一次性读回<br/>交给 Three.js 渲染"]
```

![N-Body 引力](../../assets/screenshots/plugins/nbody-3d.png)

*N-Body 引力在 GPU 上的全对求和：数天体绕中心质量的三维引力轨迹，WGSL 内核计算并一次性读回交给 Three.js 渲染。*

![格子 Boltzmann 流体绕机翼](../../assets/screenshots/plugins/lbm-fluid.png)

*格子 Boltzmann 流体：WGSL 编译期推导 D2Q9 碰撞 / 流 / 涡量三内核并逐步计算，绕翼流场与卡门涡街清晰可见，小规模自动回退 CPU。*

#### 6.3.1 引擎选择与数据规模阈值

GPU 的收益来自算力，但上传与回读有固定开销，小规模数据在 GPU 上反而更慢。`src/core/gpu-kernels.ts` 因此提供统一分派层与一组数据规模阈值，`auto` 模式下低于阈值自动走 CPU：

| 内核 | 阈值单位 | 阈值 |
| --- | --- | --- |
| matmul | 输出元素数（m × n） | 16384（128 × 128） |
| fft | 复数样本数 | 1024 |
| kmeans | 点数 | 2048 |
| binning | 行数 | 10000 |
| spmv | 非零元素数（nnz） | 65536 |

内核描述符的绑定布局直接取自 `wgsl.ts` 的 `*_BINDINGS` 常量，宿主描述符与着色器文本不会漂移。阈值判断还会叠加实时设备可用性（`getGpuBackend()`）。`src/core/pointcloud-gpu.ts` 在此之上提供百万级点云的预算控制、确定性降采样与 WebGPU 高度着色内核，`src/core/mesh3d.ts` 提供三维网格数据管线的纯函数实现（面/体插件共享）。

#### 6.3.2 不确定度 WGSL 引擎

不确定度内核（`src/core/uncertainty`）自带两条 WGSL 加速路径，均复用本节的计算面：

- `gpu-engine.ts`：WebGPU 上的百分位 Bootstrap 重采样。固定统计量族（均值 / 中位数 / 方差 / 标准差 / 相关 / OLS 斜率）走 GPU 内核，自定义 JS 统计量始终走 CPU；重采样以不超过 `blockSize`（默认 65 536）的块推进，块间上报进度并响应 `AbortSignal`；随机源为 WGSL 版 PCG32（`pcg.ts` 的 `PCG32_WGSL`），与 CPU 路径共享同一种子序列定义。
- `gpu-mcmc.ts`：多链随机游走 Metropolis–Hastings。调用方提供 WGSL 对数密度主体（固定维度烘焙进内核），编译后每个线程承载一条链，链状态驻留缓冲跨 dispatch 保留，百万步运行不阻塞设备与界面；CPU 路径为 mulberry32 驱动的独立链并行批处理。

引擎选择（`auto` / `gpu` / `cpu`）遵循 3.1 节的设备可用性规则并把选择结果写入运行记录；GPU 不可用时自动回落 CPU，两条路径在同一种子下结果在数值容差内一致，收敛诊断（split-R-hat、ESS）对两条路径一致可用。

### 6.4 端到端数值验证

GPU 路径不是摆设：`verify-webgpu` 端到端套件在无头 Edge（SwiftShader 软件适配器）中驱动真实 WebGPU 通路，分两阶段验证。阶段 A 经 `tests/e2e/webgpu.html` 申请真实 WebGPU 设备，用 `packages/sci-kernels/src/gpu/wgsl.ts` 的真实 WGSL 内核驱动原生核心模块接口（缓冲创建、内核编译、dispatch、mapAsync 回读），对严格场景与边界场景分别比较 GPU 结果与 CPU 积分器（容差 5e-3 与 0.02）；阶段 B 在工作台加载粒子插件与星系样例，点击"GPU 计算"按钮，断言成功提示上报了真实引擎与实测 GPU 时间。单元测试层覆盖每个 WGSL 模板的生成、参数打包、输出尺寸与 CPU 回退的一致性，以及 GPU 与 CPU 两条路径的数值一致性比对（内核级与领域级两层）。

### 6.5 构建与降级说明

构建命令链为：`pnpm run build` 依次执行 `build:wasm`（本地 Rust 工具链编译进 `apps/studio/src/native`）→ Turbo typecheck → 工作台 Vite 构建 → 文档构建；只构建前端可用 `pnpm run build:web`，它以 `make-wasm-stub.mjs` 开头——当真实构建产物缺失时，该脚本生成一个功能占位模块（`core_version` 返回 `'wasm-stub'`，`detect_file_kind` 回退扩展名检测，不携带任何 GPU 绑定），使动态导入的分块在打包期存在。CI `verify`、`stats-reference` 与 `e2e-smoke` 使用该占位模块；`rust` job 单独构建并校验真实 WASM 核心，`deploy` / `release` 工作流则将其编译进发布的 Web 构建。

运行时降级由 `src/core/wasm.ts` 的加载器兜底：动态导入失败时重试 3 次（间隔 1 秒），最终把模块标记为不可用。三级路径总结：

| 档位 | 条件 | 计算路径 |
| --- | --- | --- |
| 部署构建 / 本地完整构建 | deploy 工作流或 `pnpm run build:wasm` 编译出真实模块 | Rust WASM 核心（句柄、原生算子、DAG）与 WASM GPU 绑定；不支持时显式降级到 TS |
| CI `verify` / 纯前端构建 | 占位模块且 WebGPU 可用 | 浏览器原生 WebGPU |
| 兜底路径 | WebGPU 不可用，或原生算子不支持/失败 | 与内核数学一致的 CPU 实现，并给出可见的 `fallback_reason` |

无论处于哪一档，欢迎页硬件自检都会如实报告 WebGPU、WASM 与 IndexedDB 的可用性；插件在无 GPU 环境下以 CPU 完成同样的数学，行为一致。

#### 6.5.1 3D 场景宿主与 WebGL 缺席

三维渲染由宿主统一管理：`src/core/scene3d.ts` 的 `createScene3D(container)` 惰性创建并按会话缓存一个 Three.js 场景容器，宿主持有渲染循环、OrbitControls、缩放与 GPU 资源释放；插件实现 `renderToScene(scene)`（`Scene3DHandle`）把自己的网格与灯光挂进场景，声明了 `renderToScene` 的插件才会在激活时物化 WebGL 场景，2D 插件不为此付出 WebGL 上下文成本。WebGL 不可用或 3D 容器缺席时，相关插件给出明确的 2D 提示并以 2D 画布继续工作，AI 训练插件的 TF.js 后端同样在 WebGL 缺席时回退 CPU——功能降级始终显式、可观测。

### 6.6 Rust 接管计算

在部署构建中，Rust 核心负责常驻 `TableHandle` / `TensorHandle` 数据与受限 `ColumnView` 切片、16 个与 `ResearchArtifact` 兼容的流水线算子、带 BLAKE3 内容寻址缓存与 checkpoint 续跑的 Rust DAG 执行、显式后端分流（`wasm` / `native` / `gpu-f32` / `cpu-f64` / `ts`）及可见 `fallback_reason`、可校验的 `ExecutionRecord` 溯源哈希链、`rayon` 确定性并行、AMG / Newton / Newmark-β / HHT-α 求解器，以及 FITS / EDF / NetCDF3 / mzML / 最小 HDF5 读取器（原生宿主另支持 Arrow IPC / Parquet）。WASM 核心按 feature 裁剪并受 260 KB gzip 预算约束，端到端 `normalize → OLS` 基准由 CI 强制检查。详见 06 篇与 `native/REQUIREMENTS.md`。

## 第七章 科学计算子系统

### 7.1 内核总览

#### 7.1.1 子系统目录（56 个，按领域分组）

| 领域 | 子系统 | 一句话事实 |
| --- | --- | --- |
| 统计、推断与单位 | stats | 描述统计、假设检验、效应量、多重比较校正、功效分析与双语结果叙述（8 个模块文件） |
| 统计、推断与单位 | model | OLS / 逻辑 / 岭 / 多项式回归与残差诊断（Householder QR、IRLS、K 折交叉验证） |
| 统计、推断与单位 | inference | HMC / NUTS 贝叶斯采样、模型目录、WAIC / PSIS-LOO 比较、后验诊断与 ONNX 推理 |
| 统计、推断与单位 | uncertainty | Bootstrap / 蒙特卡洛 / MCMC 与 WGSL GPU 引擎（gpu-engine、gpu-mcmc）、PCG32、R-hat / ESS 诊断 |
| 统计、推断与单位 | signal | 基 2 FFT、窗函数、Savitzky-Golay 滤波、ACF / PACF、加性时序分解 |
| 统计、推断与单位 | units | 类型化量值 Quantity：SI 词头、量纲代数与换算检查 |
| 统计、推断与单位 | numerics | 共享数值线性代数（矩阵运算与求解器）与结构化数值错误（linalg.ts、errors.ts） |
| 数据 I/O 与质量 | io | HDF5 / NetCDF / FITS / Parquet / Zarr 统一加载入口（scientific.ts 按魔数路由为 RawVariable） |
| 数据 I/O 与质量 | chunked | 大分隔文本文件的按行窗口读取（csv / tsv / dat / xyz / txt） |
| 数据 I/O 与质量 | data-quality | 列级 / 表级期望契约与懒求值质量报告、画像反推 schema、逐行隔离 |
| 数据 I/O 与质量 | cleaning | 清洗向导五类可序列化步骤与前进 / 回退 / 撤销引擎 |
| 数据 I/O 与质量 | sanitize | 外部产出 SVG 的允许列表净化器（sanitizeSvg.ts） |
| 数据 I/O 与质量 | validation | 可组合校验器 `(value, path) => issues[]`，schema 即普通数据 |
| 数据 I/O 与质量 | sql | DuckDB-WASM SQL 工作台引擎（懒加载、超时与 AbortSignal 中止） |
| 数据 I/O 与质量 | dataeng | 可复用 ETL 步骤、模式检查、确定性合成数据生成与 `DataTable` 级长宽表重塑（etl.ts、schema.ts、synth.ts、reshape.ts） |
| 数据 I/O 与质量 | bigdata | GB 级流式 CSV 解析、O(1) 内存统计内核与 Apache Arrow 批次导入（csv-stream、stream-stats、arrow-batch） |
| 绘图与交付 | plot | 纯 TS 矢量绘图引擎：DataTable → 出版级 SVG，可导出 SVG / PDF |
| 绘图与交付 | figure | 期刊模板网格上的多面板组图（compose 单张 SVG、export 含 PNG-600dpi） |
| 绘图与交付 | report | ReportSpec → 单一自包含 HTML 交互报告（内联 CSS / SVG / JSON） |
| 绘图与交付 | markdown | Markdown DOM 增强：mermaid 图与 KaTeX 公式渲染 |
| 绘图与交付 | gallery | 作品画廊内置目录（catalog）与"我的分享"本地存储（filter / share / store） |
| 绘图与交付 | submit | 投稿前检查清单（checklist）与中英双语图注起草（caption） |
| 绘图与交付 | package | 论文补充材料 ZIP 打包（manifest + 数据 + 代码会话，fflate 压缩） |
| 绘图与交付 | pdf | 纯 TypeScript PDF 输出：字体子集化（font.ts）与 SVG → PDF 转换（svg.ts） |
| 可复现性与实验 | repro | 种子化随机数、稳定哈希、运行清单、DAG→Python 导出、repro.lock 锁文件、环境快照 |
| 可复现性与实验 | build | 内容寻址增量构建系统：纯节点 DAG、内容哈希缓存键、IndexedDB 持久缓存、并行波次调度、溯源解释与部分重算 |
| 可复现性与实验 | experiment | 运行记录模型与 A/B 参数对比（IndexedDB `runs` 存储，不写入 .clproj） |
| 可复现性与实验 | lineage | 文件 → 运行 DAG 血缘图与 Sugiyama 式分层布局 |
| 可复现性与实验 | sweep | SweepPlan 展开为确定性设计点（全网格 / 列表 / 拉丁超立方）与扫描运行 |
| 语言运行时与编辑器 | pyodide | Web Worker 内 CPython 运行时（pyodide-worker、注入用 studio.py、客户端运行时桥） |
| 语言运行时与编辑器 | r | R 运行时工厂：webR 完整运行时优先，缺失回落内置 IR 引擎并记录原因 |
| 语言运行时与编辑器 | monaco | Monaco 编辑器宿主装配（懒加载）与 `studio.*` 补全数据 |
| 语言运行时与编辑器 | notebook | 笔记本单元 / 输出模型与安全的小型 Markdown 渲染器 |
| 领域计算内核 | chem | 元素数据、分子结构与热力学（键能 / 生成焓、ΔG°(T)、Arrhenius 速率） |
| 领域计算内核 | geo | 球面几何与地形网格（spherical.ts、terrainMesh.ts） |
| 领域计算内核 | astro | FITS（Flexible Image Transport System）纯 TypeScript 读写 |
| 领域计算内核 | raytrace | GLSL 光线追踪着色器与共享天文计算（sky-base、astro、glsl） |
| 领域计算内核 | ai | 离线意图引擎（intents.ts 规则合成 `studio.*` 代码）与在线模式授权策略（provider.ts） |
| 领域计算内核 | profiler | 流式单遍列画像：Welford 均值方差、HLL 基数、质量分与问题清单 |
| 领域计算内核 | fem | 有限元内核：Delaunay 网格、P1 组装与共轭梯度求解 Poisson / 传热 / 弹性问题（index.ts） |
| 领域计算内核 | audio | 声学与合成器实验室使用的 WAV 编解码（wav.ts） |
| 平台与基建 | git | isomorphic-git + LightningFS 与 simple-git 双适配器、自动提交与引用名规整 |
| 平台与基建 | vfs | 工作区文件系统（LightningFS / 内存后端、路径、项目骨架） |
| 平台与基建 | research | ScienceOutputStrip 统一科学输出总线（scienceOutput.ts，纯 TS） |
| 平台与基建 | errors | AppError 分类法、`Result<T, E>`、重试、断言守卫与全局捕获 |
| 平台与基建 | course | 课程模式领域模型、导出与离线批改（IndexedDB `courses` 存储） |
| 平台与基建 | templates | 学科模板目录、确定性示例数据与插件脚手架 |
| 平台与基建 | theme-pack | `.cstheme` 主题包 schema 校验、注册表、应用与主题市场 |
| 平台与基建 | plugin-tools | 内置插件面板增强（表格、本地化） |
| 平台与基建 | bench | 导入 / 计算 / 渲染 / 内存四类基准套件与结构化结果 |
| 平台与基建 | platform | 桌面桥接：Python 客户端、IPC Git 适配器与桌面壳引导（platform/） |
| 平台与基建 | search | 工作区全文搜索，带匹配偏移与按文件分组（workspaceSearch.ts） |
| 平台与基建 | terminal | 终端会话命令与文件运行（host-commands.ts、run-file.ts） |
| 平台与基建 | workspace | 工作区文件分类、打开方式路由、项目文件索引与会话恢复 |
| 平台与基建 | publish | 写作与发表套件：LaTeX、BibTeX、引用状态、协作与预印本导出（publish/） |
| 平台与基建 | ambience | 环境音引擎与活力模型（audio.ts、engine.ts、model.ts、vitality.ts） |

#### 7.1.2 根级模块（42 个）

| 分组 | 模块 |
| --- | --- |
| 计算与渲染 | gpu.ts（WebGPU 设备服务）、compute.ts（PluginApi.gpu 计算面）、wgsl.ts（14 个可复用 WGSL 内核）、gpu-kernels.ts（引擎分派与规模阈值）、wasm.ts（原生模块加载器，重试 3 次）、pointcloud-gpu.ts（百万级点云预算与降采样）、mesh3d.ts（三维网格管线）、scene3d.ts（宿主 Three.js 场景容器）、three-utils.ts（共享的安全销毁与相机取景）、viewport2d.ts（2D 视口平移缩放）、perf.ts（FPS / 帧时间 / 显存 / JS 堆监视） |
| 插件运行时与安全 | sandbox.ts（插件沙箱）、plugin-worker.ts（Worker 内插件运行时）、plugin-signing.ts（签名与信任注册表）、crypto-primitives.ts（自带签名用密码学原语）、cspkg.ts（第三方插件包）、pluginCache.ts（插件缓存） |
| 数据解析与存储 | fileFormat.ts（文件格式检测）、parse-tasks.ts（解析任务定义与共享运行器）、parse-worker.ts（Worker 内解析入口）、worker-pool.ts（Worker 池）、storage.ts（持久化）、dataFiles.ts（数据文件注册）、opfs.ts（OPFS 分块存储）、opfs-migration.ts（IndexedDB 迁移）、exampleAssets.ts 与 examples.ts（内置示例资产与样例发现）、labHandoff.ts（工具间一次性数据交接） |
| 工作流与应用 | boot.ts（启动序列闸门）、events.ts（类型化发布订阅事件总线）、settings.ts（应用设置）、recentTools.ts（最近使用的科研工具）、workspace-artifacts.ts（实验产物存入项目工作区）、cpu-info.ts（CPU 能力探测）、logger.ts（会话日志）、download.ts（下载辅助）、site-links.ts（三站互跳）、pwa.ts（离线缓存与 Service Worker）、citation.ts（引用与归档元数据）、debut.ts（30 秒首图体验工程构建）、lazyRetry.ts（React.lazy 分包加载重试）、orientation.ts（移动端强制横屏策略） |

以下各节展开统计、I/O、绘图、可复现性、建模推断与交付管线中最核心的几个子系统。

### 7.2 统计内核（src/core/stats）

统计内核消费普通数值数组、DataTable 或 Dataset，返回结构化结果，全部为纯函数实现。公共出口按模块划分：

| 模块 | 能力 |
| --- | --- |
| descriptive | 均值、方差、标准差、中位数、分位数、摘要统计、均值置信区间（t 分布临界值经 studentTInv 求得） |
| special | 特殊函数：不完全伽马与贝塔函数、正态与 t 分布等累积分布及其逆函数（供检验与功效计算复用） |
| tests | 单样本 t 检验、双样本 t 检验（Welch 校正自由度）、配对 t 检验、单因素方差分析、Mann-Whitney U 检验、卡方独立性检验，返回含统计量、p 值与自由度的结构化结果 |
| posthoc | Tukey HSD（含不等样本量的 Tukey–Kramer 区间）与 Dunnett 对照检验；Studentized range 分布与 Dunnett 联合分布均用数值积分求 p 值与临界值，不依赖查表 |
| nonparametric | Kruskal–Wallis H 检验（含 tie 校正与 ε² 效应量）与 Dunn 事后两两比较（Bonferroni / BH 校正） |
| survival | Kaplan–Meier 估计器（Greenwood 标准误、log–log 95% CI、中位生存时间、风险表字段）与两样本 log-rank 检验（χ²、p 值、风险比及置信区间） |
| psychometrics | Cronbach's α（含删除该题后的 α、题总相关与平均题间相关）、KMO 取样适切性（总体与逐题）、Bartlett 球形检验 |
| effect | Cohen's d 效应量、Pearson 与 Spearman 相关 |
| correction | Bonferroni 与 Benjamini-Hochberg 多重比较校正，p 值先经清洗（非有限值剔除）再校正 |
| power | 双样本 t 检验的功效分析 |
| narrative | 把五类主要检验族（t 检验、方差分析、卡方、相关、线性回归）的结构化结果转写成中英双语的出版级句子；按期刊惯例渲染 p 值（`p < .001` 用不等式，其余三位小数省略前导零），不显著结果使用中性措辞 |

边界输入一律显式抛错而不是静默给出错误数字：Welch 自由度除零、方差分析组数不足、配对检验长度不等都会得到结构化错误。统计能力向用户的呈现方式有四种：流程模式的 23 个 `stats.*` 区块、**数据分析实验室**（Tukey/Dunnett、Kruskal–Wallis + Dunn、Kaplan–Meier + Log-rank、Cronbach α / KMO / Bartlett、长宽表转换）、积木与代码模式 Studio API 中的 `summary` 等调用，以及报告构建器与 Figure Studio 的图注草稿——底层都指向同一实现。积木模式另提供 11 个高级统计区块（Tukey、Dunnett、Kruskal–Wallis、非线性拟合、Kaplan–Meier、Log-rank、Cronbach α、KMO、Bartlett、宽转长、长转宽），分别映射到 `studio.tukeyHSD`、`studio.kaplanMeier` 等同名 Studio API 方法，返回值都是可直接继续参与绘图的 `DataTable`。

### 7.3 科研二进制 I/O（src/core/io）

科研数据常以领域二进制格式存储。`scientific.ts` 提供单一入口：给定拖入或打开的 File，先读文件头并按魔数（或扩展名）识别格式，再路由到对应加载器，把每个变量、数据集或 HDU 转成统一的 `RawVariable` 列表，调用方负责将其转为项目数据文件。

```mermaid
flowchart TD
    A["用户拖入文件"] --> B["读取文件头 512 字节"]
    B --> C{"按魔数或扩展名识别格式"}
    C -- HDF5 --> D["h5wasm 加载器"]
    C -- NetCDF --> E["netcdfjs 加载器"]
    C -- FITS --> F["fitsjs 加载器"]
    C -- Parquet --> G["parquet-wasm 加载器"]
    C -- Zarr --> H["zarrita 加载器<br/>（经 blob URL 访问分块）"]
    D --> I["统一为 RawVariable 列表"]
    E --> I
    F --> I
    G --> I
    H --> I
    I --> J["转为项目数据文件<br/>进入文件路由与插件"]
```

| 格式 | 典型领域 | 依赖库 | 模块 |
| --- | --- | --- | --- |
| HDF5 | 通用科学分层数据 | h5wasm | hdf5.ts |
| NetCDF | 地学、气象 | netcdfjs | netcdf.ts |
| FITS | 天文图像与表 | fitsjs | fits.ts |
| Parquet | 列式表格 | parquet-wasm（经 apache-arrow 合并全部记录批次） | parquet.ts |
| Zarr | 分块 N 维数组（本地目录或远程存储） | zarrita | zarr.ts |

辅助工具（`types.ts`）包括整型到 Float64 的安全转换（int64 与 uint64 数据集不再抛错）、名称净化、DataTable 转 CSV 与数据集构造。大文件的导入路径会先经 `chunked/` 的行窗口读取与内容指纹，再由 `parse-worker.ts` 与 `worker-pool.ts` 在 Worker 池中并行解析。

### 7.4 出版级绘图引擎（src/core/plot）

区别于插件里的画布渲染，plot 子系统是一套纯 TS 的矢量绘图引擎，目标是把 DataTable 转成出版级 SVG 并导出：

| 模块 | 能力 |
| --- | --- |
| types | PlotSpec、PlotSeries、比例类型与 SVG 载荷定义 |
| scale | 线性、对数、时间刻度，niceTicks 优雅刻度值，刻度格式化；退化定义域（单点、零跨度）有明确处理 |
| charts | DataTable 转折线、散点、直方图、柱状四类图型 |
| svg | renderSVG 矢量渲染，属性与文本分别转义 |
| export | 导出 SVG 文件与 PDF（jsPDF + svg2pdf.js），下载文本 |

由于整条链路（数据、刻度、渲染、导出）都是纯函数，绘图引擎有专门的单元测试（`tests/plot`），也是可复现性内核 DAG 转 Python 导出策略的天然搭配。流程模式的 4 个 `plot.*` 区块即由这套引擎渲染，与 4 个走插件渲染器的 `viz.*` 区块互为补充。

### 7.5 可复现性内核（src/core/repro）

科研计算的可复现性要求"同样的输入与参数得到同样的输出"。repro 内核提供六块能力：

| 模块 | 能力 |
| --- | --- |
| random | 带种子的伪随机数：mulberry32 算法，同种子产生完全一致的序列；全局 setSeed 与 currentSeed 支持会话级设定 |
| manifest | 运行清单 createManifest：记录种子、工作室版本、每个输入文件的哈希、区块图（经拓扑排序后计算哈希）与输出；manifestToText 生成可归档文本 |
| exporter | DAG 转 Python：把流程图导出为可独立重跑的 Python 脚本，与 topoSort 依赖排序配合，脚本内含与运行清单一致的种子设定 |
| lock | `repro.lock` 导出与校验：数据指纹、参数哈希、种子与代码快照，支持五类漂移判定与一键重跑 |
| snapshot | 环境快照（版本、平台与内核可用性）纳入锁文件，便于判定"漂移发生在数据还是环境" |
| index | 统一出口与稳定哈希（FNV-1a hashString，八位十六进制，供输入与图的指纹复用） |

运行清单的构成：

```mermaid
flowchart LR
    A["随机种子"] --> M["运行清单<br/>（可归档、可校验）"]
    B["工作室版本号"] --> M
    C["输入文件内容哈希"] --> M
    D["区块图拓扑哈希"] --> M
    E["输出内容"] --> M
```

运行清单与重跑锁的界面落点：

![可复现性锁 — 锁文件漂移检测](../../assets/screenshots/platform/laboratory/reproducibility-lock.png)

*可复现性锁把运行清单（种子、版本号、输入哈希、区块图拓扑哈希、输出、环境快照）归档为可校验的 `repro.lock`，界面按五类漂移判定把每个作品标记为已锁定 / 检出漂移 / 未锁定，任何人都能据此核验结论能否原样重放。*

### 7.6 不确定度引擎（src/core/uncertainty）

| 模块 | 能力 |
| --- | --- |
| bootstrap | Bootstrap 置信区间：可复现重采样，支持均值 / 中位数 / 标准差等统计量 |
| montecarlo | 蒙特卡洛传播：输入分布经样本传播到输出分布 |
| mcmc | Metropolis-Hastings 采样（CPU 路径） |
| pcg | PCG32 伪随机数发生器（TS 实现与 WGSL 版 `PCG32_WGSL`），与 GPU 内核共享同一序列定义 |
| gpu-engine | WGSL GPU 加速的百分位 Bootstrap 重采样（每块 ≤ 65 536 次 dispatch，支持进度与中止） |
| gpu-mcmc | GPU 上的多链随机游走 MCMC（每线程一条链，链状态驻留缓冲） |
| diagnostics | 收敛诊断：R-hat、有效样本量 ESS、HDI 区间与 MCSE |
| index | CPU / GPU 引擎自动选择与统一出口，选择结果写入运行记录 |

引擎选择遵循 06 篇的阈值与设备可用性规则，GPU 不可用时自动回落到 CPU，两条路径在同一随机数序列下结果在数值容差内一致，并有专门的一致性单元测试。

不确定度能力在科研工具页中的实景：

![不确定度 — Bootstrap / 蒙特卡洛区间](../../assets/screenshots/platform/laboratory/uncertainty-bootstrap.png)

*不确定度实验室对同一统计量给出 Bootstrap 置信区间与蒙特卡洛传播的对比，重采样种子可复现，GPU 加速路径在样本量达到阈值时自动接管。*

### 7.7 单位系统（src/core/units）

`quantity.ts` 提供类型化量值 `Quantity`：SI 词头、量纲代数与换算检查。它以 `units.convert`（换算）与 `units.check`（一致性检查）两个流程区块，以及参数面板中的 `QuantityInput` 组件向用户暴露，使带单位的物理参数不再以裸数字出现在管线里。

### 7.8 信号处理（src/core/signal）

| 模块 | 能力 |
| --- | --- |
| fft | 基 2 FFT 与幅值谱；与 GPU 端 `fftKernelWGSL` 数学一致 |
| window | 窗函数（Hann、Hamming、Blackman 等） |
| filter | Savitzky-Golay 平滑与滑动平均滤波 |
| correlation | 自相关 ACF 与偏自相关 PACF |
| decompose | 经典加性时序分解 x = 趋势 + 季节 + 残差：趋势用对称滑动平均（偶数周期用周期加一居中平均，同 X-11），季节项按相位去趋势均值归一化到零和；残差摘要给出均值 / 标准差与 Jarque-Bera 式偏度峰度正态性检查 |
| index | 统一出口；滤波后的列可作为派生文件保存回项目并进入血缘图 |

信号能力的界面落点——信号实验室：

![信号实验室 — 加速度时序的 Welch PSD](../../assets/screenshots/platform/laboratory/signallab-psd.png)

*信号实验室对加速度时序做频谱分析：Welch PSD 主峰清晰可见并伴谐波，支持基 2 FFT 幅值谱、窗函数、Savitzky-Golay 滤波与时域处理，成品可发送到 Figure Studio 或存回项目文件。*

### 7.9 建模与推断

**回归建模（src/core/model）**

| 模块 | 能力 |
| --- | --- |
| linalg | 小型稠密线性代数：转置、乘法、Householder QR 与三角求解（只覆盖 OLS / 岭 / 多项式拟合所需） |
| ols | 普通最小二乘（QR 分解），系数表含估计值、标准误、p 值与置信区间 |
| logistic | 逻辑回归（IRLS 迭代重加权最小二乘） |
| ridge | 岭回归，K 折交叉验证选参 |
| poly | 多项式拟合 |
| nonlinear | 非线性最小二乘（Levenberg–Marquardt + 数值 Jacobian），内置 Michaelis–Menten、四参数剂量反应、指数衰减、幂律、Gaussian 峰与 Arrhenius 模型，返回参数 SE、95% CI、协方差、R²/AIC/BIC 与残差 |
| diagnostics | 2×2 残差诊断图（残差-拟合、QQ、尺度-位置、残差-杠杆） |
| index | 统一拟合入口与结果类型 |

回归能力在**模型工作台**（`/studio/model-lab`）中直接可选：OLS、逻辑回归、岭回归、多项式与非线性最小二乘共用同一套目标列 / 自变量列选择、系数表、诊断图与实验历史记录；非线性拟合的曲线与残差图可一键送入 Figure Studio。

**贝叶斯推断 · Inference Forge（src/core/inference）**

| 模块 | 能力 |
| --- | --- |
| hmc | 哈密顿蒙特卡洛采样器，含 Dual Averaging 步长自适应 |
| nuts | No-U-Turn Sampler（U 形回旋判据），无须手工设步数 |
| model / templates | 声明式似然模板（线性回归、逻辑回归等），配数据尺度化的弱先验 |
| model-catalog | 可推断模型目录与参数元数据 |
| diag | R-hat、bulk / tail-ESS、HDI、MCSE 等后验诊断 |
| compare | WAIC 与 PSIS-LOO 模型比较；PSIS 采用 0.2 倍最大权重的原始截断（不做完整广义帕累托重拟合），Pareto-k 用 Hill 型尾部估计，足以标记 k > 0.7，但不等价于完整的 loo 诊断 |
| onnx-runner | 浏览器内 ONNX 模型推理（WebGPU 加速路径） |
| types | 采样、模型与诊断的公共类型 |

推断能力在流程区块中以 `stats.mcmc`、`stats.bootstrap`、`stats.montecarlo` 三块的形式进入管线，在科研工具页中以 Inference Forge（`/studio/inference`）与模型推理（`/studio/model-inference`）两个整页呈现。

建模与推断在科研工具页中的实景：

![Inference Forge — 浏览器内贝叶斯 MCMC（NUTS）](../../assets/screenshots/platform/laboratory/inferenceforge-posterior.png)

*Inference Forge 在浏览器内（WebAssembly）运行 NUTS 采样：含 94% HDI / MCSE / R-hat / ESS 的后验摘要、WAIC / PSIS-LOO 模型对比、后验预测检查与轨迹 + 密度图，底层即本节 model / inference 内核。*

### 7.10 数据工程与可靠性内核

| 子系统 | 关键能力 |
| --- | --- |
| data-quality | Pandera 风格列级 / 表级期望契约，懒求值质量报告；类型推断与画像（四分位、IQR 离群、缺失与去重计数）、由画像反推 schema 建议、逐行隔离（quarantine）并记录拒绝原因、DataTable 适配器 |
| cleaning | 数据清洗向导的步骤模型与引擎：类型转换、缺失值策略（删除 / 均值 / 中位数 / 零 / 前向填充）、离群标注（IQR / z 分数）、去重、列重命名五类可序列化步骤；步骤永不改写输入表，支持逐步前进 / 回退 / 跳转与"撤销该步" |
| profiler | 流式单遍列画像：数值列用 Welford 精确均值方差加蓄水池采样求分位数与 MAD，修正 z 分数（\|0.6745(x−median)/MAD\| > 3.5）计离群；文本列用 HyperLogLog 估基数与 Space-Saving 求 Top-K；表级给出 Pearson / Spearman 联合采样与重复率估计，综合成 0–100 确定性质量分与问题清单，按内容指纹缓存 |
| chunked | 大分隔文件的按行窗口读取（csv / tsv / dat / xyz / txt），工作集保持在一个分块而非整文件；其余格式仍走整文件 io |
| sql | DuckDB-WASM 引擎，首次使用时懒加载；项目文件注册进 DuckDB 虚拟文件系统并暴露为表；查询支持超时与 AbortSignal，中止或超时会终止 Worker 并丢弃单例，下次调用重建实例；GB 级大文件走流式导入双通道（见下节） |
| bigdata | GB 级流式管道：`csv-stream.ts` 增量 CSV 解析器（RFC-4180 引号 / 跨块续行 / 流式 UTF-8 / 分隔符检测）、`stream-stats.ts` 单遍 O(1) 内存统计内核（Welford 四阶矩 + Chan 并行合并、t-digest 分位数、HyperLogLog 基数、在线直方图、逐列画像 ProfileBuilder）、`arrow-batch.ts` CSV 行批 → Apache Arrow 列式批次 → DuckDB IPC 批量插入 |
| sanitize | 外部产出的 SVG 先经允许列表净化（sanitizeSvg.ts）再进入渲染，剥离脚本与事件属性 |
| validation | 可组合校验器 `(value, path) => issues[]`：组合即普通函数组合，schema 是普通数据，可复用、可部分应用、可无 React 单测；类型校验器跳过 null / undefined，需要必填时用 `required()` 组合 |
| errors | 结构化错误分类法与原因链、`Result<T, E>` 显式错误值通道、退避加抖动的重试与中止、断言守卫、去重错误注册表与有界诊断环，以及全局 `error` / `unhandledrejection` 捕获 |

`Result` 类型的存在理由是边界代码不应以抛错为默认：一行非法 CSV、一个缺失文件都是调用方必须分支处理的**预期**结果，把它变成值可以让分支在 `noImplicitReturns` 下穷尽，也把堆栈开销从热校验路径上移走。

数据画像与清洗在科研工具页中的实景：

![数据画像 — 列级质量分与问题清单](../../assets/screenshots/platform/laboratory/data-profiler.png)

*数据画像页对每个列给出 Welford 均值方差、分位数、离群计数与 HyperLogLog 基数估计，并综合出 0–100 确定性质量分与按内容指纹缓存的问题清单。*

![数据清洗 — 可回退的步骤向导](../../assets/screenshots/platform/laboratory/data-cleaning.png)

*数据清洗向导由本小节 cleaning 内核驱动：类型转换、缺失值策略、IQR / z 离群标注、去重与列重命名五类步骤均可前进 / 回退 / 撤销，且永不改写输入表。*

#### GB 级数据处理（src/core/bigdata + SQL 工作台流式导入）

浏览器侧的内存边界决定了数据规模的天花板：WASM32 堆上限约 4 GB、标签页内存配额有限。本项目把可突破区（约 2–10 GB）做成一条"数据永不整体进内存"的流式管道，50 GB 以上超出浏览器能力（属 selfhost / 原生端范畴）。

**SQL 工作台大文件导入（双通道）**：超过 `LARGE_FILE_THRESHOLD_BYTES`（24 MB）的 CSV/TSV 文件不再走"全文读入 JS → 注册文本"的小文件路径，改由 `SqlEngine.registerLargeFile` 接管：

1. **文件句柄直读（Chromium 快路径）**——`showOpenFilePicker` 取得 `FileSystemFileHandle` 后经 `registerFileHandle(name, handle, BROWSER_FSACCESS, directIO)` 交给 DuckDB-WASM，由它在 WASM 内部以自身内存预算直接读盘并自动向磁盘溢出（`SET memory_limit='2GB'`），JS 侧零拷贝，`read_csv_auto` 一条语句建表。
2. **流式 Arrow 回退路径**——无句柄能力时 `file.stream()` 分块喂给增量 CSV 解析器；先取前 500 行（`TYPE_SAMPLE_ROWS`）多数投票定列型并 `CREATE TABLE`，此后每凑满 32768 行（`LARGE_FILE_BATCH_ROWS`）用 Apache Arrow 构造 Float64/Bool/Utf8 列式批次，经 `insertArrowFromIPCStream` 直插 DuckDB。全程 JS 峰值内存只有一个批次，UI 不冻结，进度按 `{phase, rows, bytes}` 回调上报。

**流式统计内核（O(1) 内存 / 列）**：导入的同时 `ProfileBuilder` 单遍扫描逐列画像——数值列用 Welford 精确算均值 / 方差 / 偏度 / 峰度（合并遵循 Chan 并行组合公式，可任意分批并行后再合并），分位数用 t-digest（rank 误差 ≤ 1/(2δ)，尾部保持单点质心），基数用 HyperLogLog（p=10 时约 1 KiB / 列），并在线聚合成直方图。这些内核与具体数据规模无关，理论上可处理无限行。

**边界与错误语义**：JSON 不支持流式导入（提示先转 CSV）；导入中途失败会清理半成品表，若引擎实例被终止则下次调用自动重建。大文件不写入项目 `FileEntry` 文本存储（那是全文寄存器），只作为 DuckDB 表存在。

#### 科学构建系统（src/core/build）

传统 DAG 执行器只回答"这次运行里哪些节点脏了"，脏集随运行结束消失。构建系统把命题换成**内容寻址**：每个节点都是纯函数，缓存键 = `H(代码指纹, 参数, 上游内容键, 环境指纹)`；只要内容相同，上一周、另一台设备、另一个项目算出的结果都可以直接复用；只要有一项不同，键就不同，陈旧值在结构上不可达。

| 模块 | 职责 |
| --- | --- |
| `hash.ts` | 双通道 32-bit FNV-1a 流式混合器（有效 64-bit 摘要）；数值一律显式小端 `DataView` 编码，跨平台一致；`canonicalize` 处理 NaN / ±Infinity / -0、Map / Set 顺序无关；`hashTable` / `hashDataset` 只覆盖内容与列名 / 类型 / 单位，忽略表 id、tags、provenance |
| `plan.ts` | 可序列化 `BuildPlan`（id、kind、params、inputs、实现指纹）；Kahn 分层拓扑、带真实环路径的环检测、悬空 / 重复 id 校验、下游影响闭包 `affectedBy` 与上游溯源 `upstreamOf` |
| `key.ts` | 四分量键（kind / params / 上游键 / 环境）与 `StepKeyBreakdown`；环境 = 应用版本 + 键模式版本 + 能力指纹；`volatileStepKey` 用于不可持久化的运行局部结果 |
| `codec.ts` | `DataValue` ↔ JSON 安全结构：f32 / f64 / i32 / u32 按类型写小端字节、纯 TS base64、字符串 / 布尔列、Dataset 轴坐标与 attrs；解码恢复真实 TypedArray，内容哈希逐位不变；`RenderedView` 视为运行时句柄，直接拒绝持久化 |
| `cache.ts` | 统一 `BuildCache` 接口：有界 LRU 内存实现 + **独立** IndexedDB 库 `ergalics-build-cache`（不触碰主库 schema / 迁移）；按 `lastUsed` 淘汰、单条大小上限、持久化失败自动降级内存 |
| `engine.ts` | 分层并行波次调度（同层并发、跨层依赖）、命中解码 / 未命中重算、`markDirty` 运行局部化、失败阻断下游（可配置 `stopOnError`）、`AbortSignal` 协作取消、逐步决策报告（命中 / 重算 / 阻断 / 失败与原因） |
| `blockAdapter.ts` | `CompiledRegion` → `BuildPlan`，保留 `getInput` / `getParam` / GPU / storage / 进度与节点状态语义；执行器源码哈希作为"代码"分量，会话内函数对象身份防止同源不同闭包误命中 |

**接入方式**：`blockStore.run()` 不再每次新建 `DagExecutor`，而是复用同一 `BuildEngine`（其缓存跨运行、跨会话存活）。画布节点状态、`stop()` 取消、编译诊断与 `FLOW_RUN_FINISHED` 事件保持原语义；事件载荷新增 `build` 统计（总节点、命中、重算、阻断、失败、命中率、计划指纹、环境指纹），并随运行记录写入 `RunRecord.params`。

**有意的语义修正**：`markDirty()` 过去依赖"执行前先从脏集移除"才不被吞掉，且运行结束即失效。构建系统把它解释为"该结果含隐藏 / 非确定输入"，因此本次运行不落盘，并删除同键旧条目，下游改用运行局部键强制重算——严格强于旧行为。`RenderedView` 不持久化；Node 测试环境没有 `window`，`blockStore` 选内存缓存，避免 IndexedDB 垫片在假定时器下挂起。

**验收**（`tests/build/`，59 个测试）：10,000 节点 DAG 全量计算与二次全命中；参数改动只重算受影响子图；25 组确定性随机 DAG 属性测试，增量结果与冷缓存 / 直接求值逐节点一致且无陈旧值；TypedArray 编解码后内容哈希不变；损坏缓存条目按未命中处理；取消、失败阻断、并发上限与运行局部分支均有覆盖。

### 7.11 科研工作流与交付

| 子系统 | 关键能力 |
| --- | --- |
| experiment | 运行记录模型与 A/B 参数对比：一次执行（流程 / 积木 / 代码 / 笔记本 / 扫描 / 不确定度 / 建模 / 推断）的耐久快照，存于 IndexedDB `runs` 存储而**不**写进 `.clproj`，使项目文件保持小巧；按 projectId 建索引，项目删除时一并清理；内容哈希复用 repro 的 FNV-1a |
| lineage | 数据血缘图与分层布局：以运行记录上的文件 id 把项目文件（源）连到运行（变换），采用 Sugiyama 式分层 DAG 画法（最长路径分层、单趟重心排序、行居中），无 React / store / DOM 依赖 |
| sweep | 参数扫描领域层：`expandPlan` 把 SweepPlan 展开为确定性设计点——全网格 / 列表轴走完整笛卡尔积，全拉丁超立方轴按维度分层抽样，混合 lhs / grid 方案被拒绝（样本量无歧义定义）；纯 TS，全部校验可测 |
| figure | 出版级组图：FigureSpec 是挂到期刊模板网格（IEEE / Elsevier 栏宽、色盲友好调色板）上的多面板 PlotSpec 容器；`composeFigure` 渲染单张独立 SVG（嵌套面板 viewport 加 a/b/c 面板标签），`exportFigure` 处理 SVG / PDF / PNG-600dpi 下载；组图只重新定尺寸，**不**修改原 PlotSpec |
| submit | 投稿前检查门：`runSubmissionCheck` 依据目标期刊档案（IEEE / Elsevier）遍历图文档（模板、面板、图注、导出设置），返回按图像 / 标注 / 文本 / 元数据分组的通过与失败项；每个失败项带 i18n 消息、修复键与问题控件的 DOM id，使界面可以提供"定位问题"；`caption.ts` 依据图型、列名与可选统计量草拟中英双语的"图 1. …"图注 |
| report | 交互式报告构建器：`buildReport` 把 ReportSpec（有序章节：标题、Markdown、Figure Studio 图、数据表、运行摘要、筛选器）构建成**单一自包含 HTML**——内联 CSS、内联 SVG、内联 JSON 数据与零依赖的原生 JS 控制器（筛选联动、可排序表格）；所有用户字符串先转义，内嵌 JSON 以 `<script type="application/json">` 输出并将 `<` 做 unicode 转义，杜绝 `</script>` 载荷逃逸 |
| package | 补充材料打包：manifest.json（项目元数据、运行记录、血缘图、作者与许可表单）加可选的原始数据文件与代码会话，用 fflate 打成研究者随论文一起上传的 ZIP |
| notebook | 笔记本模型：markdown / 代码单元的扁平列表，持久化在 `project.state.notebook`；执行语义在 notebookStore（Pyodide 运行时是有状态且页面级的），模块本身只持有单元模型、输出模型与一个安全的小型 markdown 渲染器 |
| course | 课程模式领域模型：本地优先的教学闭环——教师创建课程（由本地身份字符串标识，无账号体系）、发布绑定学科模板的作业，学生领取任务、在项目中作业并提交运行结果的 repro.lock 快照，教师查看学生 × 作业矩阵、记录评分与评语，并把整个班级按学生一目录导出为包；持久化在 IndexedDB `courses` 存储 |
| gallery | 作品长廊：内置精选目录（catalog.ts）与本地"我的分享"存储（localStorage），记录用户分享出去的作品元数据与净化后的快照 HTML，使详情弹窗可离线重开；v1 不上传任何内容，下架只做标记（保留审计轨迹）并从所有列表过滤 |
| templates | 学科模板目录：把早期"功能演示"样例改写为学科情景模板，每个从真实研究问题出发，附带确定性示例数据集与 3–6 步引导；模板内容以 `{ zh, en }` 对形式内嵌（不走全局 i18n 字典），只有周边 UI 框架使用 `tpl.` 键 |

交付与协作子系统的界面实景：

![报告构建器 — 单一自包含 HTML](../../assets/screenshots/platform/laboratory/report-builder.png)

*报告构建器把有序章节（标题、Markdown、Figure Studio 图、数据表、运行摘要、筛选器）编译成单一自包含 HTML——内联 CSS / SVG / JSON 与零依赖的原生 JS 控制器，筛选联动、表格可排序。*

![Figure Studio — 出版级组图与投稿检查](../../assets/screenshots/platform/laboratory/figurestudio-em.png)

*Figure Studio 挂在期刊模板网格（IEEE / Elsevier 栏宽、色盲友好调色板）上组合多面板组图，并提供图注起草器与投稿前检查门（submit 内核）。*

![参数扫描 — 全网格 / 拉丁超立方设计点](../../assets/screenshots/platform/laboratory/parameter-sweeps.png)

*参数扫描把 sweep 的 SweepPlan 展开为确定性设计点：全网格 / 列表轴走完整笛卡尔积，拉丁超立方轴分层抽样，混合方案被拒绝以保证样本量定义无歧义。*

![课程模式 — 本地优先的教学闭环](../../assets/screenshots/platform/laboratory/course-mode.png)

*课程模式实现 teacher–student 教学闭环：教师发布绑定学科模板的作业，学生提交运行结果（repro.lock 快照），教师以学生 × 作业矩阵评分并把全班导出为包。*

### 7.12 语言运行时与 AI 助手

| 子系统 | 关键能力 |
| --- | --- |
| pyodide | 代码模式 Python 运行时：`pyodide-worker.ts` 在 Web Worker 中启动 CPython，`studio.py.ts` 作为可导入模块注入 `sys.modules`，`runtime.ts` 把 PyodideClient 接到编辑器 store 与渲染桥——流式回传 stdout/stderr、把绘图载荷转给积木模式同一条 RenderedView → 插件通路、把 Python 变量快照转成面板可用的 DataValue |
| r | R 运行时工厂 `createRRuntime({ preferFull })`：优先尝试 webR 完整运行时，若 bundle 缺失或启动失败则回落到内置 IR 引擎并记录 `fallbackReason` 供界面如实告知；`preferFull = false` 时直接走内置引擎。内置路径无外部依赖，必须始终可用——当前发行版即以此路径运行完整 `studio.*` DSL |
| monaco | Monaco 编辑器宿主与语言服务装配（懒加载），并提供 `studio.*` 补全数据 |
| ai | 助手双模式策略：离线（默认）是 `intents.ts` 的纯 TS 规则引擎，把自然语言请求（如"对 x 和 y 做相关分析并画散点图"）经五类意图模板（相关 / 回归 / 分布 / 检验 / 筛选）合成为可运行的 `studio.*` Python 代码，全程不联网；在线模式要求**同时**具备显式授权标志与已配置端点，缺一即拒绝或降级，使提示词不会意外外泄；`validateStudioApi` 保证生成的调用不超出真实运行时模块的 API 白名单，助手绝不臆造接口 |
| theme-pack | `.cstheme` 主题包：纯声明式数据（CSS 自定义属性覆盖、字体偏好、密度模式与可选图表配色），**绝不携带可执行内容**；`parseCsTheme` 是唯一校验闸门——严格拒绝每层未知键、拒绝 `__proto__` / `constructor` / `prototype` 等危险原型键、要求 CSS 变量名为 `--kebab-case` |

### 7.13 支撑设施

- **运行日志导出**：`logger.ts` 聚合会话日志，配合 `download.ts` 支持从工作台导出日志文件，便于问题反馈与回归定位。
- **插件缓存与示例资产**：`pluginCache.ts` 与 `exampleAssets.ts`、`examples.ts` 支撑内置示例数据与示例项目（`examples/data` 下 189 个样例文件、`examples/projects` 下 11 个 .clproj 项目、`examples/code` 下 9 个 Python 示例）的发现与加载。
- **viewport2d 与 dataFiles**：2D 视口抽象（快照式访问，插件卸载安全）与项目数据文件注册（`setProjectFiles` 与 `resolveDataFile`），使项目自有文件、内置示例与代码模式 `_FILES` 共享同一套加载逻辑。
- **工具交接与产物落盘**：`labHandoff.ts` 支持工具间一次性数据交接，`workspace-artifacts.ts` 把实验产物保存进项目工作区，`recentTools.ts` 记录最近使用的科研工具。
- **OPFS 与迁移**：`opfs.ts` 提供大文件分块存储，`opfs-migration.ts` 把既有 IndexedDB 数据平滑迁移，项目元数据仍留在 IndexedDB。
- **事件与启动**：`events.ts` 提供插件↔插件、插件↔宿主的类型化发布订阅总线，`boot.ts` 作为启动序列闸门，`settings.ts` 管应用设置，`cpu-info.ts` 探测 CPU 能力供基准与画像参考。
- **PWA 与跨站导航**：`pwa.ts` 处理离线缓存与服务工作者预缓存清单（由 `gen-sw-precache.mjs` 生成），`site-links.ts` 负责工作台、官方站点与文档站三者的互相跳转。
- **引用与归档**：`citation.ts` 生成软件引用与归档元数据，由 `gen-citation-cff.mjs` 与 `check-citation.mjs` 维护 CITATION.cff。
- **性能基准**：`bench/` 的 `runAllBenchmarks()` 执行导入 / 计算 / 渲染 / 内存四类关键路径套件，返回含环境信息（Node 版本、平台、架构、CPU 型号、日期）的结构化结果，由 `scripts/bench-run.mjs` 在 Node 中无头运行并写入 `bench-results.json`，再与 `bench/baseline.json` 对比（详见 08 篇）。

这 59 个子系统与 45 个根级模块共同构成产品的"科学"底座：统计、建模与推断保证结果的专业性，I/O 与数据工程保证数据入口的开放性与可信度，绘图与组图保证输出的出版级质量，可复现性与交付管线保证结论可以被别人原样重放并随论文一起交付。

## 第八章 测试与质量保障

### 8.1 单元测试（Vitest）

运行方式：`pnpm test`（即 `vitest run`）执行全部单测；`pnpm run verify` 先做类型检查再跑单测，是贡献指引中要求保持绿色的组合检查。

测试文件按主题组织在 `tests/` 下：147 个位于根目录（插件运行时与横切关注点），116 个按子系统分入各自子目录：

| 主题 | 文件数 | 覆盖内容 |
| --- | --- | --- |
| 插件运行时与插件族（根目录） | 223 | 内置插件、科研 / 地理物理 / 环境 / 生物 / 数据插件、结构与化学插件、电磁特征值与流体耦合、三维可视化、插件增强与缺陷回归、沙箱与 cspkg、文件格式路由、Git 适配器、GPU 服务与 WASM、主题包、i18n、可访问性与对比度、引用元数据、PWA、画廊、课程、清洗、投稿、存储与运行记录、应用状态库；以及科研级插件套件 32 个插件的内核单测（化学：滴定 / 反应级数 / 图灵斑图，物理：量子求解器 / 伊辛 / 热机 / 扩散 / 衍射 / 轨迹，工程：电路 / 桁架 / 控制，生物与环境：药代 / 孟德尔 / 神经元 / 捕食者-猎物，地学：碳定年 / 土壤水 / 水文，数学：傅里叶 / 域着色 / ODE 场，统计：CLT / 马尔可夫 / Zipf，经济与心理：期权 / 演化博弈 / 信号检测论 / 反应时，天文与数据：凌星 / 赫罗图 / 图像处理） |
| 编辑器与 IR（editor/） | 17 | 共享 IR 校验与往返、Blockly JSON 与 IR 互转、解释器、JS 与 Python 代码生成、三模式 sync-threeway、积木 i18n、编辑器状态库、Studio API、代码示例，以及 `roundtrip-all-langs.test.ts` 固化的三语言自由往返 |
| 区块系统（blocks/） | 13 | 数据表运算、区块目录与注册表、编译器、执行器、几何、统计区块、文件数据、操作符、可视化桥接、单位 |
| 统计内核（stats/） | 13 | 描述统计、假设检验、多重比较校正、效应量、功效分析、特殊函数、结果叙述转写 |
| 平台核心（core/） | 31 | 计算服务与 WGSL 内核、OPFS 与迁移、分隔文本解析、VFS 路径、Worker 池、工作区搜索 |
| 状态库（stores/） | 9 | project / notebook / experiment / chunk / block / aiPanel、项目隔离、状态编排、工作台会话 |
| 数值内核（numerics/） | 5 | 插值、ODE 积分器、优化、求根、稀疏线性代数 |
| 有限元（fem/） | 31 | Delaunay 网格、Poisson、传热、弹性 |
| Python 运行时（pyodide/） | 4 | REPL 命令、Studio 变量、Worker 代码片段、工作区文件 |
| 终端（terminal/） | 3 | 命令续行、终端状态、窗口几何 |
| I/O（io/） | 4 | HDF5 / NetCDF / FITS / Zarr 加载器与辅助 |
| R 运行时（r/） | 4 | 运行时工厂、完整运行时回落、DSL、webR 桥 |
| 可复现性（repro/） | 4 | 随机数、运行清单、锁文件（含 v2）、快照 |
| 不确定度（uncertainty/） | 3 | Bootstrap、蒙特卡洛、MCMC 与诊断 |
| 模板（templates/） | 3 | 学科模板目录、插件脚手架、引导流程 |
| 插件签名 / 推断 / 扫描 / 组图 / 科研工具 | 各 2 | 签名验证与网站包、贝叶斯模板与 ONNX、设计点展开、组图合成与持久化、科研工具预算与第二轮审计 |
| 其余单文件模块 | 各 1 | AI 助手意图、化学、分块读取、数据质量、血缘、模型、笔记本、打包、页面、绘图、画像、报告、信号、SQL |
| 单位（units/） | 2 | 带量纲的数量与换算 |

值得注意的测试技术：

| 技术 | 说明 |
| --- | --- |
| 模块级缓存重置 | 像 WASM 加载器这类带模块级状态的模块，每个用例前用 `resetModules` 加 `doMock` 重置，再动态导入新实例，避免用例之间互相污染 |
| FakeWorker 驱动真实运行时 | 插件 Worker 的 RPC 用假 Worker 承载真实的运行时实现，在 Node 里完成端到端往返，无需浏览器 |
| 严格模式的陷阱有专门说明 | `new Function` 在严格模式下无法同时使用 `"use strict"` 指令与默认参数值，遗留沙箱为此改用普通参数并显式传 `undefined`——这类"看起来是风格问题、实则是正确性问题"的点都沉淀在测试注释里 |
| 回归用例制度化 | 已修复的插件缺陷沉淀为 `pluginBugfixes` 等回归用例，i18n 键值在测试中校验齐备，避免复发 |

#### 8.1.1 科研插件的质量门禁

科研插件除了功能正确，还必须**数值可信**。为此有四道专门的门禁，全部覆盖全部学科插件：

| 门禁 | 文件 | 断言 |
| --- | --- | --- |
| 死参数审计 | `tests/research-params.test.ts` | 每个参数都必须改变输出；改变不了它的参数等于面板上的谎言。布尔控件按两个状态探测，警告文本也计入"可观察效果" |
| 数值健壮性审计 | `tests/research-numerical-audit.test.ts` | 用真实链路（载入表格 → 计算 → 发布）驱动每个插件，输入退化表、常量表、极端量级、重复行、近零离散度：不得抛异常、不得发布 ±∞、问题必须被披露（NaN 或警告）、相同输入必须给出相同输出 |
| 参考值对照 | `tests/research-inference.test.ts`、`research-factors.test.ts`、`research-reliability.test.ts`、`research-timeseries.test.ts`、`research-proportions.test.ts` 等 | t 分布临界值、Wilson 区间、Weibull 极大似然、因子分析、时序趋势等与理论解逐一对照 |
| 确定性 | `tests/research-specs.test.ts` | 同一输入两次运行必须给出完全相同的指标 |

### 8.2 端到端测试（Playwright-core）

每套脚本各自启动 `vite preview` 生产预览（个别套件例外），驱动无头浏览器，断言真实像素与零控制台错误：

| 套件 | 端口 | 覆盖内容 |
| --- | --- | --- |
| smoke-test | 4173 | 启动、自动加载插件、自动建项目、响应式参数、最近项目恢复 |
| verify-ui | 4173 | 改版后的功能回归与布局几何：尺寸、主题切换、画布可见性、插件列表 |
| verify-fixes | 4177 | 自动适配、统一等宽字体、Run 控件开关、顶栏分簇 |
| verify-3d | 4199 | 宿主 Three.js 场景中的三维点云 |
| verify-plugins | 4198 | 三维与二维视口可见性互斥、等值线渲染涡旋场、散点与龙卷风示例 |
| verify-webgpu | 4289（dev server） | 两阶段：`tests/e2e/webgpu.html` 在无头 Edge（SwiftShader 软件适配器）中申请真实 WebGPU 设备，用 `packages/sci-kernels/src/gpu/wgsl.ts` 的真实 WGSL 内核驱动原生核心模块接口（缓冲、内核编译、dispatch、mapAsync 回读），对严格场景与边界场景分别比较 GPU 与 CPU 积分器（容差 5e-3 与 0.02）；再在应用内加载粒子插件与星系样例、点击"GPU 计算"，断言成功提示上报真实引擎与实测 GPU 时间 |
| verify-block-mode | 4174 | 积木模式：模式切换、编译、运行、积木到代码同步 |
| verify-code-mode | 4175 | Monaco 加 Pyodide：运行 Python、变量面板、控制台、绘图画布 |
| verify-lang-modes | 4176 | R / JS 代码模式与跨模式切换、R→JS 互译、Flow ⇄ Block ⇄ Code 无损循环 |
| verify-ai-samples | 4211 | 样例对话框逐个加载四个 AI 训练样本并捕获提示文案，使解析失败可观测而非靠推断 |
| verify-ai-training | 4199 | AI 训练器：超参面板、样例加载、TF.js 真实训练与实时损失曲线、模型切换重置默认超参、逻辑回归决策边界、MNIST CNN 数字缩略图 |
| verify-research | 4173 | 科研工具链路：启动器 → 运行记录 → 血缘 → 图表工作台 → 补充材料打包 → 笔记本 |
| verify-r-runtime | 自定 | webR 完整运行时检查：进入代码模式切换 R 语言后引擎徽标须翻转为完整 R 标签，真实 R 程序打印到控制台；回落时捕获原始导入错误供回落提示展示 |
| verify-site | — | 合并部署产物完整性：本地静态服务器逐路径探测，8 条规范路径全部返回 200 且非空 |

**运行器**。`pnpm run test:e2e` 即 `node scripts/e2e-run.mjs`，串联 **11 套**：`smoke-test`、`verify-ui`、`verify-fixes`、`verify-3d`、`verify-plugins`、`verify-webgpu`、`verify-block-mode`、`verify-code-mode`、`verify-ai-samples`、`verify-ai-training`、`verify-research`。运行器带 `--continue` 语义——某个套件失败后继续跑完其余套件，最后打印 pass / fail 汇总表并在任一失败时以非零码退出，替代了旧 npm 链"首个失败即停"的行为；也支持按名筛选（`node scripts/e2e-run.mjs smoke ui`）与 `--parallel <n>` 并发（端口冲突由 harness 自动让位）。

**链路与链外**。不在上述链内的三个脚本各有独立入口：`verify-lang-modes` 依赖 Monaco 与 Pyodide 的完整加载（耗时较长），`verify-r-runtime` 需要 webR vendor 产物在场，`pnpm run verify:site` 校验的是合并部署产物而非开发预览（`--merge` 时先跑 `merge-deploy.mjs`，再对 `pages-out` 起本地静态服务器，逐路径断言 8 条规范路径——站点根、favicon、`/app/` 工作台、`/app/docs/` 文档站与其深页——全部 200 且非空）。

**共享 harness**。所有套件都走 `scripts/_harness.mjs`，把过去散落在各脚本里、只在某台机器上成立的三件事统一为"从环境解析并带合理默认值"：浏览器可执行路径（按平台列出候选，Edge 优先、Chrome 兜底，CI 可用 `CHROME_PATH` 钉住）、截图目录（系统临时目录）、预览端口（被占用时自动另取）。harness 同时保证清理，断言失败不会泄漏预览服务或浏览器进程。

贡献指引要求：新插件或新功能必须附带端到端检查。

### 8.3 性能基准与体积预算

性能回归靠**基线对比**而非绝对阈值，且基线按环境分文件：

- `src/core/bench/` 的 `runAllBenchmarks()` 执行导入 / GPU 内核 / 渲染帧率 / 内存四类关键路径套件，返回含环境信息（Node 版本、平台、架构、CPU 型号、日期）的结构化结果。
- `pnpm run bench`（`node --expose-gc scripts/bench-run.mjs && node scripts/bench-compare.mjs && node scripts/bench-report.mjs`）在 Node 中无头运行并写入 `bench-results.json`；`scripts/bench-compare.mjs` 与基线逐指标比对——`bench/baseline.json` 面向开发机，`bench/baseline.<platform>-<arch>.json`（仓库中已有 `baseline.linux-x64.json` 与 `baseline.win32-x64.json`）面向 CI，因为共享 Runner 上的数字与开发桌面没有可比性；`scripts/bench-report.mjs` 产出单文件 HTML 报告。CI 场景用 `bench:ci`（比对与报告均带 `--env-baseline`）。
- 新环境首次运行没有基线时，`bench-compare.mjs` 记录一份并以 0 退出，由 bench 工作流把该文件提交回仓库，供后续运行真正设门禁。另有两类**硬件噪声守卫**会重录基线而非误报失败（重录文件**故意不提交**，避免"每次运行都产生一次提交"的噪声）：① Runner 报告的 CPU 型号或 Node 版本与基线不一致；② CPU/Node 字符串相同、但吞吐指标中 ≥75% 同向回归且内存指标全部持平——这是同型号 CPU 被换到不同宿主机（微码/固件/负载不同）的典型签名；选择性或混合方向的真实代码回归不会命中该守卫，仍会正常失败。
- 体积侧由 `scripts/build-budget.mjs` 分析构建产物（`dist/`，合并部署后为 `pages-out/app/`），对照仓库根的 `budget-baseline.json` 做门禁（FR-06）。

### 8.4 持续集成（8 条工作流）

| 工作流 | 触发 | 关键步骤与门禁 |
| --- | --- | --- |
| **ci** | push 到 main、所有 PR | 两个 job。`verify`：引用元数据与 i18n 键检查 → Turbo typecheck → ESLint → `pnpm test` → 生成 WASM 存根 → `build:web` → 性能预算（FR-06）。`e2e-smoke`：构建后跑 `e2e-run smoke ui` 两套最快端到端（Runner 自带 Chrome 经 `CHROME_PATH` 钉住），全套件留在本地。任一步失败即红 |
| **bench** | push 到 main、发布 Release | `pnpm run bench:ci`（跑基准 + 按环境基线比对）→ 首次运行提交环境基线（该 job 持 `contents: write`）→ 结果写入 job summary 并上传 artifact；发布时作为附件挂到 Release（FR-23） |
| **security** | push 到 main、PR、每周一 03:00 UTC、手动 | 三个并行 job：OSSF Scorecards（v2.4.4，SARIF 产物留存 30 天）、SBOM 生成（CycloneDX 1.5，由无依赖 Node 脚本从 `package-lock.json` 生成，留存 90 天）、`npm audit`（**high / critical 阻断合并**，带需写明理由与后续 issue 的 `AUDIT_ALLOWLIST` 豁免机制，豁免项降级为警告） |
| **release** | 推送 `v*` 标签 | build：生成 WASM 存根 → `build:web` → 生成 `CITATION.cff` → 打包 dist zip；archive：Zenodo 存缴并铸造 DOI，**未配置 `ZENODO_TOKEN` 时显式报错并给出三步配置指引**，而不是静默跳过归档；release：发布 GitHub Release，附 zip、`CITATION.cff` 与 DOI |
| **deploy** | push 到 main、手动 | 装 Rust（`wasm32-unknown-unknown` 目标，带缓存）与 `wasm-bindgen-cli 0.2.127` → `build:wasm` 编译真实 WASM → 构建工作台 `app/` 与官网根站 → `deploy:merge` 合并产物 → `verify-site` 校验 8 条规范路径 → 发布 GitHub Pages |
| **windows** | push 到 main、手动、由 release 调用 | 复用已构建的 Web 渲染层 → 安装 `deploy/windows` 依赖 → `windows-build.mjs --from-dist` → 上传未签名 NSIS 安装器 |
| **linux** | push 到 main、手动、由 release 调用 | 复用已构建的 Web 渲染层 → 安装 `deploy/linux` 依赖 → `linux-build.mjs --from-dist` → 上传 AppImage + deb |
| **android** | push 到 main、手动、由 release 调用 | 复用已构建的 Web 渲染层 → JDK 21 + Android SDK → `android-build.mjs --from-dist` → 上传未签名 APK |

**CI 里没有 Rust 工具链**（deploy 除外）：其余工作流的 `dist` 由 `scripts/make-wasm-stub.mjs` 生成模块存根，因为 `vite build` 会把 `src/core/wasm.ts` 中的动态导入切成独立 chunk，构建期只需要该 chunk 存在、不需要真实内核。

**构建链自带门禁**：`pnpm run build` = `build:wasm` → `turbo run typecheck` → `turbo run build --filter=@ergalics/studio` → `build-docs`，任一步失败即中止；纯前端场景可用 `pnpm run build:web`（跳过 WASM 编译，以存根开头）。

### 8.5 工程脚本

`scripts/` 下 57 个工程源文件（51 个 `.mjs` + 1 个 `.py` + 5 个 `.d.mts` 类型声明，另有基准运行日志与 CSP 策略）按用途分为七类：

| 类别 | 脚本 |
| --- | --- |
| 端到端与 harness | `e2e-run.mjs`（运行器：--continue、汇总表、--parallel）、`_harness.mjs`（共享 harness）、`smoke-test.mjs`、`verify-*.mjs`（13 个：webgpu / 3d / plugins / code-mode / block-mode / lang-modes / r-runtime / ai-samples / ai-training / research / ui / fixes / site）、`_line-check.mjs`（目检 Monaco 当前行与选区实际渲染色） |
| 性能与预算 | `bench-run.mjs`、`bench-compare.mjs`、`bench-report.mjs`、`build-budget.mjs` |
| 构建与部署 | `build-wasm.mjs`、`make-wasm-stub.mjs`、`build-docs.mjs`、`merge-deploy.mjs`、`gen-sw-precache.mjs`、`copy-pyodide.mjs`、`copy-webr.mjs`、`vendor-blockly-media.mjs` |
| 资产与示例生成 | `make-example-data.mjs`（重建 distribution.dat、field.json 与图像演示的 base64 测试图案）、`make-example-projects.mjs`（从样例数据构建示例 .clproj）、`gen-ai-examples.mjs`（种子化 PRNG，产出确定、可提交、可被学习者检查的 CSV） |
| 合规与签名 | `sign-cspkg.mjs`（.cspkg 签名 CLI：--genkey 生成密钥、签名与校验）、`gen-sbom.mjs`（CycloneDX SBOM）、`gen-citation-cff.mjs`、`check-citation.mjs` |
| 领域专项 | `chem-reactmd-validate.mjs`（用真实载荷在低 / 高温两端运行目录内全部反应的 Python NumPy 引擎并打印对照表，确认每个反应只在高温下物理完成）、`repro-plugins.mjs`（两个商赛插件 fluid-cfd-coupler 与 em-eigensolver 的一次性复现与基线核对）、`make-qr.py`（二维码生成） |
| 技术文档排版 | `build-tech-docs.mjs`（md → 分页 HTML → A4 PDF）、`build-tech-summary.mjs`（从分篇汇编合集，使合集不可能与分篇漂移） |

其中 `gen-citation-cff.mjs` 与 `check-citation.mjs` 一写一校，共同维护 `CITATION.cff`（校验脚本比对 `src/core/citation.ts` 中硬编码的作者 / 许可与 `package.json`，漂移即以非零码退出并使 CI 变红）；`gen-sw-precache.mjs` 生成 Service Worker 预缓存清单，使离线可用范围与构建产物严格一致；`copy-pyodide.mjs` 与 `copy-webr.mjs` 把 Python / R 运行时 vendor 到本地自托管，避免运行时依赖公网 CDN。

**技术文档排版链路**。`docs/technical/` 下的十一份文档由 `node scripts/build-tech-docs.mjs` 重建：Markdown 经内置的子集解析器转成区块，mermaid 围栏在构建期用无头浏览器渲染为内联 SVG（产物不含任何客户端脚本，PDF 里是可缩放的矢量图），随后在真实页面尺寸下**逐块测量高度**并按页高装填——固定高度的 `.page` 配 `overflow: hidden`，靠目测平衡内容会在任何一节变长时把内容裁掉，因此分页必须由测量驱动。测量结果同时回填目录页码，并在生成后逐页复检"内容是否越过下边距"，发现溢出即以缩小后的可用高度重排。技术总结（`Ergalics Studio.md`）则由 `build-tech-summary.mjs` 从各分篇源码汇编，因此不可能出现"分篇已改、合集还写着旧数字"的情况。

### 8.6 质量原则

1. **纯函数优先**。编译器、统计内核、绘图与组图引擎、代码生成与 IR 转换全部是纯函数，可在 Node 环境直接测试；血缘图的分层布局同样无 React / store / DOM 依赖。
2. **副作用收口**。区块系统里只有渲染桥接一个带副作用的模块，执行器异步但无副作用；研究工具页的胶水层（`researchUi.ts`）也被刻意写成无 React 依赖的薄层，以便单独测试。
3. **数值一致性兜底**。每个 GPU 内核都有数学一致的 CPU 实现，单测与端到端两层校验二者一致——这是"自动降级"能够被信任的前提。
4. **边界显式化**。边界输入抛结构化错误、空数据启动有守卫提示、环境缺失如实自检报告，而不是静默失败或静默降级；可复现性有专门的门禁文档告知。
5. **不静默跳过**。需要归档就必须归档（Zenodo 未配置即报错并给指引），需要门禁就必须门禁（审计豁免要写明理由），第一次运行没有基线就记录并提交——把"没跑成"和"跑过了"区分清楚。

## 第九章 使用指南

### 9.1 技术栈与环境要求

Ergalics Studio 是纯前端的单页应用，唯一的强依赖是一个现代浏览器；唯一可选的本地工具链是 Rust（只用于把原生核心编译成 WebAssembly，缺失时前端优雅降级）。

| 层级 | 选型 |
| --- | --- |
| 界面 | React 19、react-router-dom 7、Zustand 5 |
| 语言 | TypeScript 5.7（strict 模式） |
| 构建 | Vite 8 + Vitest |
| 可视化 | 原生 Canvas/WebGL、Three.js、WGSL 计算着色器 |
| 编辑器 | Monaco Editor、Blockly 13 |
| 运行时 | Pyodide（CPython）、webR、DuckDB-WASM、TensorFlow.js |
| 科研 I/O | h5wasm、netcdfjs、fitsjs、zarrita、parquet-wasm（配 apache-arrow） |
| 打包与压缩 | fflate、lz-string |
| 原生核心 | Rust（wasm32-unknown-unknown）+ wasm-bindgen 0.2 |
| 端到端测试 | playwright-core 驱动无头 Edge |
| 协议 | MIT |

浏览器侧要求 WebGPU / WebAssembly / Web Worker / IndexedDB。WebGPU 与 WASM 均为可选：缺失时应用在欢迎页如实自检报告，并把计算回退到 CPU 实现。

### 9.2 安装、运行与构建

```bash
pnpm install          # 安装依赖
pnpm run dev          # 启动开发服务器
pnpm run build        # 完整构建：WASM 核心 → 类型检查 → 工作台 → 嵌入文档
pnpm run build:web    # 只构建前端（跳过 Rust 步骤）
pnpm run preview      # 预览生产构建
```

质量检查：

```bash
pnpm test             # Vitest 单元测试
pnpm run verify       # Turbo typecheck + Vitest 单元测试
pnpm run test:e2e     # Playwright 端到端套件（需本机浏览器）
pnpm run bench        # 性能基准并对基线
```

`pnpm run build` 自带门禁：WASM 编译、Turbo typecheck、打包、文档站构建任一步失败即中止。`pnpm run lint` 会先跑 ESLint，再跑 `turbo run typecheck`；各工作区均启用 TypeScript 严格模式。

### 9.3 数据格式支持

| 类别 | 格式 | 说明 |
| --- | --- | --- |
| 表格与文本 | CSV、TSV、DAT、TXT、MD | 分隔文本与表格数据，项目数据文件可直接导入 |
| XY 谱线文本 | XY、XYE | 两列（2θ–强度，XYE 含误差列）x–y 文本数据，`#` 行为注释，XRD 衍射图谱分析等插件直接载入 |
| 网格与点数据 | JSON、XYZ | 数值网格、标量场与点云（JSON 矩阵 / XYZ 列） |
| 矩阵与数组 | MTX、NPY、NPZ | Matrix Market 稀疏矩阵与 NumPy 数组（电磁谐振特征值求解等） |
| 化学结构 | CIF、POSCAR、VASP | 晶胞结构：原子、周期性化学键与密度估算 |
| 地理与轨迹 | GeoJSON、GPX、ASC | 矢量地图、GPS 轨迹、ESRI ASCII Grid 高程 |
| 生物序列与遗传 | FASTA、FA、VCF | 序列比对与分析、群体遗传变异数据 |
| 图像 | PNG、JPEG、WEBP、GIF | 图像查看器加载位图 |
| 科研二进制 | HDF5（.h5/.hdf5/.hdf、MAT v7.3、h5ad）、NetCDF（.nc）、FITS（.fits/.fit）、Zarr（.zarr）、Parquet（.parquet） | 纯 TypeScript 调度器按魔数分派到各加载器，解码后以 CSV 落入项目 |
| 项目 | .clproj | 工程自有格式，lz-string 压缩 |
| 插件包 | .cspkg | fflate 打包，加载时校验清单与可选签名 |
| 主题包 | .cstheme | 纯声明式数据，绝不携带可执行内容 |

大文件先经分块读取与内容指纹，再交由 Worker 池并行解析。

### 9.4 示例资源一览

| 位置 | 内容 |
| --- | --- |
| examples/data | 每个内置插件附带的可加载示例数据集 |
| examples/projects | 11 个真实 .clproj 流程管线（信号分析、分箱统计、双管线对比等） |
| examples/code | 9 个 Python 示例程序（EDA 管线、蒙特卡洛估圆、信号平滑等） |
| src/editor/block/samples.ts | 5 个积木示例程序（星系散点、遥测折线、随机直方图等） |
| src/core/templates | 学科模板目录，附确定性数据集与 3–6 步引导 |

### 9.5 参与贡献

贡献流程要求：改动前先阅读根目录 README、`CONTRIBUTING.md`、`AGENT-REQUIREMENTS.md` 与对应的 `PLUGIN-*-REQUIREMENTS.md`；新增插件或功能需附带端到端检查；提交前保持 `pnpm run verify` 绿色。已修复的缺陷应沉淀为回归用例，而不是只改代码。

### 9.6 许可证

MIT。软件引用与归档元数据由 `CITATION.cff` 维护（由脚本从 package.json 生成并在 CI 中校验），打标签发版时会自动归档到 Zenodo 并铸造 DOI。
## 第十章 技术创新

### 10.1 技术创新

- **四模式同源 IR。** 积木、流程、代码三种模式经由同一份中间表示双向互转，配有专门的往返互转单元测试，端到端套件 verify-lang-modes 校验 Flow ⇄ Block ⇄ Code 无损循环；代码模式的缓冲区内容可解析回 IR，Python / R / JavaScript 三种语言之间可自由往返互译。同一条分析逻辑可以积木、流程图与脚本三种形态存在并随时切换。
- **浏览器内全栈运行时。** Python 由 Pyodide Worker 中的真实 CPython 执行（`studio` 作为可导入模块注入），R 由 vendored webR 0.6.0 运行时执行（资源缺失时回退 IR 引擎），持久化基于 IndexedDB 与 OPFS；Python / R 运行时 vendor 到本地自托管，不依赖公网 CDN，可离线使用。
- **真实 GPU 计算与优雅降级。** 14 个真实 WGSL 计算内核（含 D2Q9 流体、全对 N-Body、波动方程、FFT、K-means、SpMV）在 WebGPU 可用时由 GPU 执行，每个内核都配数学一致的 CPU 实现，单元测试对两条路径做数值一致性校验；数据规模低于阈值或设备缺失时自动回退 CPU，引擎选择写入运行记录，可追溯。
- **两个竞赛级求解器。** 电磁谐振特征值求解器面向十万阶非正定厄密稀疏矩阵，提供厚重启 Lanczos、块 LOBPCG 与 Jacobi-Davidson 三种内核，特征对经真实残差认证；1D–3D 双向耦合求解器以多速率时间步协调与粗-细时间子循环驱动 1D 管网–3D 场瞬态仿真，正反向边界耦合配守恒性审计。
- **沙箱 + 签名双防线。** 第三方包默认以隔离模式运行在 Web Worker 沙箱，经类型化 RPC 与宿主通信，画布渲染经 OffscreenCanvas 转移完成；`.cspkg` 包加载时做清单校验（必填字段、id 格式、入口路径穿越防护等），支持 Ed25519 签名与信任注册表（纯 TypeScript 自实现，不依赖 WebCrypto）。沙箱约束"能做什么"，签名回答"是谁发布的"，两道防线互相独立。

## 第十一章 应用场景库

## 附录 文档索引

| 文档 | 内容 |
| --- | --- |
| 01-产品介绍 | 面向评审的总述：项目概览、技术创新、功能全景、场景落地、开源治理与长期发展 |
| 02-系统架构 | 分层架构、路由与页面组织、启动时序、状态管理、渲染管线、目录结构与依赖规则 |
| 03-插件系统 | 插件契约、内置插件与科研级套件总览、市场目录与两级加载、cspkg 沙箱与 Ed25519 签名、文件路由 |
| 04-四大工作模式 | 标准、流程、积木、代码四种模式的设计与三模式互转（共享 IR） |
| 05-科研工具集 | 七组科研工具与工业能力套件的统一能力目录、逐项职责、入口导航与工具间流转 |
| 06-GPU计算与原生核心 | Rust WASM 核心与占位桩构建口径、Rust 接管计算、运行时 WebGPU/CPU 回退、WebGPU 计算管线与可复用 WGSL 内核 |
| 07-科学计算子系统 | 统计内核、科研二进制 I/O、出版级绘图与组图、可复现性、不确定度、建模与推断 |
| 08-测试与质量保障 | 单元测试、端到端测试、性能基准与体积预算、CI 工作流与工程脚本 |
| 电磁谐振特征值求解器（独立专题） | 稀疏厄密特征值求解：Lanczos / LOBPCG / Jacobi-Davidson 内核、MINRES 位移反演、真实残差认证、3D 模式场、Pyodide Worker 运行时 |
| 流体双向耦合求解器（独立专题） | 1D 管网-3D 场双向耦合：多速率时间步协调、粗-细子循环、正反向边界耦合、毫秒级阀门控制、守恒性与精度-效率权衡 |
| 流体双向耦合求解器-容器化部署手册（独立专题） | Docker 一键编排与 CLI 复现：容器内复现验证断言与基准，生产静态模式与故障排查 |
| 应用场景库（独立专题） | 细粒度应用场景：每条对应真实插件或科研工具并附实截图，与 03 / 05 篇对照检索 |
| 12-插件全表 | 由脚本从插件清单自动生成的逐插件清单：ID、中英文名、说明、学科与自动加载标记 |
| 13-合辑使用指南与索引 | 本文：技术栈、命令、数据格式、示例资源、贡献流程与文档索引 |
| Ergalics Studio（本文） | 完整技术总结：由本目录各分篇与独立专题汇编而成，含目录导航、正文与本文档索引 |
| docs/guide（VitePress 站点） | 面向使用者的在线文档：导言、架构、各模式指南、测试、路线图、插件等 |

本文与上述文档随仓库代码一同演进：代码、配置或测试发生变化时，请一并核对与更新对应章节中的数字与描述。
