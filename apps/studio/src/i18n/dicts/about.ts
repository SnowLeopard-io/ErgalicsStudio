// Settings "About" section — development team & project status (zh-CN / en-US).
// Merged into the base catalogs by src/i18n/modules.ts; keys use the
// `about.` prefix.
import type { LocaleDictionary } from '../types';

export const aboutZh = {
  'about.meta_heading': '项目信息',
  'about.repo_heading': '代码仓库',
  'about.status_heading': '项目状态',
  'about.status_text':
    'Ergalics Studio 正处于活跃开发阶段，已发布 2.0 版本并持续推进浏览器端科学计算生态。核心能力在浏览器内离线运行，遵循 MIT 开源许可。欢迎以 Issue、Pull Request 或贡献示例/插件的方式参与共建。',
  'about.team_heading': '开发团队',
  'about.team_lead_role': '项目发起人',
  'about.team_lead_intro':
    '发起并主导 Ergalics Studio 的整体路线与架构，负责浏览器端 GPU 计算内核、插件生态、可复现体系与发布工程。同时推进 SpecterCore（浏览器内 x86→WASM JIT 兼容层）、CogitoAgent（自主 AI 智能体）与 NodeVerdict（Node.js 诊断查看器）等项目，关注编译器后端、WebGPU 计算流水线与智能体架构。',
  'about.team_dev_role': '开发者',
  'about.team_dev_intro':
    '参与 Ergalics Studio 的功能开发，主导 64 位 x86-64 微内核 Kil0yOS（含物理/虚拟内存管理、文件系统、网络栈与图形桌面），并参与狮偶编程语言（编辑器、编译器与 JS 运行时）的建设。技术兴趣横跨 C/C++、Python、PHP 与 Lua。',
  'about.team_dev2_role': '开发者',
  'about.team_dev2_intro':
    '来自江西的前端偏全栈开发者，现就读于西南交通大学。参与 Ergalics Studio 的功能与体验打磨，也为 FlowTools 等开源项目贡献代码，并维护技术博客「穗积的宇宙船」。',
  'about.team_dev3_role': '开发者',
  'about.team_dev3_intro':
    '发起开源虚拟仿真实验室 open-edu-lab（聚焦 K12 理化教学、社区共治），构建 Immune Security Hub 终端防御体系（将生物免疫概念映射到安全工程），并开发 AI 股票分析助手等项目；同时参与 Ergalics Studio 的功能开发。',
  'about.team_zspro_intro':
    '热爱底层系统、逆向工程与人工智能，构建基于 Rust 的高性能 AI Agent 框架 Raven Agent，研究软件保护、动态分析与 VMP 绕过，并开发整合 OCR 与多模态大模型的 RAG 解题应用。在 Ergalics Studio 参与 CI 修复、文案对齐与运行时预检等工作。',
  'about.team_skyfire_intro':
    '独立开发者，专注 C/C++/Rust 底层技术与 AI 应用，涉猎操作系统、协程、mock 与解析器等方向，维护 Jarvis 多智能体协作框架、cocpp C++ 协程库、mockrs（Rust 自由函数 mock 库）以及 Modern C++ 学习笔记等项目。',
  'about.team_xiaochen_intro':
    '独立开发面向教师课堂管理的 Windows 桌面应用 ClassManager（C# / .NET 8 / WPF / SQLite），支持学生与小组管理、Excel/CSV 批量导入、操行分加减、排行榜与审计日志；并参与 Ergalics Studio 的共建。',
  'about.team_bo117_intro':
    '专注 AI 智能体与大模型应用，维护 MindVM（LLM 上下文虚拟内存、O(1) 写时复制分支）、Roll-JEPA-Improved（AMD ROCm 复现与模型融合）以及基于 Qwen2.5 微调的写作模型「竹」等项目，活跃于开源社区。',
  'about.update_available': '发现新版本 {version}，正在后台增量下载…',
  'about.update_downloaded': '新版本 {version} 已就绪，将在下次重启时自动安装。',
  'about.update_failed': '自动更新失败：{message}',
  'about.graph_open': '项目星图',
  'about.graph_hint': '彩蛋：以 3D 网络呈现全项目的导出函数与引用关系',
  'about.graph_title': '项目星图',
  'about.graph_search': '搜索函数或文件…',
  'about.graph_loading': '正在构建星图…',
  'about.graph_nodes': '{count} 个函数',
  'about.graph_edges': '{count} 条引用',
  'about.graph_generated': '数据生成于 {date}',
  'about.graph_paths': '双向全通路 · {count} 个节点 · {edges} 条路径',
  'about.graph_upstream': '引用它的函数',
  'about.graph_downstream': '它引用的函数',
  'about.graph_no_match': '没有匹配的函数',
  'about.graph_collapse': '收起全部',
  'about.graph_expand_hint': '双击节点展开或收起它的关联函数',
  'about.graph_hint_controls': '拖拽旋转 · 滚轮缩放 · 单击追踪通路 · WASD / 方向键移动',
} satisfies LocaleDictionary;

export const aboutEn = {
  'about.meta_heading': 'Project information',
  'about.repo_heading': 'Repositories',
  'about.status_heading': 'Project status',
  'about.status_text':
    'Ergalics Studio is under active development: version 2.0 is out and the browser-based scientific-computing ecosystem keeps moving forward. Its core capabilities run offline in the browser under the MIT license. Contributions are welcome via issues, pull requests, or example/plugin submissions.',
  'about.team_heading': 'Development team',
  'about.team_lead_role': 'Project founder',
  'about.team_lead_intro':
    'Founded and leads Ergalics Studio — its roadmap and architecture, the browser-side GPU compute core, the plugin ecosystem, reproducibility and release engineering. Also builds SpecterCore (an in-browser x86→WASM JIT compatibility layer), CogitoAgent (an autonomous AI agent) and NodeVerdict (a Node.js diagnostic viewer), with interests in compiler backends, WebGPU compute pipelines and agent architectures.',
  'about.team_dev_role': 'Developer',
  'about.team_dev_intro':
    'Contributes to Ergalics Studio feature development and leads the 64-bit x86-64 microkernel Kil0yOS (physical/virtual memory management, filesystem, network stack and a graphical desktop). Also works on the Roar programming language — its editor, compiler and JS runtime — with a broad interest in C/C++, Python, PHP and Lua.',
  'about.team_dev2_role': 'Developer',
  'about.team_dev2_intro':
    'A frontend-leaning full-stack developer from Jiangxi, currently studying at Southwest Jiaotong University. Helps refine Ergalics Studio features and experience, contributes to open-source projects such as FlowTools, and maintains the "Suiji Universe Ship" tech blog.',
  'about.team_dev3_role': 'Developer',
  'about.team_dev3_intro':
    'Started the open-edu-lab virtual simulation lab (focused on K12 physics/chemistry teaching and community governance), built the Immune Security Hub endpoint-defence system (mapping biological-immune concepts onto security engineering), and developed an AI stock-analysis assistant. Also contributes to Ergalics Studio feature development.',
  'about.team_zspro_intro':
    'Passionate about low-level systems, reverse engineering and AI. Builds Raven Agent, a high-performance Rust AI-agent framework, researches software protection, dynamic analysis and VMP bypass, and develops a RAG problem-solving app that integrates OCR and multimodal models. Has contributed CI fixes, copy alignment and runtime prechecks to Ergalics Studio.',
  'about.team_skyfire_intro':
    'An independent developer focused on C/C++/Rust low-level technologies and AI applications, working across operating systems, coroutines, mocking and parsers. Maintains the Jarvis multi-agent collaboration framework, the cocpp C++ coroutine library, mockrs (a Rust free-function mocking library) and a Modern C++ study notes collection.',
  'about.team_xiaochen_intro':
    'Independently built ClassManager, a Windows desktop app for teachers (C# / .NET 8 / WPF / SQLite) covering student and group management, Excel/CSV bulk import, conduct-score adjustments, leaderboards and audit logs. Also contributes to Ergalics Studio.',
  'about.team_bo117_intro':
    'Focuses on AI agents and LLM applications. Maintains MindVM (virtual memory for LLM context with O(1) copy-on-write branches), Roll-JEPA-Improved (AMD ROCm reproduction and model soups) and the Qwen2.5-tuned writing model "Zhu". Active in the open-source community.',
  'about.update_available': 'Version {version} found — downloading incremental update in the background…',
  'about.update_downloaded': 'Version {version} is ready and will be installed on next restart.',
  'about.update_failed': 'Auto-update failed: {message}',
  'about.graph_open': 'Code constellation',
  'about.graph_hint': 'Easter egg: every exported function and its references, rendered as a 3D network',
  'about.graph_title': 'Code constellation',
  'about.graph_search': 'Search functions or files…',
  'about.graph_loading': 'Building constellation…',
  'about.graph_nodes': '{count} exports',
  'about.graph_edges': '{count} links',
  'about.graph_generated': 'Graph generated {date}',
  'about.graph_paths': 'All paths · {count} nodes · {edges} links',
  'about.graph_upstream': 'Used by',
  'about.graph_downstream': 'Uses',
  'about.graph_no_match': 'No matching functions',
  'about.graph_collapse': 'Collapse all',
  'about.graph_expand_hint': 'Double-click a node to expand or collapse its neighbours',
  'about.graph_hint_controls': 'Drag to orbit · wheel to zoom · click to trace · WASD / arrows to move',
} satisfies LocaleDictionary;