// ==========================================================================
// Ergalics Studio — 产率与收率计算
//
// 台面上算产率最常见的三个错：把实际产量除以投料量、忘了限量试剂、
// 以及把回收率当成产率。这里把三件事分开，谁也不能冒充谁。
// ==========================================================================

const round = (v: number, digits = 6) => Math.round(v * 10 ** digits) / 10 ** digits;

/**
 * 理论产量（mg）。
 *
 * @param limitingMmol 限量试剂的物质的量（mmol）
 * @param productPerLimiting 每摩尔限量试剂生成的目标产物摩尔数（化学计量比）
 * @param productMolarMass 产物摩尔质量（g/mol）
 */
export function theoreticalYield(
  limitingMmol: number,
  productPerLimiting: number,
  productMolarMass: number,
): number {
  if (!(limitingMmol > 0)) throw new Error(`限量试剂的物质的量必须为正: ${limitingMmol}`);
  if (!(productPerLimiting > 0)) throw new Error(`化学计量比必须为正: ${productPerLimiting}`);
  if (!(productMolarMass > 0)) throw new Error(`摩尔质量必须为正: ${productMolarMass}`);
  // mmol × (mol/mol) × g/mol = mg
  return round(limitingMmol * productPerLimiting * productMolarMass);
}

/** 产率（百分数）。实际产量超过理论值时抛错——那说明有一处算错了。 */
export function percentYield(actualMg: number, theoreticalMg: number): number {
  if (!(theoreticalMg > 0)) throw new Error(`理论产量必须为正: ${theoreticalMg}`);
  if (!(actualMg >= 0)) throw new Error(`实际产量不能为负: ${actualMg}`);
  if (actualMg > theoreticalMg) {
    throw new Error(`实际产量 ${actualMg} 超过理论产量 ${theoreticalMg}，先检查限量试剂与计量比`);
  }
  return round((actualMg / theoreticalMg) * 100, 4);
}

/**
 * 原子经济性（百分数）：目标产物摩尔质量 / 全部反应物摩尔质量之和。
 * 与产率不同，它衡量的是反应本身的设计，不受操作影响。
 */
export function atomEconomy(productMolarMass: number, totalReactantMolarMass: number): number {
  if (!(productMolarMass > 0) || !(totalReactantMolarMass > 0)) throw new Error('摩尔质量必须为正');
  if (productMolarMass > totalReactantMolarMass) {
    throw new Error('产物摩尔质量不可能超过反应物总和，检查数据');
  }
  return round((productMolarMass / totalReactantMolarMass) * 100, 4);
}

/**
 * 回收率（百分数）：(加标后实测 − 本底) / 加标量。
 * 用于判断基质效应，不能和产率混为一谈。
 */
export function recovery(measured: number, background: number, spiked: number): number {
  if (!(spiked > 0)) throw new Error(`加标量必须为正: ${spiked}`);
  if (!(measured >= 0) || !(background >= 0)) throw new Error('实测值与本底不能为负');
  return round(((measured - background) / spiked) * 100, 4);
}
