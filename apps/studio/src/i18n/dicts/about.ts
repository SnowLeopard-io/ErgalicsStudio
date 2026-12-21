// Settings "About" section — development team & project status (zh-CN / en-US).
// Merged into the base catalogs by src/i18n/modules.ts; keys use the
// `about.` prefix.
import type { LocaleDictionary } from '../types';

export const aboutZh = {
  'about.repo_heading': '代码仓库',
  'about.status_heading': '项目状态',
  'about.status_text':
    'Ergalics Studio 正处于活跃开发阶段，已发布 2.0 版本并持续推进浏览器端科学计算生态。核心能力在浏览器内离线运行，遵循 MIT 开源许可。欢迎以 Issue、Pull Request 或贡献示例/插件的方式参与共建。',
  'about.team_heading': '开发团队',
  'about.team_lead_role': '项目发起人',
  'about.team_lead_intro':
    '主导 Ergalics Studio 的整体路线与架构设计，负责应用外壳、核心框架与开放生态（插件、模板、可复现）建设。',
  'about.team_dev_role': '核心开发者',
  'about.team_dev_intro':
    '负责科研工具矩阵与数据、可视化、推理等核心模块的开发与打磨，保障功能与代码质量。',
  'about.team_dev2_role': '开发者',
  'about.team_dev2_intro': '参与 Ergalics Studio 的功能开发。',
  'about.team_dev3_role': '开发者',
  'about.team_dev3_intro': '参与 Ergalics Studio 的功能开发。',
  'about.team_zspro_intro': '参与 Ergalics Studio 的界面交互与构建部署，持续打磨日常使用体验。',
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
  'about.repo_heading': 'Repositories',
  'about.status_heading': 'Project status',
  'about.status_text':
    'Ergalics Studio is under active development: version 2.0 is out and the browser-based scientific-computing ecosystem keeps moving forward. Its core capabilities run offline in the browser under the MIT license. Contributions are welcome via issues, pull requests, or example/plugin submissions.',
  'about.team_heading': 'Development team',
  'about.team_lead_role': 'Project founder',
  'about.team_lead_intro':
    'owns the overall roadmap and architecture of Ergalics Studio — the app shell, the core framework, and the open-ecosystem efforts (plugins, templates, reproducibility).',
  'about.team_dev_role': 'Core developer',
  'about.team_dev_intro':
    'builds and refines the research-tool matrix and the data, visualization and inference modules, keeping features and code quality high.',
  'about.team_dev2_role': 'Developer',
  'about.team_dev2_intro': 'Contributes to Ergalics Studio feature development.',
  'about.team_dev3_role': 'Developer',
  'about.team_dev3_intro': 'Contributes to Ergalics Studio feature development.',
  'about.team_zspro_intro':
    'Contributes to Ergalics Studio interface interactions, build pipeline and deployment, polishing everyday usability.',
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