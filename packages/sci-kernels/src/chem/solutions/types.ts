// ==========================================================================
// Ergalics Studio — 溶液模型（数据层类型）
//
// 离子只有 core + 电荷 + 族三项：core 用于交叉配比，族用于溶解性规则。
// 常数表带 source，未标注来源的常数不允许被标成"已验证"。
// ==========================================================================

export type IonKind = 'cation' | 'anion';

/** 阳离子族：溶解性规则按族命中。 */
export type CationFamily =
  | 'alkali' | 'ammonium' | 'alkaline-earth'
  | 'proton'   // H⁺：与阴离子成酸，不生成盐沉淀
  | 'transition' | 'post-transition' | 'lanthanide' | 'other';

/** 阴离子族。 */
export type AnionFamily =
  | 'nitrate' | 'acetate' | 'perchlorate' | 'chlorate'
  | 'halide' | 'sulfate'
  | 'carbonate' | 'phosphate' | 'sulfite' | 'silicate' | 'chromate' | 'oxalate'
  | 'hydroxide' | 'sulfide'
  | 'cyanide' | 'thiocyanate' | 'permanganate' | 'halate' | 'organic'
  | 'other';

export interface Ion {
  id: string;
  /** 元素或基团 core，不含电荷："Ca"、"CO3"。 */
  core: string;
  /** 带符号电荷：+2、−1。 */
  charge: number;
  kind: IonKind;
  family?: CationFamily | AnionFamily;
  nameZh?: string;
}

/** 常数来源。placeholder 是脚手架，不能当数据用。 */
export type ConstantSource =
  | 'placeholder'
  | 'rule'
  | 'crc' | 'nist' | 'textbook';

export interface SolubilityConstant {
  cationId: string;
  anionId: string;
  /** null = 表中视为可溶。 */
  ksp: number | null;
  source: ConstantSource;
}

export interface SolutionCase {
  id: string;
  cationId: string;
  anionId: string;
  /** 净离子方程式。 */
  equation: string;
  /** 生成沉淀时的化学式，否则 null。 */
  precipitate: string | null;
  /** 参考浓度下的离子积，无 Ksp 时为 null。 */
  q: number | null;
  ksp: number | null;
  outcome: 'precipitate' | 'no-reaction' | 'unknown';
  source: ConstantSource;
  verified: boolean;
}
