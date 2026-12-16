/* Registry adapter for the declarative research plugins.
 *
 * Each discipline owns a `specs.ts` exporting an array of ResearchSpec. This
 * module folds them into BuiltinPluginInfo entries through the shared factory,
 * so they load, publish metrics, import data and export exactly like the
 * hand-written plugins — without duplicating any shell code.
 */
import type { BuiltinPluginInfo } from './index';
import { createResearchPlugin, manifestFor, type ResearchSpec } from './shared/researchPlugin';
import { ECON_SPECS } from './econ/specs';
import { CHEM_SPECS } from './chem/specs';
import { MATS_SPECS } from './materials/specs';
import { PSYCH_SPECS } from './psych/specs';
import { MED_SPECS } from './med/specs';
import { SOCIO_SPECS } from './socio/specs';
import { BIO_SPECS } from './bio/specs';
import { ASTRO_SPECS } from './astro/specs';
import { ENV_SPECS } from './env/specs';
import { GEO_SPECS } from './geo/specs';
import { PHYS_SPECS } from './physics/specs';
import { ENG_SPECS } from './engineering/specs';
import { STATS_SPECS } from './stats/specs';
import { MATH_SPECS } from './math/specs';
import { DATA_SPECS } from './data/specs';
import { SIM_SPECS } from './sim/specs';

export const ALL_RESEARCH_SPECS: ResearchSpec[] = [
  ...CHEM_SPECS, ...MATS_SPECS, ...ECON_SPECS, ...PSYCH_SPECS, ...SOCIO_SPECS,
  ...MED_SPECS, ...BIO_SPECS, ...ASTRO_SPECS, ...ENV_SPECS, ...GEO_SPECS,
  ...PHYS_SPECS, ...ENG_SPECS, ...STATS_SPECS, ...MATH_SPECS, ...DATA_SPECS, ...SIM_SPECS,
];

/** BuiltinPluginInfo entries produced from the declarative specs. */
export const SPEC_PLUGIN_ENTRIES: BuiltinPluginInfo[] = ALL_RESEARCH_SPECS.map((spec) => ({
  manifest: manifestFor(spec),
  load: async () => createResearchPlugin(spec),
}));
