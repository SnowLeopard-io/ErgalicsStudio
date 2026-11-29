// ==========================================================================
// Ergalics Studio — 溶解性规则（定性判断）
//
// Ksp 只覆盖有人测过的组合，其余组合仍要给出答案，靠的是通行的溶解性规律：
//   • 硝酸盐、醋酸盐、高氯酸盐、氯酸盐 —— 全溶
//   • 卤化物 —— 可溶，除 Ag⁺、Pb²⁺、Hg₂²⁺、Cu⁺
//   • 硫酸盐 —— 可溶，除 Ba²⁺、Pb²⁺、Sr²⁺；Ca²⁺、Ag⁺ 微溶
//   • 碳酸盐/磷酸盐/亚硫酸盐/硅酸盐/铬酸盐/草酸盐 —— 不溶，除碱金属与 NH₄⁺
//   • 氢氧化物 —— Mg²⁺ 及多数金属不溶；Ca²⁺ 微溶；Sr²⁺、Ba²⁺ 可溶
//   • 硫化物 —— 不溶，除碱金属、NH₄⁺、碱土金属
//
// 边界说明：只回答"会不会沉淀"，不回答"溶多少"；定量结论必须走 Ksp。
// 判不了的阴离子返回 unknown，而不是默认放行——把"不知道"说成"可溶"是最坏的失败。
// ==========================================================================

import type { AnionFamily, CationFamily, Ion } from './types';

export type SolubilityVerdict = 'soluble' | 'insoluble' | 'slightly-soluble' | 'unknown';

const UNIVERSALLY_SOLUBLE: AnionFamily[] = ['nitrate', 'acetate', 'perchlorate', 'chlorate'];
const HALIDE_EXCEPTIONS = ['Ag', 'Pb', 'Hg2', 'Cu'];
const SULFATE_EXCEPTIONS: Record<string, SolubilityVerdict> = {
  Ba: 'insoluble', Pb: 'insoluble', Sr: 'insoluble', Ag: 'slightly-soluble', Ca: 'slightly-soluble',
};
const THIOCYANATE_EXCEPTIONS = ['Ag', 'Cu', 'Pb', 'Hg', 'Hg2'];
const HALATE_EXCEPTIONS = ['Ag', 'Pb', 'Ba', 'Hg', 'Hg2'];

/** 定性判断：给定一对离子，沉淀还是不沉淀。 */
export function solubilityRule(cation: Ion, anion: Ion): SolubilityVerdict {
  const cf = (cation.family ?? 'other') as CationFamily;
  const af = (anion.family ?? 'other') as AnionFamily;

  if (UNIVERSALLY_SOLUBLE.includes(af)) return 'soluble';
  if (cf === 'alkali' || cf === 'ammonium') return 'soluble';
  // 质子与阴离子成酸，不是盐沉淀；酸碱分支不在本规则范围内。
  if (cf === 'proton') return 'soluble';

  switch (af) {
    case 'halide':
      return HALIDE_EXCEPTIONS.includes(cation.core) ? 'insoluble' : 'soluble';

    case 'sulfate':
      return SULFATE_EXCEPTIONS[cation.core] ?? 'soluble';

    case 'carbonate':
    case 'phosphate':
    case 'sulfite':
    case 'silicate':
    case 'chromate':
    case 'oxalate':
      return 'insoluble';

    case 'hydroxide':
      if (cf === 'alkaline-earth') {
        if (cation.core === 'Mg') return 'insoluble';
        if (cation.core === 'Ca') return 'slightly-soluble';
        return 'soluble';
      }
      return 'insoluble';

    case 'sulfide':
      return cf === 'alkaline-earth' ? 'soluble' : 'insoluble';

    case 'cyanide':
      return cf === 'alkaline-earth' ? 'soluble' : 'insoluble';

    case 'thiocyanate':
      return THIOCYANATE_EXCEPTIONS.includes(cation.core) ? 'insoluble' : 'soluble';

    case 'permanganate':
      return cation.core === 'Ag' ? 'slightly-soluble' : 'soluble';

    case 'halate':
      return HALATE_EXCEPTIONS.includes(cation.core) ? 'insoluble' : 'soluble';

    case 'organic':
      if (cation.core === 'Pb') return 'insoluble';
      if (['Ca', 'Ba', 'Sr', 'Ag'].includes(cation.core)) return 'slightly-soluble';
      return 'soluble';

    default:
      // 未归类阴离子不猜：返回 unknown 让上游显式排除。
      return 'unknown';
  }
}
