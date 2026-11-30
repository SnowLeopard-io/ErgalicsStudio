// ==========================================================================
// Ergalics Studio — 离子表
//
// 74 种阳离子 × 61 种阴离子 = 4514 个组合。离子本身（core / 电荷 / 族）是化学事实，
// 不依赖任何常数表；Ksp 之类的数值另外维护，且必须带来源。
//
// 表用「一行一个离子」的紧凑写法：core|电荷|族|中文名（中文名可空）。
// ==========================================================================

import type { AnionFamily, CationFamily, Ion } from './types';

const CATIONS = `Li|1|alkali|锂离子 Na|1|alkali|钠离子 K|1|alkali|钾离子 Rb|1|alkali Cs|1|alkali
NH4|1|ammonium|铵根
Be|2|alkaline-earth Mg|2|alkaline-earth|镁离子 Ca|2|alkaline-earth|钙离子 Sr|2|alkaline-earth|锶离子 Ba|2|alkaline-earth|钡离子
Cr|2|transition Cr|3|transition|铬(III)离子 Mn|2|transition|锰(II)离子 Mn|3|transition
Fe|2|transition|亚铁离子 Fe|3|transition|铁(III)离子 Co|2|transition Co|3|transition Ni|2|transition|镍离子
Cu|1|transition Cu|2|transition|铜(II)离子 Zn|2|transition|锌离子 Ag|1|transition|银离子
Cd|2|transition Hg2|2|transition|亚汞离子 Hg|2|transition|汞(II)离子
Au|1|transition Au|3|transition Pt|2|transition Pt|4|transition Pd|2|transition
Rh|3|transition Ir|3|transition Ru|3|transition Ti|3|transition Ti|4|transition
V|2|transition V|3|transition Zr|4|transition Hf|4|transition Nb|5|transition Ta|5|transition
Mo|6|transition W|6|transition
Al|3|post-transition|铝离子 Ga|3|post-transition In|3|post-transition Tl|1|post-transition
Sn|2|post-transition|亚锡离子 Sn|4|post-transition Pb|2|post-transition|铅离子 Pb|4|post-transition
Bi|3|post-transition Sb|3|post-transition Sb|5|post-transition
La|3|lanthanide Ce|3|lanthanide Ce|4|lanthanide Pr|3|lanthanide Nd|3|lanthanide Sm|3|lanthanide
Eu|3|lanthanide Gd|3|lanthanide Tb|3|lanthanide Dy|3|lanthanide Ho|3|lanthanide Er|3|lanthanide
Tm|3|lanthanide Yb|3|lanthanide Lu|3|lanthanide
H|1|proton|氢离子 UO2|2|other|铀酰离子 Th|4|other`;

const ANIONS = `F|-1|halide|氟离子 Cl|-1|halide|氯离子 Br|-1|halide|溴离子 I|-1|halide|碘离子 N3|-1|halide|叠氮根
NO3|-1|nitrate|硝酸根 NO2|-1|nitrate|亚硝酸根 ClO4|-1|perchlorate|高氯酸根 ClO3|-1|chlorate|氯酸根
ClO|-1|perchlorate ClO2|-1|chlorate
CH3COO|-1|acetate|醋酸根 HCOO|-1|acetate C6H5COO|-1|acetate
SO4|-2|sulfate|硫酸根 HSO4|-1|sulfate S2O3|-2|sulfate|硫代硫酸根 S4O6|-2|sulfate
SeO4|-2|sulfate TeO4|-2|sulfate
SO3|-2|sulfite|亚硫酸根 SeO3|-2|sulfite S2O4|-2|sulfite
CO3|-2|carbonate|碳酸根 HCO3|-1|carbonate|碳酸氢根
PO4|-3|phosphate|磷酸根 HPO4|-2|phosphate H2PO4|-1|phosphate P2O7|-4|phosphate
BO3|-3|phosphate|硼酸根 B4O7|-2|phosphate AsO4|-3|phosphate AsO3|-3|phosphate
MoO4|-2|phosphate WO4|-2|phosphate VO3|-1|phosphate VO4|-3|phosphate
SiO3|-2|silicate|硅酸根 SiO4|-4|silicate
CrO4|-2|chromate|铬酸根 Cr2O7|-2|chromate|重铬酸根
C2O4|-2|oxalate|草酸根 HC2O4|-1|oxalate C4H4O6|-2|oxalate|酒石酸根
OH|-1|hydroxide|氢氧根 AlO2|-1|hydroxide ZnO2|-2|hydroxide
S|-2|sulfide|硫离子
CN|-1|cyanide|氰根 SCN|-1|thiocyanate|硫氰酸根 OCN|-1|thiocyanate
MnO4|-1|permanganate|高锰酸根 MnO4|-2|permanganate
IO3|-1|halate IO4|-1|halate BrO3|-1|halate BrO4|-1|halate
C3H5O3|-1|organic|乳酸根 C7H5O3|-1|organic|水杨酸根 C6H5O7|-3|organic|柠檬酸根 HC6H5O7|-2|organic`;

/** 离子的规范符号："Ca^2+"、"Cl^-"。 */
export function ionId(core: string, charge: number): string {
  const mag = Math.abs(charge);
  const sign = charge > 0 ? '+' : '-';
  return mag === 1 ? `${core}^${sign}` : `${core}^${mag}${sign}`;
}

function parse(rows: string, kind: Ion['kind']): Ion[] {
  return rows
    .split(/\s+/)
    .filter(Boolean)
    .map((row) => {
      const [core, charge, family, nameZh] = row.split('|');
      return {
        id: ionId(core!, Number(charge)),
        core: core!,
        charge: Number(charge),
        kind,
        family: family as CationFamily | AnionFamily,
        ...(nameZh ? { nameZh } : {}),
      } satisfies Ion;
    });
}

export const CATION_IONS: Ion[] = parse(CATIONS, 'cation');
export const ANION_IONS: Ion[] = parse(ANIONS, 'anion');
export const IONS: Ion[] = [...CATION_IONS, ...ANION_IONS];

/** 参考浓度（mol/L）。正式实现应来自用户输入。 */
export const REFERENCE_CONCENTRATION = 0.1;
