// ==========================================================================
// Base catalog aggregator (zh-CN).
//
// The entries live in ./dicts/base/*.ts, split along page boundaries so
// concurrent feature work never touches one shared monolith. Keys stay
// flat; the merge with feature-module dictionaries happens in index.ts.
// ==========================================================================

import type { LocaleDictionary } from './types';
import { shellCommonZh } from './dicts/base/shell-common';
import { welcomeTourZh } from './dicts/base/welcome-tour';
import { toolsZh } from './dicts/base/tools';
import { workbenchZh } from './dicts/base/workbench';
import { figuresZh } from './dicts/base/figures';
import { reportZh } from './dicts/base/report';
import { blocksZh } from './dicts/base/blocks';
import { labsDataZh } from './dicts/base/labs-data';
import { labsModelZh } from './dicts/base/labs-model';
import { miscZh } from './dicts/base/misc';

export const zhCN = {
  ...shellCommonZh,
  ...welcomeTourZh,
  ...toolsZh,
  ...workbenchZh,
  ...figuresZh,
  ...reportZh,
  ...blocksZh,
  ...labsDataZh,
  ...labsModelZh,
  ...miscZh,
} satisfies LocaleDictionary;
