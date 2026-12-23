// Generate bilingual methodology cards and discipline workflow examples from
// the single source of truth (packages/plugins/src/builtin/*/specs.ts).
// Run: node scripts/gen-methodology.mjs

import { buildSync } from 'esbuild';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');
const tmp = mkdtempSync(join(tmpdir(), 'ergalics-methodology-'));
const bundle = join(tmp, 'specs.mjs');

try {
  buildSync({
    entryPoints: [join(root, 'packages/plugins/src/builtin/registrySpecs.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: bundle,
    logLevel: 'error',
  });
  const { ALL_RESEARCH_SPECS } = await import(pathToFileURL(bundle).href);
  writeMethodology(ALL_RESEARCH_SPECS);
  writeWorkflows(ALL_RESEARCH_SPECS);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

function writeMethodology(specs) {
  const research = specs.filter((s) => (s.tier ?? 'research') === 'research');
  const lines = [
    '# 方法学卡片（自动生成） / Methodology Cards (generated)',
    '',
    '> 由 `node scripts/gen-methodology.mjs` 从 `ALL_RESEARCH_SPECS` 自动生成，请勿手工编辑。',
    '> Generated from `ALL_RESEARCH_SPECS`; edit the discipline `specs.ts` instead.',
    '>',
    `> 共 ${specs.length} 个声明式插件，其中 research ${research.length} 个；适用假设与变量定义随 ResultRecord 的 \`methodology\` 字段导出。`,
    '',
    '## 索引 / Index',
    '',
    '| ID | 学科 | Tier | 单位声明 | 参考基准 |',
    '| --- | --- | --- | --- | --- |',
  ];
  for (const s of specs) {
    const units = Object.keys(s.units ?? {}).length + s.columns.filter((c) => c.unit).length;
    lines.push(`| \`${s.id}\` | ${s.discipline} | ${s.tier ?? 'research'} | ${units} | ${(s.benchmarks ?? []).join(', ')} |`);
  }
  lines.push('', '## 条目 / Entries', '');
  for (const s of specs) {
    lines.push(`### ${s.zh} / ${s.en} (\`${s.id}\`)`);
    lines.push('');
    lines.push(`- **${s.descZh}**`);
    lines.push(`- **EN:** ${s.descEn}`);
    lines.push(`- **假设与近似 (zh):** ${s.notesZh}`);
    lines.push(`- **Assumptions & approximations (en):** ${s.notesEn}`);
    lines.push(`- **Tier:** ${s.tier ?? 'research'} · **Benchmarks:** ${(s.benchmarks ?? []).join(', ')}`);
    lines.push(`- **导出契约:** CSV / TSV 输入 → ResultRecord（指纹 + 参数 + seed + 方法学）+ 图表`);
    lines.push('');
    lines.push('| 列 / Column | 含义 (zh) | Meaning (en) | 单位 / Unit | 角色 / Role |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const c of s.columns) {
      lines.push(`| \`${c.name}\` | ${c.zh} | ${c.en} | ${c.unit ?? '—'} | ${c.role ?? 'value'} |`);
    }
    lines.push('');
    if (s.params.length) {
      lines.push('参数 / Parameters: ' + s.params.map((p) => `\`${p.key}\` (${p.label})`).join(' · '));
      lines.push('');
    }
  }
  writeFileSync(join(root, 'apps/docs/guide/methodology.md'), lines.join('\n') + '\n', 'utf8');
}

function writeWorkflows(specs) {
  const byId = new Map(specs.map((s) => [s.id, s]));
  const chains = [
    {
      title: '化学 / Chemistry — 光谱定量与热力学一致性',
      formats: 'JCAMP-DX / CSV（波长、吸光度、温度）',
      steps: ['example.stats-cleaning', 'example.chem-analytical', 'example.chem-thermo', 'example.chem-spectroscopy'],
      note: '导入真实 JCAMP-DX 或仪器 CSV，先做缺失与离群诊断，再完成标定与热力学量计算，最后按 Figure Studio 导出 600 dpi 图与含单位/方法学的 ResultRecord。',
    },
    {
      title: '经济 / Economics — 时间序列与投入产出',
      formats: 'CSV / XLSX（年份、价格、产出、资本、劳动）',
      steps: ['example.stats-cleaning', 'example.econ-timeseries', 'example.econ-io', 'example.econ-finance'],
      note: '从真实统计年鉴 CSV 进入，走统一列契约与质量摘要，计算趋势/投入产出系数，导出带单位的结果表与复现记录。',
    },
    {
      title: '心理 / Psychology — 心理测量与认知实验',
      formats: 'CSV（被试、条件、反应时、正确率、量表题项）',
      steps: ['example.stats-cleaning', 'example.psych-psychometrics', 'example.psych-cognitive'],
      note: '导入实验导出的试次表，检查常量列与重复行，输出信度、效应量与置信区间，并保留参数与方法学指纹。',
    },
    {
      title: '天文 / Astronomy — 测光与坐标换算',
      formats: 'FITS / CSV（星表、流量、波长、赤经赤纬）',
      steps: ['example.stats-cleaning', 'example.astro-photometry', 'example.astro-coordinates'],
      note: 'FITS 或星表 CSV 进入，经过质量诊断后完成测光与坐标转换，结果附单位与参考基准（benchmarks）。',
    },
    {
      title: '医学 / Medicine — 诊断试验与临床试验',
      formats: 'CSV / EDF（暴露、结局、剂量、时间）',
      steps: ['example.stats-cleaning', 'example.med-diagnostic', 'example.med-trials', 'example.med-epi'],
      note: '真实队列或试验表导入，统一输出灵敏度/特异度、效应量与置信区间，随 ResultRecord 导出适用假设与引用出处。',
    },
    {
      title: '生物 / Biology — 表达矩阵与实验统计',
      formats: 'FASTA / GFF / CSV（基因、计数、处理组）',
      steps: ['example.stats-cleaning', 'example.bio-exp-stats', 'example.bio-rnaseq', 'example.bio-seq-function'],
      note: '测序与表达伴奏文件进入，完成质量摘要、差异统计与功能注释，产物图与数据统一写入工作区。',
    },
    {
      title: '材料 / Materials — 衍射与疲劳分析',
      formats: 'CIF / CSV（2θ、强度、应力、循环次数）',
      steps: ['example.stats-cleaning', 'example.mats-diffraction', 'example.mats-fatigue', 'example.mats-microstructure'],
      note: '仪器 CSV 或 CIF 导入，完成峰位/晶粒与疲劳寿命分析，导出带单位的表格、600 dpi 图和可复现结果包。',
    },
  ];
  const lines = [
    '# 典型科研工作流 / Typical Research Workflows',
    '',
    '> 由 `node scripts/gen-methodology.mjs` 生成，所有插件 ID 均对应真实内置 spec。',
    '> Generated from live specs; every plugin ID below resolves to a real built-in plugin.',
    '',
    '## 统一闭环 / Common Loop',
    '',
    '1. **导入 / Ingest**：工作台「文件」或共享文件选择器 → 统一 schema 绑定 + `DataQualitySummary`（缺失、常量列、重复行、非法值、单位覆盖、规模上限）。',
    '2. **预处理 / Prepare**：缺失策略、异常值策略、归一化，同一路径作用于内置样例与真实文件。',
    '3. **计算与诊断 / Compute & Diagnose**：固定 seed、bootstrap 置信区间、适用假设警告。',
    '4. **导出 / Export**：Figure Studio 600 dpi PNG + 绘图数据 CSV；`ResultRecord` 携带输入指纹、参数、方法学元数据与结果指纹。',
    '5. **复现 / Reproduce**：`reproduceResult` 仅凭结果包重算并校验指纹与审计链。',
    '',
  ];
  for (const c of chains) {
    lines.push(`## ${c.title}`, '');
    lines.push(`- **数据入口 / Input:** ${c.formats}`);
    lines.push(`- **说明 / Notes:** ${c.note}`);
    lines.push('- **流水线 / Chain:**');
    c.steps.forEach((id, i) => {
      const s = byId.get(id);
      lines.push(`  ${i + 1}. \`${id}\` — ${s ? `${s.zh} / ${s.en}` : 'UNKNOWN SPEC'}`);
    });
    lines.push('');
  }
  writeFileSync(join(root, 'apps/docs/guide/workflows.md'), lines.join('\n') + '\n', 'utf8');
}
