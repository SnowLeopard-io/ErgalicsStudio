// ==========================================================================
// Ergalics Studio — periodic table dataset (utility toolkit)
//
// 118 elements with the standard 18-column layout. Row/col are grid
// coordinates: rows 1–7 are the main table (col 3 of periods 6–7 is the
// f-block marker), rows 9–10 are the lanthanide/actinide strip.
// Masses are IUPAC standard atomic weights; a single value is used for
// elements without a bounded interval (most-stable isotope for the
// radioactive tail, as conventional in teaching tables).
// ==========================================================================

export type ElementCategory =
  | 'alkali'      // alkali metals
  | 'alkaline'    // alkaline-earth metals
  | 'transition'  // transition metals
  | 'post'        // post-transition metals
  | 'metalloid'
  | 'nonmetal'    // reactive non-metals (incl. H)
  | 'halogen'
  | 'noble'
  | 'lanthanide'
  | 'actinide';

export interface ElementRow {
  z: number;
  sym: string;
  /** English name. */
  en: string;
  /** Chinese name. */
  zh: string;
  mass: number;
  cat: ElementCategory;
  /** Grid row (1–7 main table, 9–10 f-block strip). */
  row: number;
  /** Grid column (1–18). */
  col: number;
}

type Tuple = [z: number, sym: string, en: string, zh: string, mass: number, cat: ElementCategory, row: number, col: number];

const DATA: Tuple[] = [
  [1, 'H', 'Hydrogen', '氢', 1.008, 'nonmetal', 1, 1],
  [2, 'He', 'Helium', '氦', 4.0026, 'noble', 1, 18],
  [3, 'Li', 'Lithium', '锂', 6.94, 'alkali', 2, 1],
  [4, 'Be', 'Beryllium', '铍', 9.0122, 'alkaline', 2, 2],
  [5, 'B', 'Boron', '硼', 10.81, 'metalloid', 2, 13],
  [6, 'C', 'Carbon', '碳', 12.011, 'nonmetal', 2, 14],
  [7, 'N', 'Nitrogen', '氮', 14.007, 'nonmetal', 2, 15],
  [8, 'O', 'Oxygen', '氧', 15.999, 'nonmetal', 2, 16],
  [9, 'F', 'Fluorine', '氟', 18.998, 'halogen', 2, 17],
  [10, 'Ne', 'Neon', '氖', 20.180, 'noble', 2, 18],
  [11, 'Na', 'Sodium', '钠', 22.990, 'alkali', 3, 1],
  [12, 'Mg', 'Magnesium', '镁', 24.305, 'alkaline', 3, 2],
  [13, 'Al', 'Aluminium', '铝', 26.982, 'post', 3, 13],
  [14, 'Si', 'Silicon', '硅', 28.085, 'metalloid', 3, 14],
  [15, 'P', 'Phosphorus', '磷', 30.974, 'nonmetal', 3, 15],
  [16, 'S', 'Sulfur', '硫', 32.06, 'nonmetal', 3, 16],
  [17, 'Cl', 'Chlorine', '氯', 35.45, 'halogen', 3, 17],
  [18, 'Ar', 'Argon', '氩', 39.948, 'noble', 3, 18],
  [19, 'K', 'Potassium', '钾', 39.098, 'alkali', 4, 1],
  [20, 'Ca', 'Calcium', '钙', 40.078, 'alkaline', 4, 2],
  [21, 'Sc', 'Scandium', '钪', 44.956, 'transition', 4, 3],
  [22, 'Ti', 'Titanium', '钛', 47.867, 'transition', 4, 4],
  [23, 'V', 'Vanadium', '钒', 50.942, 'transition', 4, 5],
  [24, 'Cr', 'Chromium', '铬', 51.996, 'transition', 4, 6],
  [25, 'Mn', 'Manganese', '锰', 54.938, 'transition', 4, 7],
  [26, 'Fe', 'Iron', '铁', 55.845, 'transition', 4, 8],
  [27, 'Co', 'Cobalt', '钴', 58.933, 'transition', 4, 9],
  [28, 'Ni', 'Nickel', '镍', 58.693, 'transition', 4, 10],
  [29, 'Cu', 'Copper', '铜', 63.546, 'transition', 4, 11],
  [30, 'Zn', 'Zinc', '锌', 65.38, 'transition', 4, 12],
  [31, 'Ga', 'Gallium', '镓', 69.723, 'post', 4, 13],
  [32, 'Ge', 'Germanium', '锗', 72.630, 'metalloid', 4, 14],
  [33, 'As', 'Arsenic', '砷', 74.922, 'metalloid', 4, 15],
  [34, 'Se', 'Selenium', '硒', 78.971, 'nonmetal', 4, 16],
  [35, 'Br', 'Bromine', '溴', 79.904, 'halogen', 4, 17],
  [36, 'Kr', 'Krypton', '氪', 83.798, 'noble', 4, 18],
  [37, 'Rb', 'Rubidium', '铷', 85.468, 'alkali', 5, 1],
  [38, 'Sr', 'Strontium', '锶', 87.62, 'alkaline', 5, 2],
  [39, 'Y', 'Yttrium', '钇', 88.906, 'transition', 5, 3],
  [40, 'Zr', 'Zirconium', '锆', 91.224, 'transition', 5, 4],
  [41, 'Nb', 'Niobium', '铌', 92.906, 'transition', 5, 5],
  [42, 'Mo', 'Molybdenum', '钼', 95.95, 'transition', 5, 6],
  [43, 'Tc', 'Technetium', '锝', 98, 'transition', 5, 7],
  [44, 'Ru', 'Ruthenium', '钌', 101.07, 'transition', 5, 8],
  [45, 'Rh', 'Rhodium', '铑', 102.91, 'transition', 5, 9],
  [46, 'Pd', 'Palladium', '钯', 106.42, 'transition', 5, 10],
  [47, 'Ag', 'Silver', '银', 107.87, 'transition', 5, 11],
  [48, 'Cd', 'Cadmium', '镉', 112.41, 'transition', 5, 12],
  [49, 'In', 'Indium', '铟', 114.82, 'post', 5, 13],
  [50, 'Sn', 'Tin', '锡', 118.71, 'post', 5, 14],
  [51, 'Sb', 'Antimony', '锑', 121.76, 'metalloid', 5, 15],
  [52, 'Te', 'Tellurium', '碲', 127.60, 'metalloid', 5, 16],
  [53, 'I', 'Iodine', '碘', 126.90, 'halogen', 5, 17],
  [54, 'Xe', 'Xenon', '氙', 131.29, 'noble', 5, 18],
  [55, 'Cs', 'Caesium', '铯', 132.91, 'alkali', 6, 1],
  [56, 'Ba', 'Barium', '钡', 137.33, 'alkaline', 6, 2],
  [57, 'La', 'Lanthanum', '镧', 138.91, 'lanthanide', 9, 3],
  [58, 'Ce', 'Cerium', '铈', 140.12, 'lanthanide', 9, 4],
  [59, 'Pr', 'Praseodymium', '镨', 140.91, 'lanthanide', 9, 5],
  [60, 'Nd', 'Neodymium', '钕', 144.24, 'lanthanide', 9, 6],
  [61, 'Pm', 'Promethium', '钷', 145, 'lanthanide', 9, 7],
  [62, 'Sm', 'Samarium', '钐', 150.36, 'lanthanide', 9, 8],
  [63, 'Eu', 'Europium', '铕', 151.96, 'lanthanide', 9, 9],
  [64, 'Gd', 'Gadolinium', '钆', 157.25, 'lanthanide', 9, 10],
  [65, 'Tb', 'Terbium', '铽', 158.93, 'lanthanide', 9, 11],
  [66, 'Dy', 'Dysprosium', '镝', 162.50, 'lanthanide', 9, 12],
  [67, 'Ho', 'Holmium', '钬', 164.93, 'lanthanide', 9, 13],
  [68, 'Er', 'Erbium', '铒', 167.26, 'lanthanide', 9, 14],
  [69, 'Tm', 'Thulium', '铥', 168.93, 'lanthanide', 9, 15],
  [70, 'Yb', 'Ytterbium', '镱', 173.05, 'lanthanide', 9, 16],
  [71, 'Lu', 'Lutetium', '镥', 174.97, 'lanthanide', 9, 17],
  [72, 'Hf', 'Hafnium', '铪', 178.49, 'transition', 6, 4],
  [73, 'Ta', 'Tantalum', '钽', 180.95, 'transition', 6, 5],
  [74, 'W', 'Tungsten', '钨', 183.84, 'transition', 6, 6],
  [75, 'Re', 'Rhenium', '铼', 186.21, 'transition', 6, 7],
  [76, 'Os', 'Osmium', '锇', 190.23, 'transition', 6, 8],
  [77, 'Ir', 'Iridium', '铱', 192.22, 'transition', 6, 9],
  [78, 'Pt', 'Platinum', '铂', 195.08, 'transition', 6, 10],
  [79, 'Au', 'Gold', '金', 196.97, 'transition', 6, 11],
  [80, 'Hg', 'Mercury', '汞', 200.59, 'transition', 6, 12],
  [81, 'Tl', 'Thallium', '铊', 204.38, 'post', 6, 13],
  [82, 'Pb', 'Lead', '铅', 207.2, 'post', 6, 14],
  [83, 'Bi', 'Bismuth', '铋', 208.98, 'post', 6, 15],
  [84, 'Po', 'Polonium', '钋', 209, 'post', 6, 16],
  [85, 'At', 'Astatine', '砹', 210, 'halogen', 6, 17],
  [86, 'Rn', 'Radon', '氡', 222, 'noble', 6, 18],
  [87, 'Fr', 'Francium', '钫', 223, 'alkali', 7, 1],
  [88, 'Ra', 'Radium', '镭', 226, 'alkaline', 7, 2],
  [89, 'Ac', 'Actinium', '锕', 227, 'actinide', 10, 3],
  [90, 'Th', 'Thorium', '钍', 232.04, 'actinide', 10, 4],
  [91, 'Pa', 'Protactinium', '镤', 231.04, 'actinide', 10, 5],
  [92, 'U', 'Uranium', '铀', 238.03, 'actinide', 10, 6],
  [93, 'Np', 'Neptunium', '镎', 237, 'actinide', 10, 7],
  [94, 'Pu', 'Plutonium', '钚', 244, 'actinide', 10, 8],
  [95, 'Am', 'Americium', '镅', 243, 'actinide', 10, 9],
  [96, 'Cm', 'Curium', '锔', 247, 'actinide', 10, 10],
  [97, 'Bk', 'Berkelium', '锫', 247, 'actinide', 10, 11],
  [98, 'Cf', 'Californium', '锎', 251, 'actinide', 10, 12],
  [99, 'Es', 'Einsteinium', '锿', 252, 'actinide', 10, 13],
  [100, 'Fm', 'Fermium', '镄', 257, 'actinide', 10, 14],
  [101, 'Md', 'Mendelevium', '钔', 258, 'actinide', 10, 15],
  [102, 'No', 'Nobelium', '锘', 259, 'actinide', 10, 16],
  [103, 'Lr', 'Lawrencium', '铹', 266, 'actinide', 10, 17],
  [104, 'Rf', 'Rutherfordium', '𬬻', 267, 'transition', 7, 4],
  [105, 'Db', 'Dubnium', '𬭊', 268, 'transition', 7, 5],
  [106, 'Sg', 'Seaborgium', '𬭳', 269, 'transition', 7, 6],
  [107, 'Bh', 'Bohrium', '𬭛', 270, 'transition', 7, 7],
  [108, 'Hs', 'Hassium', '𬭶', 269, 'transition', 7, 8],
  [109, 'Mt', 'Meitnerium', '䥑', 278, 'transition', 7, 9],
  [110, 'Ds', 'Darmstadtium', '𫟼', 281, 'transition', 7, 10],
  [111, 'Rg', 'Roentgenium', '𬬭', 282, 'transition', 7, 11],
  [112, 'Cn', 'Copernicium', '鎶', 285, 'transition', 7, 12],
  [113, 'Nh', 'Nihonium', '鉨', 286, 'post', 7, 13],
  [114, 'Fl', 'Flerovium', '𫓧', 289, 'post', 7, 14],
  [115, 'Mc', 'Moscovium', '镆', 290, 'post', 7, 15],
  [116, 'Lv', 'Livermorium', '𫟅', 293, 'post', 7, 16],
  [117, 'Ts', 'Tennessine', '鿬', 294, 'halogen', 7, 17],
  [118, 'Og', 'Oganesson', '奥', 294, 'noble', 7, 18],
];

export const ELEMENTS: ElementRow[] = DATA.map(([z, sym, en, zh, mass, cat, row, col]) => ({
  z, sym, en, zh, mass, cat, row, col,
}));

/** Period of an element. Grid rows 9/10 are the f-block strip
 *  (lanthanides → period 6, actinides → period 7), always three rows
 *  below their true period. */
export function periodOf(e: ElementRow): number {
  return e.row <= 7 ? e.row : e.row - 3;
}

/** Marker element ranges for the f-block placeholder cells. */
export const F_BLOCK_MARKERS = [
  { row: 6, col: 3, from: 57, to: 71 },
  { row: 7, col: 3, from: 89, to: 103 },
] as const;

export const CATEGORY_ORDER: ElementCategory[] = [
  'alkali', 'alkaline', 'transition', 'post', 'metalloid',
  'nonmetal', 'halogen', 'noble', 'lanthanide', 'actinide',
];
