export {
  MATERIAL_ID_PATTERN,
  assertMaterialUsable,
  materialItemSchema,
  parseMaterialItem,
  type MaterialItem,
  type MaterialLicense,
  type MaterialSourceKind,
} from '@mediadesk/core';
export {
  MATERIALS_DISABLED_ENV,
  type AdapterCapability,
  type AdapterLicense,
  type FetchContext,
  type MaterialQuery,
  type MaterialRateLimit,
  type MaterialSourceAdapter,
  type MaterialSourceConfig,
  type MaterialDownloadOptions,
  type MaterialListFilter,
  type MaterialsAuditRecord,
  type MaterialsConfig,
  type RawMaterial,
  type SaveMaterialInput,
  type SaveMaterialResult,
  type UserExportRecord,
} from './types.js';
export {
  MATERIAL_FETCH_FAILED,
  MATERIAL_RATE_LIMITED,
  MATERIAL_SOURCE_DENIED,
  MATERIALS_DISABLED,
  MATERIAL_DOWNLOAD_DENIED,
  MATERIAL_NOT_FOUND,
  MATERIAL_STORE_INVALID,
  materialError,
  type MaterialErrorCode,
} from './errors.js';
export {
  findSourceConfig,
  isMaterialsDisabled,
  loadMaterialsSourcesFile,
  materialSourceConfigSchema,
  materialsSourcesFileSchema,
  parseMaterialsSources,
  type MaterialsSourcesFile,
} from './whitelist.js';
export {
  MaterialsRateLimiter,
  Semaphore,
  TokenBucket,
  type RateDecision,
  type RateLimitReason,
} from './rate-limit.js';
export {
  appendMaterialsAudit,
  materialsAuditPath,
  type MaterialsAuditOptions,
} from './audit.js';
export {
  MaterialsCollector,
  type CollectAuthorization,
  type CollectOptions,
  type MaterialsCollectorOptions,
} from './collector.js';
export {
  MATERIALS_ROOT,
  createMaterialId,
  ensureMaterialsSkeleton,
  materialAssetDirPath,
  materialAssetPath,
  materialCachePath,
  materialItemPath,
} from './storage.js';
export {
  MATERIAL_TTL_MS,
  MaterialsStore,
  type MaterialsStoreOptions,
  type RemoveMaterialsOptions,
} from './store.js';
export {
  parseUserExportFile,
  type UserExportRecordInput,
} from './user-export.js';
export {
  createCommercialApiSkeletonAdapter,
  createPublicApiFixtureAdapter,
  createUserExportAdapter,
  parsePublicApiFixture,
  type CommercialApiSkeletonOptions,
  type PublicApiFixture,
  type PublicApiFixtureAdapterOptions,
} from './sources/public-api-fixture.js';
export {
  createMaterialsRuntime,
  defaultMaterialsConfigPath,
  defaultPublicFixturePath,
  type MaterialsRuntime,
  type MaterialsRuntimeOptions,
} from './runtime.js';
