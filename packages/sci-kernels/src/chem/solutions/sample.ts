// ==========================================================================
// Ergalics Studio — 算例抽样（人工/基准复核用）
//
// 用哈希而不是 Math.random：同一份数据每次抽到同一批样本，复核记录才能对得上；
// 也不会因为重跑一次换了一批，把原来那批里的错误漏掉。
// ==========================================================================

import type { SolutionCase } from './types';

/** FNV-1a：稳定、无依赖，够用来做确定性抽样。 */
export function fnv1a(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * 确定性地抽一批算例出来做复核，默认 20%。
 *
 * @param ratio 抽样比例，必须在 (0,1) 之间
 * @param salt  换一批样本时改这个值，不要改算法
 */
export function sampleForAudit(cases: SolutionCase[], ratio = 0.2, salt = 20261126): SolutionCase[] {
  if (!(ratio > 0 && ratio < 1)) throw new Error(`抽样比例必须在 (0,1) 之间: ${ratio}`);
  const keep = Math.max(1, Math.round(cases.length * ratio));
  return cases
    .map((c) => ({ c, h: fnv1a(`${salt}:${c.id}`) }))
    .sort((a, b) => a.h - b.h)
    .slice(0, keep)
    .map((x) => x.c);
}
