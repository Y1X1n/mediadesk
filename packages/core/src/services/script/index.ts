export {
  SCRIPT_ANGLES,
  parseScriptVariant,
  scriptVariantSchema,
  type DedupReport,
  type DeaiReport,
  type ScriptAngle,
  type ScriptVariant,
  type ScriptVariantId,
} from '../../schema/script-variant.js';
export {
  extractNumberTokens,
  loadDeaiBlacklist,
  runDeaiStages,
  scanBlacklist,
  type DeaiBlacklist,
  type DeaiStageOptions,
  type DeaiStageResult,
} from './deai.js';
export {
  DEDUP_THRESHOLD,
  SCRIPT_DEDUP_FAILED,
  assertDedupReport,
  charNgrams,
  evaluateDedup,
  findRecentMatrixGroupScripts,
  jaccardSimilarity,
  type DedupCandidate,
  type DedupAuditOptions,
  type EvaluateDedupOptions,
  type EvaluateDedupResult,
} from './dedup.js';
export {
  SCRIPT_GENERATION_FAILED,
  SCRIPT_VARIANT_FAILED,
  VARIANT_IDS,
  generateScriptVariants,
} from './generate.js';
export {
  SCRIPT_ACCOUNT_AMBIGUOUS,
  SCRIPT_DEAI_FAILED,
  SCRIPT_VARIANT_NOT_FOUND,
  selectScriptVariant,
} from './select.js';
export type {
  DedupRewriteInput,
  DeaiQaInput,
  GenerateScriptVariantsOptions,
  GenerateScriptVariantsResult,
  GeneratedScript,
  ScriptBudgetOptions,
  ScriptGenerateInput,
  ScriptGenerationEngine,
  ScriptVariantArtifact,
  ScriptVariantFailure,
  SelectScriptOptions,
  SelectScriptResult,
} from './types.js';