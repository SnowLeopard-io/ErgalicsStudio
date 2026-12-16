// Lazy-load entry for the econ-econometrics plugin.
import EconometricsPlugin from './plugin';

export default () => new EconometricsPlugin();
export { econEconometricsManifest } from './manifest';
export {
  breuschPagan,
  criticalValue,
  fitDid,
  fitOls,
  fitTsls,
  parseDataset,
  pValue,
  runEconometrics,
  sampleDataset,
} from './kernel';
