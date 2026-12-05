export {
  ERROR_CODES,
  MdeskError,
  isMdeskError,
  toMdeskError,
  type ErrorCode,
  type ExitCode,
  type MdeskErrorOptions,
} from './errors.js';
export {
  runDoctor,
  defaultJianyingDir,
  httpsReachability,
  isNodeVersionSupported,
  type DoctorCheck,
  type DoctorChannel,
  type DoctorResult,
  type DoctorStatus,
  type DoctorSummary,
  type ReachabilityFn,
  type RunDoctorOptions,
} from './services/doctor.js';
export { createLogger, redact, redactText, type LogLevel, type Logger, type LoggerOptions } from './logger.js';
export { err, isErr, isOk, ok, unwrap, type Result } from './result.js';
export {
  APP_DIR_NAME,
  ROOT_ENV,
  WORKSPACE_DIR_NAME,
  defaultWorkspaceRoot,
  expandHomePath,
  resolveAppStateDir,
  resolvePiAgentDir,
  resolveWorkspaceRoot,
  type ResolveAppStateOptions,
  type ResolveRootOptions,
  type ResolvedRoot,
  type RootSource,
} from './paths.js';
export * from './ids.js';
export * from './schema/index.js';
export * from './state/index.js';
export * from './fs/index.js';
export {
  createSheet,
  defaultSheetId,
  FRAMEWORK_PREFIX,
  MAX_IDEA_LENGTH,
  type CreateSheetHooks,
  type CreateSheetOptions,
  type CreateSheetResult,
} from './services/sheet.js';
export {
  initAccount,
  getAccount,
  listAccounts,
  MODE_LABELS,
  PERSONA_PLACEHOLDER,
  type AccountInitHooks,
  type AccountInitOptions,
  type AccountInitResult,
  type AccountListResult,
  type AccountMode,
  type AccountPaths,
  type AccountSummary,
} from './services/account.js';
export {
  addCorpus,
  MAX_CORPUS_BYTES,
  type CorpusAddHooks,
  type CorpusAddOptions,
  type CorpusAddResult,
  type CorpusSource,
} from './services/corpus.js';
export {
  MODEL_ROUTE_INVALID,
  parseModelRoute,
  resolveTaskRoute,
  type ParsedModelRoute,
  type ResolvedTaskRoute,
  type TaskRouteField,
} from './services/ai/model-route.js';
export {
  BUDGET_EXCEEDED,
  assertBudgetAvailable,
  budgetLedgerPath,
  classifyBudget,
  readBudgetLedger,
  recordBudgetUsage,
  type BudgetCheck,
  type BudgetCheckResult,
  type BudgetLedger,
  type BudgetOptions,
  type BudgetStatus,
  type BudgetUsageEntry,
  type BudgetUsageInput,
  type RecordBudgetUsageOptions,
  type RecordBudgetUsageResult,
} from './services/ai/budget.js';
export {
  UNTRUSTED_CONTEXT_NOTICE,
  buildTaskContext,
  renderTaskContext,
  type BuildTaskContextOptions,
  type PublicContextSnippet,
  type TaskContext,
} from './services/ai/context.js';
export {
  SYSTEM_GUARDRAILS,
  buildEnginePrompt,
  loadPromptTemplate,
  promptPath,
  type EnginePrompt,
  type PromptOptions,
} from './services/ai/prompts.js';
export {
  SCRIPT_GENERATION_FAILED,
  SCRIPT_VARIANT_FAILED,
  VARIANT_IDS,
  generateScriptVariants,
} from './services/script/generate.js';
export {
  SCRIPT_ACCOUNT_AMBIGUOUS,
  SCRIPT_DEAI_FAILED,
  SCRIPT_VARIANT_NOT_FOUND,
  selectScriptVariant,
} from './services/script/select.js';
export {
  extractNumberTokens,
  loadDeaiBlacklist,
  runDeaiStages,
  scanBlacklist,
  type DeaiBlacklist,
  type DeaiStageOptions,
  type DeaiStageResult,
} from './services/script/deai.js';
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
} from './services/script/dedup.js';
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
} from './services/script/types.js';
