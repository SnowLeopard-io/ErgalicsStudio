// Generate the auditable per-spec validation matrix from the shared audit
// kernel (packages/plugins/src/builtin/shared/validationMatrix.ts).
// Run: node scripts/gen-validation-matrix.mjs

import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { withBuiltinSpecs } from './lib/load-specs.mjs';

const root = resolve(import.meta.dirname, '..');

await withBuiltinSpecs(
  [
    ['ALL_RESEARCH_SPECS', 'packages/plugins/src/builtin/registrySpecs.ts'],
    ['auditSpec', 'packages/plugins/src/builtin/shared/validationMatrix.ts'],
  ],
  ({ ALL_RESEARCH_SPECS, auditSpec }) => {
    const audits = ALL_RESEARCH_SPECS
      .filter((s) => (s.tier ?? 'research') === 'research')
      .map((s) => auditSpec(s));
    const lines = [
      '# 研究插件验证矩阵 / Research Validation Matrix',
      '',
      '> 由 `node scripts/gen-validation-matrix.mjs` 从 `ALL_RESEARCH_SPECS` 与 `auditSpec()` 自动生成，请勿手工编辑。',
      '> Generated from live specs and `auditSpec()`; edit the discipline `specs.ts` or `validationMatrix.ts` instead.',
      '>',
      `> 覆盖 ${audits.length} 个 research 插件。数值容限按基准类型分层：闭式/解析 1e-6、迭代数值求解 1e-4、固定种子随机/重抽样 1e-2。`,
      '> 边界矩阵记录空表 / 单行 / 常量列 / 缺失 / 极值的实际处理：`reject` = 明确前置校验错误，`nan` = 指标置为未定义并给出双语警告，`finite` = 返回有限结果（含显式警告见「警告边界」）。',
      '> 参数扰动对全部数值参数做 ±10% 探测，要求无内部崩溃、无 Infinity，且满足基准派生不变量（概率/R² ∈ [0,1]、|r| ≤ 1、计数非负整数、ciLow ≤ ciHigh）。',
      '',
      '| ID | 学科 | 容限 | 容限依据 | 数值参数 | 空 | 单行 | 常量 | 缺失 | 极值 | 警告边界 | 不变量/扰动 |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      ...audits.map((a) => {
        const b = a.boundaries;
        const verdict = a.violations.length ? 'FAIL: ' + a.violations.join('; ') : 'PASS';
        return `| \`${a.id}\` | ${a.discipline} | ${a.tolerance} | ${a.toleranceReason} | ${a.parametersTested} | ${b.empty} | ${b.single} | ${b.constant} | ${b.missing} | ${b.extreme} | ${a.warnedBoundaries.join(', ') || '—'} | ${verdict} |`;
      }),
      '',
      '## 参考基准 / Benchmark Tags',
      '',
      ...audits
        .filter((a) => a.benchmarks.length > 0)
        .map((a) => `- \`${a.id}\`: ${a.benchmarks.map((t) => `\`${t}\``).join(' · ')}`),
      '',
    ];
    writeFileSync(join(root, 'apps/docs/guide/validation-matrix.md'), lines.join('\n'), 'utf8');
  },
);
