export {
  DECONSTRUCT_CACHE_INVALID,
  DECONSTRUCT_ENGINE_FAILED,
  DECONSTRUCT_INVALID,
  DECONSTRUCT_REPORT_INVALID,
  DECONSTRUCT_SOURCE_UNAVAILABLE,
  deconstructError,
  type DeconstructErrorCode,
} from './errors.js';
export { buildAnalysisPrompt } from './prompt.js';
export {
  DECONSTRUCT_REPORT_FILE,
  MAX_SEGMENTS,
  MAX_SOURCE_CHARS,
  assertAuthorizedComments,
  buildProvidedSource,
  cacheKey,
  deconstruct,
  loadSourceFromSheet,
  painPointsFromComments,
  readDeconstructReport,
  reportPath,
} from './service.js';
export type {
  AuthorizedComment,
  DeconstructAnalysis,
  DeconstructAnalysisInput,
  DeconstructCacheStore,
  DeconstructCreditLedger,
  DeconstructEngine,
  DeconstructOptions,
  DeconstructReport,
  DeconstructResult,
  DeconstructSegment,
  DeconstructSource,
  DeconstructSourceKind,
} from './types.js';
