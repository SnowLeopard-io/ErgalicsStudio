// ==========================================================================
// Ergalics Studio — 稀释配液计算
//
// 台面上最容易毁掉一批样品的错误是量纲：把 µL 当 mL、或者在 1:10 稀释里
// 把"加水到 10 mL"算成"加 10 mL 水"。这里只做两件事：
//   ▸ 由母液浓度、目标浓度、目标体积算出取液量与补液量；
//   ▸ 生成梯度稀释表，每步都满足 C₁V₁ = C₂V₂。
//
// 所有体积统一为 mL，浓度单位不限（只要母液与目标一致）。
// 输入不合法一律抛错，不返回一个"看起来能用"的方案。
// ==========================================================================

import { compensatedSum } from '../stats/sum';

export interface DilutionPlan {
  /** 需要从母液取的体积，mL。 */
  stockVolumeMl: number;
  /** 需要补的溶剂体积，mL。 */
  diluentVolumeMl: number;
  /** 稀释后的实际浓度（与目标一致时即为目标浓度）。 */
  finalConcentration: number;
  /** 稀释倍数（母液浓度 / 目标浓度）。 */
  dilutionFactor: number;
}

const round = (v: number) => Math.round(v * 1e6) / 1e6;

/**
 * 由 C₁V₁ = C₂V₂ 计算配液方案。
 *
 * @param stockConcentration 母液浓度（>0）
 * @param targetConcentration 目标浓度（>0 且 <= 母液）
 * @param finalVolumeMl 目标体积（>0）
 */
export function planDilution(
  stockConcentration: number,
  targetConcentration: number,
  finalVolumeMl: number,
): DilutionPlan {
  if (!(stockConcentration > 0)) throw new Error(`母液浓度必须为正: ${stockConcentration}`);
  if (!(targetConcentration > 0)) throw new Error(`目标浓度必须为正: ${targetConcentration}`);
  if (!(finalVolumeMl > 0)) throw new Error(`目标体积必须为正: ${finalVolumeMl}`);
  if (targetConcentration > stockConcentration) {
    throw new Error(`目标浓度 ${targetConcentration} 高于母液 ${stockConcentration}，稀释做不到浓缩`);
  }

  const stockVolumeMl = round((targetConcentration * finalVolumeMl) / stockConcentration);
  return {
    stockVolumeMl,
    diluentVolumeMl: round(finalVolumeMl - stockVolumeMl),
    finalConcentration: targetConcentration,
    dilutionFactor: round(stockConcentration / targetConcentration),
  };
}

export interface SerialDilutionStep {
  /** 第几步，从 1 开始。 */
  step: number;
  concentration: number;
  /** 本步从上一管取的体积，mL。 */
  transferVolumeMl: number;
  /** 本步补入的溶剂体积，mL。 */
  diluentVolumeMl: number;
}

/**
 * 梯度稀释表：每管体积相同，逐级按倍比稀释。
 *
 * 每步转移体积固定为 volumePerStepMl / factor，补液到满刻度——
 * 这是台面上的实际做法，也正好满足每一步的 C₁V₁ = C₂V₂。
 */
export function serialDilution(
  stockConcentration: number,
  factor: number,
  steps: number,
  volumePerStepMl: number,
): SerialDilutionStep[] {
  if (!(stockConcentration > 0)) throw new Error(`母液浓度必须为正: ${stockConcentration}`);
  if (!(factor > 1)) throw new Error(`稀释倍数必须大于 1: ${factor}`);
  if (!Number.isInteger(steps) || steps < 1) throw new Error(`步数必须为正整数: ${steps}`);
  if (!(volumePerStepMl > 0)) throw new Error(`每管体积必须为正: ${volumePerStepMl}`);

  const transferVolumeMl = round(volumePerStepMl / factor);
  const diluentVolumeMl = round(volumePerStepMl - transferVolumeMl);
  const out: SerialDilutionStep[] = [];
  let concentration = stockConcentration;
  for (let step = 1; step <= steps; step += 1) {
    concentration = concentration / factor;
    out.push({
      step,
      concentration: round(concentration),
      transferVolumeMl,
      diluentVolumeMl,
    });
  }
  return out;
}

/** 一组方案/步骤的总体积，用于核对是否与计划一致。 */
export function totalVolume(plans: Array<{ stockVolumeMl: number; diluentVolumeMl: number }>): number {
  return round(
    compensatedSum(plans.flatMap((p) => [p.stockVolumeMl, p.diluentVolumeMl])),
  );
}
