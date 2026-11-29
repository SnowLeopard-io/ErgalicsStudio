// ==========================================================================
// Ergalics Studio — 化学方程式守恒校验
//
// 判两件事：元素守恒、电荷守恒。两者同时成立即意味着电子守恒，
// 所以 redox 配平错误（少写电子）一定会在电荷差上露出来。
//
// 读不懂的式子不会被当成"守恒"：parseFormula 抛错时这里把它记成 issue，
// 让调用方看到明确失败，而不是一个沉默的 ok。
// ==========================================================================

import { parseFormula, type ParsedFormula } from './formula';

export interface BalanceSpecies {
  formula: string;
  stoich: number;
}

export interface BalanceReport {
  /** 全部检查通过才为 true。 */
  ok: boolean;
  /** 每个元素的残差：生成物 − 反应物。守恒时全为 0。 */
  residuals: Record<string, number>;
  /** 电荷残差：生成物 − 反应物。 */
  chargeDelta: number;
  issues: string[];
}

const round = (v: number) => Math.round(v * 1e6) / 1e6;

function accumulate(
  into: Record<string, number>,
  species: BalanceSpecies,
  sign: 1 | -1,
  issues: string[],
): number {
  let parsed: ParsedFormula;
  try {
    parsed = parseFormula(species.formula);
  } catch (e) {
    issues.push(`无法解析「${species.formula}」：${(e as Error).message}`);
    return 0;
  }
  if (!Number.isFinite(species.stoich) || species.stoich <= 0) {
    issues.push(`「${species.formula}」的系数无效：${species.stoich}`);
    return 0;
  }
  for (const el of Object.keys(parsed.elements)) {
    into[el] = (into[el] ?? 0) + sign * species.stoich * (parsed.elements[el] ?? 0);
  }
  return sign * species.stoich * parsed.charge;
}

/**
 * 校验反应式。residuals 用「生成物 − 反应物」，守恒时全为 0。
 */
export function checkBalance(reactants: BalanceSpecies[], products: BalanceSpecies[]): BalanceReport {
  const issues: string[] = [];
  const residuals: Record<string, number> = {};
  let chargeDelta = 0;

  if (reactants.length === 0) issues.push('反应物为空');
  if (products.length === 0) issues.push('生成物为空');

  for (const r of reactants) chargeDelta += accumulate(residuals, r, -1, issues);
  for (const p of products) chargeDelta += accumulate(residuals, p, 1, issues);
  chargeDelta = round(chargeDelta);

  const bad: string[] = [];
  for (const el of Object.keys(residuals)) {
    const v = round(residuals[el] ?? 0);
    residuals[el] = v;
    if (v !== 0) bad.push(`${el} 差 ${v}`);
  }
  if (bad.length) issues.push('元素不守恒: ' + bad.join('、'));
  if (chargeDelta !== 0) issues.push(`电荷不守恒: 差 ${chargeDelta}`);

  return { ok: issues.length === 0, residuals, chargeDelta, issues };
}
