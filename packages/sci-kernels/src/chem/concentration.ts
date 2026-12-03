// ==========================================================================
// Ergalics Studio — 浓度单位换算
//
// 台面上三种写法混着用：质量浓度（mg/mL）、摩尔浓度（mol/L）、ppm（mg/L）。
// 换算必须显式带上摩尔质量，否则单位对不上却不报错——那是最难查的一类错。
// ==========================================================================

const round = (v: number, digits = 6) => Math.round(v * 10 ** digits) / 10 ** digits;

function assertPositive(v: number, name: string): void {
  if (!(v > 0)) throw new Error(`${name}必须为正: ${v}`);
}

/** mg/mL → mol/L。 */
export function molarityFromMassConcentration(mgPerMl: number, molarMass: number): number {
  assertPositive(molarMass, '摩尔质量');
  if (mgPerMl < 0) throw new Error(`质量浓度不能为负: ${mgPerMl}`);
  // mg/mL = g/L；除以 g/mol 得 mol/L
  return round(mgPerMl / molarMass);
}

/** mol/L → mg/mL。 */
export function massConcentrationFromMolarity(molarity: number, molarMass: number): number {
  assertPositive(molarMass, '摩尔质量');
  if (molarity < 0) throw new Error(`摩尔浓度不能为负: ${molarity}`);
  return round(molarity * molarMass);
}

/** mol/L → ppm（稀水溶液近似，1 ppm = 1 mg/L）。 */
export function ppmFromMolarity(molarity: number, molarMass: number): number {
  assertPositive(molarMass, '摩尔质量');
  if (molarity < 0) throw new Error(`摩尔浓度不能为负: ${molarity}`);
  return round(molarity * molarMass * 1000);
}

/** ppm → mol/L（同上近似）。 */
export function molarityFromPpm(ppm: number, molarMass: number): number {
  assertPositive(molarMass, '摩尔质量');
  if (ppm < 0) throw new Error(`ppm 不能为负: ${ppm}`);
  return round(ppm / (molarMass * 1000), 12);
}
