<div align="center">

<img src="apps/studio/public/ico.ico" alt="Ergalics Studio logo" width="88" />

<h1>Ergalics Studio</h1>

<p><b>浏览器内的科研计算工作台</b><br/>
零安装 · 离线可用 · 全部计算在浏览器中完成</p>

[![CI](https://github.com/SnowLeopard-io/ErgalicsStudio/actions/workflows/ci.yml/badge.svg)](https://github.com/SnowLeopard-io/ErgalicsStudio/actions/workflows/ci.yml)
[![文档](https://img.shields.io/badge/docs-live-0891b2?style=flat-square)](https://snowleopard-io.github.io/ErgalicsStudio/app/docs/)
[![License](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)
[![Gitee](https://img.shields.io/badge/mirror-Gitee-c71d23?style=flat-square)](https://gitee.com/cnt-code/ergalics-studio)

<a href="https://snowleopard-io.github.io/ErgalicsStudio/app/"><b>▶ 直接在浏览器打开</b></a> ·
<a href="https://snowleopard-io.github.io/ErgalicsStudio/app/docs/">文档</a> ·
<a href="https://snowleopard-io.github.io/ErgalicsStudio/">官方网站</a>

</div>

![标准模式 —— 拖入数据，直接看到结果](apps/docs/assets/screenshots/platform/mode-standard-welcome.png)

---

## 概述

Ergalics Studio 是一个完全运行在浏览器里的科研工作台。打开一个网址，你就得到
完整的工作环境：文件树、标签页画布、参数面板、终端、Git 面板，以及四种可以互相
切换的分析方式——拖拽、流程图、积木，或者 Python / R / JavaScript 代码。

没有服务端计算，也不上传数据。数值计算走 WebGPU 或 CPU；Python 通过 Pyodide
Worker 运行真正的 CPython，R 通过内置 webR 运行时执行。项目、文件和结果保存在
IndexedDB 中，因此同一份安装可以离线使用，也可以部署在隔离网络中。

设计上强调可复现：每条结果都带结果 id、输入字节的 SHA-256、完整参数快照和导出
对账信息，而不只是画布上的一个数字。

---

## 获奖与认可 🏆

| 奖项 | 赛事 | 授予对象 |
| --- | --- | --- |
| **创新软件奖** | 第四届开放原子开源大赛 · 2026 开源产业解决方案创新赛<br/>开放原子开源基金会 · 北京市经济和信息化局 | Ergalics Studio 平台本身 |
| **最佳探索奖** | 2026 上海开源软件应用创新大赛（OSCHINA）<br/>中国商飞流体 CFD 赛题 | 基于 Ergalics 构建的 Fluid 1D/3D 双向耦合求解器 |

开放原子大赛按技术创新、实际部署、开源治理与长期维护四个维度评审（权重
30 / 30 / 20 / 20）。官方获奖名单：
[OpenAtom 2026](https://www.oschina.net/oa2026/winners) ·
[上海 2026](https://www.oschina.net/os2026/winners)。

---

## 数字一览

| | |
| --- | --- |
| **165 个内置插件** | 155 个科学/分析插件随启动自动加载，10 个趣味工具按需加载，分 **19 个学科分组** |
| **4 种工作模式** | 标准 · 流程 · 积木 · 代码，共享同一套中间表示 |
| **63 个流程节点** | DAG 编辑器，支持增量执行与内容寻址缓存 |
| **14 个 WGSL 内核** | 粒子、N 体、LBM、FFT、k-means、稀疏 SpMV、矩阵乘…… |
| **4,500+ 个测试** | Vitest 单元/集成套件 + 14 个 Playwright E2E 脚本 |
| **Web · Windows · Linux · Android** | 同一套渲染层，四种分发形态 |

插件总数与学科列表由 `packages/plugins/src` 生成，见
[插件全表](apps/docs/technical/12-plugin-catalog.md)。如果 README 或欢迎页写了
过期数字，测试会直接失败。

---

## 功能详解

### 四种工作模式

| 模式 | 是什么 | 技术实现 |
| --- | --- | --- |
| **标准** | 拖入文件、选择插件、调参数、导出出版级图表 | 插件画布、逐插件 CSV 导出、分析叠加层、中央 PNG 导出 |
| **流程** | 数据源 → 变换 → 统计 → 图表的可视 DAG | 63 节点目录、拓扑执行、逐节点哈希缓存、局部重算 |
| **积木** | Scratch 风格的 Blockly 编辑器，计算与流程/代码一致 | Blockly 13、共享 IR、与流程和代码双向转换 |
| **代码** | Monaco 编辑器，支持 Python / R / JavaScript 与翻译预览 | Pyodide Worker 中的真 CPython、完整 webR 运行时、JS 走 IR |

切换模式时，当前图会经过共享 IR 转换——从积木开始的分析可以接着用代码完成，
再导出成流程图。详见 [流程模式](apps/docs/guide/flow-mode.md) ·
[积木模式](apps/docs/guide/block-mode.md)。

![流程模式 —— 归一化、直方图、散点](apps/docs/assets/screenshots/platform/mode-flow.png)

### 科研模块

| 模块 | 作用 |
| --- | --- |
| **不确定性** | 导出量的误差传播与置信区间 |
| **单位系统** | 跨单位制的量纲检查 |
| **实验记录** | 湿实验与仿真运行，含台面上下文、仪器与备注 |
| **血缘** | 每个派生产物都能追溯回输入与参数 |
| **Figure Studio** | 出版级图表排版，面板级可追溯 |
| **Notebook** | 基于单元格的叙述式报告，可对当前项目重新执行 |
| **参数扫描** | 参数网格、响应面与批量重跑 |
| **SQL** | 不离开工作区即可查询项目数据集 |
| **报告** | 一键 PDF/HTML，内嵌方法与引用 |
| **可复现锁** | 固定数据哈希、参数与环境，保证精确重跑 |
| **推断 / 因果** | 贝叶斯推断、d-分离、后门调整、IPW、双重差分 |

此外还有 7 组共 35 个独立科研工具、信号处理实验室、性能画像、模型管理，以及
内容寻址构建引擎。总览见 [科研工具集](apps/docs/technical/05-research-toolset.md)。

### 插件生态

165 个内置插件覆盖 19 个学科——图表、数学与统计、物理、化学、生物、医学、地理、
环境、天文、材料、工程仿真、经济、心理、社会科学、音乐与艺术科学、计算机科学、
数据与 AI、特效渲染，以及趣味工具。

- 第三方插件以 `.cspkg` 包分发，带清单文件与可选的 Ed25519 签名门禁。
- 插件运行在独立的 Worker 沙箱中，通过代理宿主 API 访问能力。
- 市场目录支持插件发现与一键安装。

契约与生命周期见 [插件系统](apps/docs/technical/03-plugin-system.md) ·
[插件指南](apps/docs/guide/plugins.md)。

![N 体引力 —— 4096 个粒子，完全由 WebGPU 计算](apps/docs/assets/screenshots/plugins/nbody-3d.png)

### 数据、溯源与构建

每条结果都是一个**可信计算单元**：结果 id、`input.dataHash`（输入字节的
SHA-256）、规范化参数与随机种子、真实执行后端（`webgpu` 或 `cpu`）、指标、
产物与基准结论。导出文件附带同名 JSON sidecar，包含同一份记录及导出文件自身的
SHA-256，独立的 `reproduce.py` 会重新核对关键数字。

构建引擎支持 10,000 节点 DAG、跨会话 IndexedDB 缓存、局部重算、逐步溯源与可验证
的构建证明。启用仓库后项目由 Git 托管（分支、提交、克隆、远端同步、自动提交、
差异查看）；未启用时则直接保存在工作区。

### 部署形态与工程化

同一套 React 渲染层可打包为 Web 应用、Windows 安装包、Linux 包与 Android APK。
GitHub Actions 覆盖 CI、基准、部署、发布、安全扫描与各平台打包。CSP 以响应头形式
下发（report-only，插件沙箱按设计使用 `new Function`），沙箱边界有明确文档而不是
默认假设；L4 验收公开诚实的基线：**8 PASS / 22 FAIL**，每条失败原因都写在
[`bench/l4-report.md`](bench/l4-report.md) 中。

---

## 快速开始

前置要求：**Node.js ≥ 22** 与 **pnpm 12**（版本由 `packageManager` 固定，可用 `npm install -g pnpm@12.18.0` 安装；Node 20/22 也可用 `corepack enable pnpm`）。仓库是 pnpm + Turborepo workspace——应用在 `apps/`，共享包在 `packages/`——请在仓库根目录安装依赖并执行脚本。**Rust 工具链**（`wasm32-unknown-unknown` target + `wasm-bindgen-cli`）为可选——`pnpm run build:web` 会注入生成的 WASM stub，运行时全部计算走浏览器原生 WebGPU/CPU 路径。

```bash
pnpm install        # 在仓库根目录安装所有 workspace 依赖
pnpm dev            # 开发运行（欢迎页先做硬件自检：WebGPU/WASM/IndexedDB）

pnpm run build      # wasm → 类型检查 → vite build → 文档
pnpm run build:web  # 仅前端（生成 WASM stub，无需 Rust）
pnpm run build:wasm # 编译 Rust 核心（需要 Rust 工具链）

pnpm run docs:dev   # 文档站点（apps/docs）
pnpm run build:docs # 文档站点 → apps/docs/.vitepress/dist
```

生产构建产物输出到 `apps/studio/dist/`，内嵌文档副本位于 `apps/studio/dist/docs/`。
`deploy/` 下的桌面端与移动端包装保留各自的 `package.json` 和 npm lockfile。

---

## 仓库结构

| 路径 | 内容 |
| --- | --- |
| `apps/studio/` | 工作台本体——React 界面、核心引擎、插件宿主、测试 |
| `apps/docs/` | VitePress 文档站（英文 + 简体中文） |
| `apps/website/` | 官网：画廊、主题市场与插件市场 |
| `packages/sci-kernels/` | 插件共用的纯统计/科学内核 |
| `packages/plugin-sdk/` | 插件契约、宿主 API 类型、结果记录 |
| `packages/plugins/` | 165 个内置插件与插件目录 |
| `packages/plugin-signing/` | Ed25519 签名与校验 |
| `native/ergalics-core/` | Rust → WASM 核心（源码交付） |
| `deploy/` | Windows / Linux / Android 打包 |
| `tests/` | Vitest 套件、验收检查与 L4 证据 |
| `bench/` | 性能基线与 L4 报告 |

---

## 文档与社区

- **文档站** —— [在线文档](https://snowleopard-io.github.io/ErgalicsStudio/app/docs/)，
  源码在 [`apps/docs/`](apps/docs/)
  （[快速开始](apps/docs/guide/getting-started.md)、
  [架构](apps/docs/guide/architecture.md)、
  [插件 SDK](apps/docs/sdk/v1-contract.md)、
  [测试](apps/docs/guide/testing.md)）
- **官网** —— [画廊与市场](https://snowleopard-io.github.io/ErgalicsStudio/)
- **Gitee 镜像** —— [gitee.com/cnt-code/ergalics-studio](https://gitee.com/cnt-code/ergalics-studio)
- **路线图** —— [已完成与下一步](apps/docs/guide/roadmap.md)

---

## 参与贡献

1. Fork 并新建分支，保持改动小而可测。
2. `pnpm run verify`（类型检查 + 单元测试）必须保持全绿；新增插件或界面改动请补
   E2E 检查。
3. 提交 PR 前先运行 `pnpm run test:e2e`。
4. 改动 `native/ergalics-core` 后重新运行 `pnpm run build:wasm`；新增插件后运行
   `node apps/docs/scripts/gen-plugin-catalog.mjs`。

缺陷与需求：[GitHub Issues](https://github.com/SnowLeopard-io/ErgalicsStudio/issues)。
安全问题：见 [`SECURITY.md`](SECURITY.md)。

---

## 许可证与引用

[MIT](LICENSE) © 2026 [SnowLeopard-io](https://github.com/SnowLeopard-io)。
如在学术工作中使用 Ergalics Studio，请按 [`CITATION.cff`](CITATION.cff) 引用。
