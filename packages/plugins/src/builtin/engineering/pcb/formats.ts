
export const GERBER_EXTENSIONS = [
  '.gbr', '.ger', '.pho', '.gtl', '.gbl', '.gts', '.gbs', '.gto', '.gbo', '.gtp', '.gbp', '.gko', '.gm1',
  '.g1', '.g2', '.g3', '.g4', '.g5', '.g6', '.g7', '.g8', '.g9', '.g10', '.g11', '.g12',
];
export const DRILL_EXTENSIONS = ['.drl', '.xln', '.exc', '.nc'];
export const BOARD_EXTENSIONS = ['.zip', ...GERBER_EXTENSIONS, ...DRILL_EXTENSIONS];
export const MAX_UPLOAD = 32 * 1024 * 1024;
