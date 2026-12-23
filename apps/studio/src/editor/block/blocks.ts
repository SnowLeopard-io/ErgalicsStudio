// ==========================================================================
// Ergalics Studio — Blockly block definitions (block mode)
//
// Custom Scratch-like blocks aligned 1:1 with the IR node kinds in
// `@/editor/ir`. Labels/tooltips use `%{BKY_XXX}` references resolved against
// `Blockly.Msg` (see `i18n.ts`) so blocks re-label when the app language
// switches (editor architecture §10.8).
// ==========================================================================

/** Blockly block-definition JSON objects. */
export interface BlockDef {
  type: string;
  message0?: string;
  args0?: unknown[];
  output?: string | null;
  previousStatement?: string | null;
  nextStatement?: string | null;
  colour?: string;
  style?: string;
  tooltip?: string;
  [key: string]: unknown;
}

/** Category colours: the original high-saturation Scratch palette. */
export const BLOCK_PALETTE = {
  run: '#22C55E',
  data: '#4C97FF',
  variable: '#FF8C1A',
  operation: '#59C059',
  transform: '#CF63CF',
  statistic: '#9966FF',
  visualization: '#FF6680',
  control: '#FFAB19',
  util: '#8A97A8',
} as const;

const DATA_COLOUR = BLOCK_PALETTE.data;
const VAR_COLOUR = BLOCK_PALETTE.variable;
const OP_COLOUR = BLOCK_PALETTE.operation;
const CONTROL_COLOUR = BLOCK_PALETTE.control;
const TRANSFORM_COLOUR = BLOCK_PALETTE.transform;
const STAT_COLOUR = BLOCK_PALETTE.statistic;
const VIZ_COLOUR = BLOCK_PALETTE.visualization;
const UTIL_COLOUR = BLOCK_PALETTE.util;

function value(name: string): { type: string; name: string } {
  return { type: 'input_value', name };
}

function field(name: string, text: string): { type: string; name: string; text: string } {
  return { type: 'field_input', name, text };
}

/** Text field backed by the two-column project/example data-file picker. */
function fileField(name: string, text: string): { type: string; name: string; text: string } {
  return { type: 'field_data_file', name, text };
}

function dropdown(name: string, options: [string, string][]): { type: string; name: string; options: [string, string][] } {
  return { type: 'field_dropdown', name, options };
}

function num(
  name: string,
  val: number,
  opts?: { min?: number; max?: number; precision?: number },
): { type: string; name: string; value: number } {
  return { type: 'field_number', name, value: val, ...(opts ?? {}) };
}

const MATH_OPS: [string, string][] = [
  ['%{BKY_OP_ADD}', '+'], ['%{BKY_OP_SUB}', '-'], ['%{BKY_OP_MUL}', '*'],
  ['%{BKY_OP_DIV}', '/'], ['%{BKY_OP_MOD}', '%'],
  ['%{BKY_OP_IDIV}', '//'], ['%{BKY_OP_POW}', '**'],
];
const COMPARE_OPS: [string, string][] = [
  ['%{BKY_CMP_EQ}', '=='], ['%{BKY_CMP_NE}', '!='], ['%{BKY_CMP_LT}', '<'],
  ['%{BKY_CMP_LE}', '<='], ['%{BKY_CMP_GT}', '>'], ['%{BKY_CMP_GE}', '>='],
];
const LOGIC_OPS: [string, string][] = [
  ['%{BKY_LOGIC_AND}', 'and'], ['%{BKY_LOGIC_OR}', 'or'],
];
const CORRECTION_OPTS: [string, string][] = [
  ['%{BKY_CORR_BONFERRONI}', 'bonferroni'], ['%{BKY_CORR_HOLM}', 'holm'],
  ['%{BKY_CORR_BH}', 'bh'], ['%{BKY_CORR_BY}', 'by'],
];
const NONLINEAR_OPTS: [string, string][] = [
  ['%{BKY_NL_MICHAELIS}', 'michaelis-menten'],
  ['%{BKY_NL_SIGMOID4}', 'sigmoid4'],
  ['%{BKY_NL_EXPONENTIAL}', 'exponential'],
  ['%{BKY_NL_POWER}', 'power'],
  ['%{BKY_NL_GAUSSIAN}', 'gaussian'],
  ['%{BKY_NL_ARRHENIUS}', 'arrhenius'],
];

export const BLOCK_DEFS: BlockDef[] = [
  // ---- literals ----
  { type: 'studio_number', message0: '%{BKY_STUDIO_NUMBER}', args0: [num('NUM', 0)], output: null, colour: OP_COLOUR, tooltip: '%{BKY_STUDIO_NUMBER_TOOLTIP}' },
  { type: 'studio_string', message0: '%{BKY_STUDIO_STRING}', args0: [field('STR', '')], output: null, colour: OP_COLOUR, tooltip: '%{BKY_STUDIO_STRING_TOOLTIP}' },
  { type: 'studio_boolean', message0: '%{BKY_STUDIO_BOOLEAN}', args0: [dropdown('BOOL', [['%{BKY_BOOL_TRUE}', 'true'], ['%{BKY_BOOL_FALSE}', 'false']])], output: null, colour: OP_COLOUR, tooltip: '%{BKY_STUDIO_BOOLEAN_TOOLTIP}' },
  { type: 'studio_null', message0: '%{BKY_STUDIO_NULL}', args0: [], output: null, colour: OP_COLOUR, tooltip: '%{BKY_STUDIO_NULL_TOOLTIP}' },

  // ---- variables ----
  { type: 'studio_var', message0: '%{BKY_STUDIO_VAR}', args0: [field('NAME', 'x')], output: null, colour: VAR_COLOUR, tooltip: '%{BKY_STUDIO_VAR_TOOLTIP}' },
  { type: 'studio_var_assign', message0: '%{BKY_STUDIO_VAR_ASSIGN}', args0: [field('NAME', 'x'), value('VALUE')], previousStatement: null, nextStatement: null, colour: VAR_COLOUR, tooltip: '%{BKY_STUDIO_VAR_ASSIGN_TOOLTIP}' },

  // ---- data sources ----
  { type: 'studio_load_csv', message0: '%{BKY_STUDIO_LOAD_CSV}', args0: [fileField('PATH', 'data.csv')], output: null, colour: DATA_COLOUR, tooltip: '%{BKY_STUDIO_LOAD_CSV_TOOLTIP}' },
  { type: 'studio_load_xyz', message0: '%{BKY_STUDIO_LOAD_XYZ}', args0: [fileField('PATH', 'data.xyz')], output: null, colour: DATA_COLOUR, tooltip: '%{BKY_STUDIO_LOAD_XYZ_TOOLTIP}' },
  { type: 'studio_random', message0: '%{BKY_STUDIO_RANDOM}', args0: [value('COUNT'), value('SEED')], output: null, colour: DATA_COLOUR, tooltip: '%{BKY_STUDIO_RANDOM_TOOLTIP}' },
  { type: 'studio_range', message0: '%{BKY_STUDIO_RANGE}', args0: [value('START'), value('STOP'), value('STEP')], output: null, colour: DATA_COLOUR, tooltip: '%{BKY_STUDIO_RANGE_TOOLTIP}' },
  { type: 'studio_list', message0: '%{BKY_STUDIO_LIST}', args0: [field('VALUES', '1,2,3')], output: null, colour: DATA_COLOUR, tooltip: '%{BKY_STUDIO_LIST_TOOLTIP}' },
  { type: 'studio_list_index', message0: '%{BKY_STUDIO_LIST_INDEX}', args0: [value('LIST'), value('INDEX')], output: null, colour: DATA_COLOUR, tooltip: '%{BKY_STUDIO_LIST_INDEX_TOOLTIP}' },

  // ---- operators ----
  { type: 'studio_math_op', message0: '%{BKY_STUDIO_MATH_OP}', args0: [value('A'), dropdown('OP', MATH_OPS), value('B')], output: null, colour: OP_COLOUR, tooltip: '%{BKY_STUDIO_MATH_OP_TOOLTIP}' },
  { type: 'studio_compare', message0: '%{BKY_STUDIO_COMPARE}', args0: [value('A'), dropdown('OP', COMPARE_OPS), value('B')], output: null, colour: OP_COLOUR, tooltip: '%{BKY_STUDIO_COMPARE_TOOLTIP}' },
  { type: 'studio_logic_op', message0: '%{BKY_STUDIO_LOGIC_OP}', args0: [value('A'), dropdown('OP', LOGIC_OPS), value('B')], output: null, colour: OP_COLOUR, tooltip: '%{BKY_STUDIO_LOGIC_OP_TOOLTIP}' },
  { type: 'studio_unary', message0: '%{BKY_STUDIO_UNARY}', args0: [dropdown('OP', [['%{BKY_UNARY_NOT}', 'not'], ['%{BKY_UNARY_NEG}', '-']]), value('A')], output: null, colour: OP_COLOUR, tooltip: '%{BKY_STUDIO_UNARY_TOOLTIP}' },

  // ---- transforms ----
  { type: 'studio_normalize', message0: '%{BKY_STUDIO_NORMALIZE}', args0: [value('DATA'), field('COLUMN', 'x'), dropdown('MODE', [['%{BKY_MODE_MINMAX}', 'minmax'], ['%{BKY_MODE_ZSCORE}', 'zscore']])], output: null, colour: TRANSFORM_COLOUR, tooltip: '%{BKY_STUDIO_NORMALIZE_TOOLTIP}' },
  { type: 'studio_sort', message0: '%{BKY_STUDIO_SORT}', args0: [value('DATA'), field('COLUMN', 'x'), dropdown('DIR', [['%{BKY_DIR_ASC}', 'asc'], ['%{BKY_DIR_DESC}', 'desc']])], output: null, colour: TRANSFORM_COLOUR, tooltip: '%{BKY_STUDIO_SORT_TOOLTIP}' },
  { type: 'studio_select', message0: '%{BKY_STUDIO_SELECT}', args0: [value('DATA'), field('COLUMNS', 'x,y')], output: null, colour: TRANSFORM_COLOUR, tooltip: '%{BKY_STUDIO_SELECT_TOOLTIP}' },
  { type: 'studio_filter', message0: '%{BKY_STUDIO_FILTER}', args0: [value('DATA'), field('COLUMN', 'x'), dropdown('OP', COMPARE_OPS), value('VALUE')], output: null, colour: TRANSFORM_COLOUR, tooltip: '%{BKY_STUDIO_FILTER_TOOLTIP}' },
  { type: 'studio_add_column', message0: '%{BKY_STUDIO_ADD_COLUMN}', args0: [value('DATA'), field('NAME', 'new_col'), value('VALUES')], output: null, colour: TRANSFORM_COLOUR, tooltip: '%{BKY_STUDIO_ADD_COLUMN_TOOLTIP}' },

  // ---- statistics ----
  { type: 'studio_summary', message0: '%{BKY_STUDIO_SUMMARY}', args0: [value('DATA'), field('COLUMN', 'x')], output: null, colour: STAT_COLOUR, tooltip: '%{BKY_STUDIO_SUMMARY_TOOLTIP}' },
  { type: 'studio_histogram', message0: '%{BKY_STUDIO_HISTOGRAM}', args0: [value('DATA'), field('COLUMN', 'x'), value('BINS')], output: null, colour: STAT_COLOUR, tooltip: '%{BKY_STUDIO_HISTOGRAM_TOOLTIP}' },
  { type: 'studio_tukey', message0: '%{BKY_STUDIO_TUKEY}', args0: [value('DATA'), field('VALUE', 'y'), field('GROUP', 'group'), num('ALPHA', 0.05, { min: 0.001, max: 0.5, precision: 0.001 })], output: null, colour: STAT_COLOUR, tooltip: '%{BKY_STUDIO_TUKEY_TOOLTIP}' },
  { type: 'studio_dunnett', message0: '%{BKY_STUDIO_DUNNETT}', args0: [value('DATA'), field('VALUE', 'y'), field('GROUP', 'group'), field('CONTROL', 'control'), num('ALPHA', 0.05, { min: 0.001, max: 0.5, precision: 0.001 })], output: null, colour: STAT_COLOUR, tooltip: '%{BKY_STUDIO_DUNNETT_TOOLTIP}' },
  { type: 'studio_kruskal', message0: '%{BKY_STUDIO_KRUSKAL}', args0: [value('DATA'), field('VALUE', 'y'), field('GROUP', 'group'), dropdown('CORRECTION', CORRECTION_OPTS), num('ALPHA', 0.05, { min: 0.001, max: 0.5, precision: 0.001 })], output: null, colour: STAT_COLOUR, tooltip: '%{BKY_STUDIO_KRUSKAL_TOOLTIP}' },
  { type: 'studio_nonlinear', message0: '%{BKY_STUDIO_NONLINEAR}', args0: [value('DATA'), field('X', 'x'), field('Y', 'y'), dropdown('MODEL', NONLINEAR_OPTS)], output: null, colour: STAT_COLOUR, tooltip: '%{BKY_STUDIO_NONLINEAR_TOOLTIP}' },
  { type: 'studio_kaplan_meier', message0: '%{BKY_STUDIO_KAPLAN_MEIER}', args0: [value('DATA'), field('TIME', 'time'), field('EVENT', 'event'), field('GROUP', '')], output: null, colour: STAT_COLOUR, tooltip: '%{BKY_STUDIO_KAPLAN_MEIER_TOOLTIP}' },
  { type: 'studio_log_rank', message0: '%{BKY_STUDIO_LOG_RANK}', args0: [value('DATA'), field('TIME', 'time'), field('EVENT', 'event'), field('GROUP', 'group')], output: null, colour: STAT_COLOUR, tooltip: '%{BKY_STUDIO_LOG_RANK_TOOLTIP}' },
  { type: 'studio_cronbach', message0: '%{BKY_STUDIO_CRONBACH}', args0: [value('DATA'), field('ITEMS', '')], output: null, colour: STAT_COLOUR, tooltip: '%{BKY_STUDIO_CRONBACH_TOOLTIP}' },
  { type: 'studio_kmo', message0: '%{BKY_STUDIO_KMO}', args0: [value('DATA'), field('ITEMS', '')], output: null, colour: STAT_COLOUR, tooltip: '%{BKY_STUDIO_KMO_TOOLTIP}' },
  { type: 'studio_bartlett', message0: '%{BKY_STUDIO_BARTLETT}', args0: [value('DATA'), field('ITEMS', '')], output: null, colour: STAT_COLOUR, tooltip: '%{BKY_STUDIO_BARTLETT_TOOLTIP}' },
  { type: 'studio_pivot_longer', message0: '%{BKY_STUDIO_PIVOT_LONGER}', args0: [value('DATA'), field('IDS', 'id'), field('MEASURES', ''), field('NAMES_TO', 'variable'), field('VALUES_TO', 'value')], output: null, colour: STAT_COLOUR, tooltip: '%{BKY_STUDIO_PIVOT_LONGER_TOOLTIP}' },
  { type: 'studio_pivot_wider', message0: '%{BKY_STUDIO_PIVOT_WIDER}', args0: [value('DATA'), field('IDS', 'id'), field('NAMES_FROM', 'variable'), field('VALUES_FROM', 'value'), field('PREFIX', '')], output: null, colour: STAT_COLOUR, tooltip: '%{BKY_STUDIO_PIVOT_WIDER_TOOLTIP}' },

  // ---- visualization (statements) ----
  { type: 'studio_plot_scatter', message0: '%{BKY_STUDIO_PLOT_SCATTER}', args0: [value('DATA'), field('X', 'x'), field('Y', 'y'), field('COLOR', '')], previousStatement: null, nextStatement: null, colour: VIZ_COLOUR, tooltip: '%{BKY_STUDIO_PLOT_SCATTER_TOOLTIP}' },
  { type: 'studio_plot_histogram', message0: '%{BKY_STUDIO_PLOT_HISTOGRAM}', args0: [value('DATA'), field('COLUMN', 'x')], previousStatement: null, nextStatement: null, colour: VIZ_COLOUR, tooltip: '%{BKY_STUDIO_PLOT_HISTOGRAM_TOOLTIP}' },
  { type: 'studio_plot_pointcloud', message0: '%{BKY_STUDIO_PLOT_POINTCLOUD}', args0: [value('DATA'), field('X', 'x'), field('Y', 'y'), field('Z', 'z')], previousStatement: null, nextStatement: null, colour: VIZ_COLOUR, tooltip: '%{BKY_STUDIO_PLOT_POINTCLOUD_TOOLTIP}' },
  { type: 'studio_line', message0: '%{BKY_STUDIO_LINE}', args0: [value('DATA'), field('X', 'x'), field('Y', 'y')], previousStatement: null, nextStatement: null, colour: VIZ_COLOUR, tooltip: '%{BKY_STUDIO_LINE_TOOLTIP}' },

  // ---- control ----
  { type: 'studio_run', message0: '%{BKY_STUDIO_RUN}', args0: [], nextStatement: null, colour: BLOCK_PALETTE.run, tooltip: '%{BKY_STUDIO_RUN_TOOLTIP}' },
  { type: 'studio_while', message0: '%{BKY_STUDIO_WHILE}', args0: [value('COND'), { type: 'input_statement', name: 'DO' }], previousStatement: null, nextStatement: null, colour: CONTROL_COLOUR, tooltip: '%{BKY_STUDIO_WHILE_TOOLTIP}' },
  { type: 'studio_for_each', message0: '%{BKY_STUDIO_FOR_EACH}', args0: [value('LIST'), field('VAR', 'item'), { type: 'input_statement', name: 'DO' }], previousStatement: null, nextStatement: null, colour: CONTROL_COLOUR, tooltip: '%{BKY_STUDIO_FOR_EACH_TOOLTIP}' },
  { type: 'studio_repeat', message0: '%{BKY_STUDIO_REPEAT}', args0: [value('COUNT'), { type: 'input_statement', name: 'DO' }], previousStatement: null, nextStatement: null, colour: CONTROL_COLOUR, tooltip: '%{BKY_STUDIO_REPEAT_TOOLTIP}' },
  { type: 'studio_if', message0: '%{BKY_STUDIO_IF}', args0: [value('COND'), { type: 'input_statement', name: 'DO' }, { type: 'input_statement', name: 'ELSE' }], previousStatement: null, nextStatement: null, colour: CONTROL_COLOUR, tooltip: '%{BKY_STUDIO_IF_TOOLTIP}' },
  { type: 'studio_break', message0: '%{BKY_STUDIO_BREAK}', args0: [], previousStatement: null, nextStatement: null, colour: CONTROL_COLOUR, tooltip: '%{BKY_STUDIO_BREAK_TOOLTIP}' },
  { type: 'studio_continue', message0: '%{BKY_STUDIO_CONTINUE}', args0: [], previousStatement: null, nextStatement: null, colour: CONTROL_COLOUR, tooltip: '%{BKY_STUDIO_CONTINUE_TOOLTIP}' },

  // ---- functions ----
  { type: 'studio_function_def', message0: '%{BKY_STUDIO_FUNCTION_DEF}', args0: [field('NAME', 'f'), field('PARAMS', 'x, y'), { type: 'input_statement', name: 'DO' }], previousStatement: null, nextStatement: null, colour: STAT_COLOUR, tooltip: '%{BKY_STUDIO_FUNCTION_DEF_TOOLTIP}' },
  { type: 'studio_return', message0: '%{BKY_STUDIO_RETURN}', args0: [value('VALUE')], previousStatement: null, nextStatement: null, colour: STAT_COLOUR, tooltip: '%{BKY_STUDIO_RETURN_TOOLTIP}' },
  { type: 'studio_call', message0: '%{BKY_STUDIO_CALL}', args0: [field('NAME', 'f'), field('ARGS', 'x, y')], output: null, colour: STAT_COLOUR, tooltip: '%{BKY_STUDIO_CALL_TOOLTIP}' },

  // ---- util / host ----
  { type: 'studio_print', message0: '%{BKY_STUDIO_PRINT}', args0: [value('TEXT')], previousStatement: null, nextStatement: null, colour: UTIL_COLOUR, tooltip: '%{BKY_STUDIO_PRINT_TOOLTIP}' },
  { type: 'studio_raw', message0: '%{BKY_STUDIO_RAW}', args0: [{ type: 'field_input', name: 'TEXT', text: '' }], previousStatement: null, nextStatement: null, colour: UTIL_COLOUR, tooltip: '%{BKY_STUDIO_RAW_TOOLTIP}' },
  // Expression variant of `studio_raw`: a *value* block (with an `output`
  // connection) so unexpressible expressions can legally sit in a value input
  // without triggering Blockly's "missing output connection" warning.
  { type: 'studio_raw_value', message0: '%{BKY_STUDIO_RAW}', args0: [{ type: 'field_input', name: 'TEXT', text: '' }], output: null, colour: UTIL_COLOUR, tooltip: '%{BKY_STUDIO_RAW_TOOLTIP}' },
];
