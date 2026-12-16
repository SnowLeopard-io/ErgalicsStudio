// ==========================================================================
// Base catalog aggregator (en-US).
//
// The entries live in ./dicts/base/*.ts, split along page boundaries so
// concurrent feature work never touches one shared monolith. Keys stay
// flat; the merge with feature-module dictionaries happens in index.ts.
// ==========================================================================

import type { LocaleDictionary } from './types';
import { shellCommonEn } from './dicts/base/shell-common';
import { welcomeTourEn } from './dicts/base/welcome-tour';
import { toolsEn } from './dicts/base/tools';
import { workbenchEn } from './dicts/base/workbench';
import { figuresEn } from './dicts/base/figures';
import { reportEn } from './dicts/base/report';
import { blocksEn } from './dicts/base/blocks';
import { labsDataEn } from './dicts/base/labs-data';
import { labsModelEn } from './dicts/base/labs-model';
import { miscEn } from './dicts/base/misc';

export const enUS = {
  ...shellCommonEn,
  ...welcomeTourEn,
  ...toolsEn,
  ...workbenchEn,
  ...figuresEn,
  ...reportEn,
  ...blocksEn,
  ...labsDataEn,
  ...labsModelEn,
  ...miscEn,
} satisfies LocaleDictionary;
