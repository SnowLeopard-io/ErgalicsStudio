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
} satisfies LocaleDictionary;