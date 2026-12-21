#!/usr/bin/env node
// ==========================================================================
// Ergalics Studio — compendium assembler
//
// Builds apps/docs/technical/ergalics-studio.md (--en) or
// apps/docs/zh-CN/technical/"Ergalics Studio.md" (default) out of the
// numbered chapter documents, plus the usage guide and document index that
// live in their own localised Markdown files (13-*). The compendium is
// therefore a *derived* artefact: it can never drift from the chapters it
// summarises, which is how the previous hand-maintained version ended up
// quoting 40 plugins and 417 tests long after both numbers had changed.
//
// Usage: node scripts/build-tech-summary.mjs [--en]
// ==========================================================================

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCS_DIR = path.join(ROOT, 'apps', 'docs', 'technical');

// --en assembles the English edition from apps/docs/technical; the default
// builds the maintained Chinese edition from apps/docs/zh-CN/technical.
const EN = process.argv.includes('--en');

// English chapters use English slugs; Chinese chapters keep Chinese names.
const EN_CHAPTER_FILES = {
  '01-产品介绍': '01-product-introduction',
  '02-系统架构': '02-system-architecture',
  '03-插件系统': '03-plugin-system',
  '04-四大工作模式': '04-four-working-modes',
  '05-科研工具集': '05-research-toolset',
  '06-GPU计算与原生核心': '06-gpu-computing-and-native-core',
  '07-科学计算子系统': '07-scientific-computing-subsystems',
  '08-测试与质量保障': '08-testing-and-quality-assurance',
  '09-电磁谐振特征值求解器': '09-electromagnetic-resonance-eigensolver',
  '10-流体双向耦合求解器': '10-fluid-bidirectional-coupling-solver',
  '11-应用场景库': '11-application-scenario-library',
};

function localisedOrFallback(localized, name) {
  return existsSync(localized)
    ? localized
    : path.join(DOCS_DIR, `${EN_CHAPTER_FILES[name] ?? name}.md`);
}

const read = (name) => {
  const localized = path.join(ROOT, 'apps', 'docs', 'zh-CN', 'technical', `${name}.md`);
  const source = EN
    ? path.join(DOCS_DIR, `${EN_CHAPTER_FILES[name] ?? name}.md`)
    : localisedOrFallback(localized, name);
  const md = readFileSync(source, 'utf8');
  // Both editions now write next to their own sources. Only a missing Chinese
  // chapter falling back to an English source needs its asset paths deepened.
  if (!EN && source.startsWith(DOCS_DIR + path.sep)) {
    return md.replaceAll('](../assets/', '](../../assets/');
  }
  return md;
};

/** Split a chapter document into its `## ` sections, dropping the H1 preamble. */
function sections(md) {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let current = null;
  for (const line of lines) {
    const h2 = /^##\s+(.*)$/.exec(line);
    if (h2) {
      if (current) out.push(current);
      current = { title: h2[1].trim(), body: [] };
      continue;
    }
    if (!current) continue; // H1 / intro prose is dropped
    current.body.push(line);
  }
  if (current) out.push(current);
  // drop trailing blank lines
  for (const s of out) {
    while (s.body.length && !s.body[s.body.length - 1].trim()) s.body.pop();
  }
  return out;
}

/** "一、总体分层" → "总体分层"; "I. Overview" → "Overview" */
function stripCjkNumeral(title) {
  return title
    .replace(/^[一二三四五六七八九十]+\s*[、.]\s*/, '')
    .replace(/^[IVX]+\.\s+/, '');
}

const CN = '一二三四五六七八九十';

/** 1 → 一 … 10 → 十, 11 → 十一 (the compendium has eleven chapters). */
function cnNum(n) {
  if (n <= 10) return CN[n - 1];
  if (n < 20) return '十' + CN[n - 11];
  return String(n);
}

/**
 * Re-level one source section into `### <ch>.<k> <title>`, rewriting its own
 * `### a.b` sub-headings to `#### <ch>.<k>.<b>` so the compendium numbering
 * stays internally consistent.
 */
function emitSection(ch, k, section) {
  const out = [`### ${ch}.${k} ${stripCjkNumeral(section.title)}`, ''];
  for (const line of section.body) {
    const h3 = /^###\s+(\d+(?:\.\d+)*)\s+(.*)$/.exec(line);
    if (h3) {
      const tail = h3[1].split('.').slice(-1)[0];
      out.push(`#### ${ch}.${k}.${tail} ${h3[2]}`);
      continue;
    }
    const h3plain = /^###\s+(.*)$/.exec(line);
    if (h3plain) {
      out.push(`#### ${h3plain[1]}`);
      continue;
    }
    const h4 = /^####\s+(.*)$/.exec(line);
    if (h4) {
      out.push(`##### ${h4[1]}`);
      continue;
    }
    out.push(line);
  }
  out.push('');
  return out;
}

function emitChapter(ch, title, sourceName, pick) {
  const src = sections(read(sourceName));
  const picked = pick ? src.filter((s, i) => pick(s, i + 1)) : src;
  const lines = [EN ? `## Chapter ${ch} ${title}` : `## 第${cnNum(ch)}章 ${title}`, ''];
  picked.forEach((s, i) => lines.push(...emitSection(ch, i + 1, s)));
  return lines;
}

// ---- usage guide + document index (localised Markdown sources) ------------

const EXTRA_SOURCE = EN ? '13-compendium-usage-and-index' : '13-合辑使用指南与索引';
const extra = read(EXTRA_SOURCE)
  .replace(/^#\s+.*\r?\n+/, '')
  .trimEnd();
const appendixMarker = EN ? '\n## Appendix: Document Index\n' : '\n## 附录 文档索引\n';
const markerAt = extra.indexOf(appendixMarker);
if (markerAt < 0) throw new Error(`${EXTRA_SOURCE}: missing appendix heading`);
const USAGE = extra.slice(0, markerAt).trimEnd();
const APPENDIX = extra.slice(markerAt + 1).trimEnd();

// ---- assemble -------------------------------------------------------------

const intro = EN
  ? `# Ergalics Studio

Ergalics Studio is a scientific computing workstation that runs entirely in the browser: nothing to install, ready on open, with data kept on the local machine. Four working modes share one dataset, so viewing, pipeline building and coding happen without switching tools, and the result is a reproducible research artifact.

> This document is assembled from the chapter files by \`scripts/build-tech-summary.mjs\`; do not edit it by hand. Edit the chapter and rerun the script.
>
> It is the complete technical summary of Ergalics Studio, covering system architecture, the plugin system, the four working modes, the research toolset, GPU computing and quality assurance, plus a usage guide and document index. Current figures live in the chapter documents; edit there and regenerate rather than maintaining a second baseline here.
`
  : `# Ergalics Studio

Ergalics Studio 是一款完全运行在浏览器中的科学计算工作站：无需安装，打开即用，数据保存在本机。四种工作模式共享同一份数据，从看图、搭流程到写代码连贯不换工具，并可交付可复现的研究成果。

> 本文由 \`scripts/build-tech-summary.mjs\` 从各分篇自动汇编，请勿手改；修订请改分篇后重新运行脚本。
>
> 本文是 Ergalics Studio 的完整技术总结，覆盖系统架构、插件体系、四种工作模式、科研工具集、GPU 计算引擎与测试质量保障，另附使用指南与文档索引。当前数字以各分篇为准；请修改分篇后重新汇编，不要在这里维护第二套基线。
`;

const lines = [intro];

// §一 项目概览 + §三 功能全景（§二 技术创新并入「技术创新」章，§四场景落地由《应用场景库》承担）
const pick01 = (s, i) => i === 1 || i === 3;
const pick01Innovation = (s, i) => i === 2; // §二 技术创新

const t = (zh, en) => (EN ? en : zh);
lines.push(...emitChapter(1, t('项目概览', 'Project Overview'), '01-产品介绍', pick01));
lines.push(...emitChapter(2, t('系统架构', 'System Architecture'), '02-系统架构'));
lines.push(...emitChapter(3, t('插件系统', 'Plugin System'), '03-插件系统'));
lines.push(...emitChapter(4, t('四大工作模式', 'Four Working Modes'), '04-四大工作模式'));
lines.push(...emitChapter(5, t('科研工具集', 'Research Toolset'), '05-科研工具集'));
lines.push(...emitChapter(6, t('GPU 计算与原生核心', 'GPU Computing and Native Core'), '06-GPU计算与原生核心'));
lines.push(...emitChapter(7, t('科学计算子系统', 'Scientific Computing Subsystems'), '07-科学计算子系统'));
lines.push(...emitChapter(8, t('测试与质量保障', 'Testing and Quality Assurance'), '08-测试与质量保障'));
lines.push(USAGE);
lines.push(...emitChapter(10, t('技术创新', 'Technical Innovation'), '01-产品介绍', pick01Innovation));
lines.push(...emitChapter(11, t('应用场景库', 'Application Scenario Library'), '11-应用场景库'));
lines.push(APPENDIX);

const out = lines
  .join('\n')
  .replace(/\n{3,}/g, '\n\n')
  .replace(/\s*$/, '\n');

// Default: assemble the Chinese compendium from apps/docs/zh-CN. --en: assemble
// the English compendium from apps/docs/technical. Each locale keeps its own
// page, beside the chapters it is assembled from.
const summaryPath = EN
  ? path.join(DOCS_DIR, 'ergalics-studio.md')
  : path.join(ROOT, 'apps', 'docs', 'zh-CN', 'technical', 'Ergalics Studio.md');
writeFileSync(summaryPath, out, 'utf8');
console.log(
  `assembled: ${path.relative(ROOT, summaryPath)} (${out.split('\n').length} lines, ${out.length} chars)`,
);
