// ==========================================================================
// Ergalics Studio — 酸碱与 pH 计算（25 °C，强电解质近似）
//
// 只做台面上真正会用的几件事：由浓度算 pH、由 pH 反推浓度、
// 酸碱混合后的过量判断、以及缓冲体系的 Henderson–Hasselbalch。
//
// 边界写在明处：这里是强酸强碱的完全电离近似，不处理活度系数、不处理弱酸
// 的分步电离（那需要解方程，属于另一个模块）。输入越界一律抛错，
// 不返回一个 pH 为 NaN 的"结果"。
// ==========================================================================

/** 水的离子积（25 °C），pKw = 14。 */
export const KW = 1e-14;

/** 由氢离子浓度求 pH。 */
export function phFromConcentration(hPlus: number): number {
  if (!(hPlus > 0)) throw new Error(`氢离子浓度必须为正: ${hPlus}`);
  return -Math.log10(hPlus);
}

/** 由 pH 反推氢离子浓度。 */
export function concentrationFromPh(ph: number): number {
  if (!Number.isFinite(ph)) throw new Error(`pH 必须是有限数: ${ph}`);
  return 10 ** -ph;
}

/** 由 pH 求 pOH（25 °C）。 */
export function pohFromPh(ph: number): number {
  return 14 - ph;
}

/** 强酸溶液（完全电离）的 pH。 */
export function strongAcidPh(concentration: number): number {
  if (!(concentration > 0)) throw new Error(`浓度必须为正: ${concentration}`);
  return phFromConcentration(concentration);
}

/** 强碱溶液（完全电离，一元碱）的 pH。 */
export function strongBasePh(concentration: number): number {
  if (!(concentration > 0)) throw new Error(`浓度必须为正: ${concentration}`);
  if (!(concentration < 1)) throw new Error(`强碱浓度超出近似范围: ${concentration}`);
  return 14 + Math.log10(concentration);
}

export interface NeutralizationResult {
  /** 混合后的 pH。 */
  ph: number;
  /** 剩余的酸或碱的物质的量（mmol）；恰好中和时为 0。 */
  excessMmol: number;
  /** 过量的是酸还是碱；恰好中和为 'none'。 */
  excess: 'acid' | 'base' | 'none';
}

/**
 * 一元强酸与一元强碱混合。
 *
 * @param acidMmol 酸的物质的量（mmol）
 * @param baseMmol 碱的物质的量（mmol）
 * @param volumeMl 混合后总体积（mL）
 */
export function neutralizationPh(acidMmol: number, baseMmol: number, volumeMl: number): NeutralizationResult {
  if (!(acidMmol >= 0) || !(baseMmol >= 0)) throw new Error('物质的量不能为负');
  if (!(volumeMl > 0)) throw new Error(`体积必须为正: ${volumeMl}`);

  const diff = acidMmol - baseMmol;
  if (Math.abs(diff) < 1e-12) return { ph: 7, excessMmol: 0, excess: 'none' };

  const concentration = Math.abs(diff) / volumeMl; // mmol/mL = mol/L
  return diff > 0
    ? { ph: strongAcidPh(concentration), excessMmol: diff, excess: 'acid' }
    : { ph: strongBasePh(concentration), excessMmol: -diff, excess: 'base' };
}

/**
 * 缓冲体系 pH（Henderson–Hasselbalch）：pH = pKa + log([A⁻]/[HA])。
 */
export function bufferPh(pKa: number, conjugateBaseConc: number, acidConc: number): number {
  if (!Number.isFinite(pKa) || pKa < 0) throw new Error(`pKa 不合法: ${pKa}`);
  if (!(conjugateBaseConc > 0) || !(acidConc > 0)) throw new Error('缓冲对的两种组分浓度都必须为正');
  return pKa + Math.log10(conjugateBaseConc / acidConc);
}
