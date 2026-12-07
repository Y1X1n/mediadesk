import type { AccountMode, SheetStatus } from '@mediadesk/core';

export type DisplaySheetStatus = SheetStatus | 'invalid';

export interface UiError {
  code: string;
  message: string;
  remediation?: string | undefined;
  /** 结构化上下文（如事实复核 changes）；不保证存在。 */
  details?: unknown;
}

export type UiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: UiError };

export interface AppInfoDto {
  version: string;
  root: string;
  offline: true;
  fixture: boolean;
  /** v3.0 能力开关：默认关闭，UI 据此隐藏视频/剪映入口并标注禁用。 */
  capabilities: {
    videoRender: boolean;
    jianyingExport: boolean;
  };
}

export interface OnboardingStepDto {
  key: 'root' | 'account' | 'providers' | 'asr' | 'consent' | 'compliance';
  label: string;
  done: boolean;
  required: boolean;
}

export interface OnboardingStateDto {
  root: string | null;
  accountId: string | null;
  providersConfigured: boolean;
  asrMode: 'cloud' | 'local' | null;
  cloudConsent: boolean;
  complianceAccepted: boolean;
  skipped: boolean;
  completedAt: string | null;
}

export interface OnboardingDto {
  state: OnboardingStateDto;
  steps: OnboardingStepDto[];
  complete: boolean;
  needsConsent: boolean;
}

export interface OnboardingUpdateInput {
  root?: string | null;
  accountId?: string | null;
  providersConfigured?: boolean;
  asrMode?: 'cloud' | 'local' | null;
  cloudConsent?: boolean;
  complianceAccepted?: boolean;
  skipped?: boolean;
}

export interface SecureStatusDto {
  available: boolean;
  backend: 'safeStorage' | 'basic_text' | 'unavailable';
  insecure: boolean;
  warning: string | null;
  entries: string[];
}

export interface AboutDto {
  name: string;
  version: string;
  licenses: Array<{ component: string; license: string; note: string }>;
  /** License 占位状态文案（本版本不实现订阅/支付/联网校验）。 */
  licenseLabel: string;
}

export interface DiagnosticsResultDto {
  file: string;
  bytes: number;
}

export interface DiagnosticsBundleDto {
  dir: string;
  files: Array<{ file: string; sha256: string; bytes: number }>;
}

export interface CrashSummaryDto {
  at: string;
  kind: string;
  message: string;
  /** 崩溃日志文件名（供确认关闭时回传）。 */
  fileName: string;
  /** 上次异常退出，任务已恢复/需重试。 */
  hint: string;
}

export interface RecoverySummaryDto {
  failedFromRunning: number;
  queuedKept: number;
  at: string;
}

export interface LogFileDto {
  name: string;
  bytes: number;
  mtime: string;
}

export interface AccountDto {
  id: string;
  displayName: string;
  mode: AccountMode | null;
  modeLabel: string | null;
  sheetCount: number;
  invalidCount: number;
  valid: boolean;
  errors: string[];
}

export interface AccountsDto {
  accounts: AccountDto[];
}

export interface SheetSummaryDto {
  sheetId: string;
  status: DisplaySheetStatus;
  coreStoryExcerpt: string;
  updatedAt: string;
  valid: boolean;
  awaitingConfirmation: boolean;
  error?: string | null;
}

export interface SheetsDto {
  sheets: SheetSummaryDto[];
}

export interface SheetStepDto {
  step: 1 | 2 | 3 | 4 | 5 | 6;
  label: string;
  state: 'done' | 'current' | 'pending';
  detail: string;
}

export interface SheetArtifactDto {
  label: string;
  path: string | null;
  exists: boolean;
}

export interface SheetIssueDto {
  code: string;
  path?: string | undefined;
  message: string;
}

export interface SheetDetailDto {
  sheetId: string;
  accountId: string;
  status: DisplaySheetStatus;
  createdAt: string;
  updatedAt: string;
  goalType: string | null;
  coreStory: string;
  frameworkRef: string | null;
  awaitingConfirmation: boolean;
  /** 字幕/逐字稿时间轴来源（有 asr.json 时）；估算时 UI 需标注。 */
  timingMode: 'exact' | 'estimated' | null;
  steps: SheetStepDto[];
}

export interface ScriptVariantSummaryDto {
  variantId: 'v1' | 'v2' | 'v3';
  angle: string;
  title: string;
  hook: string;
  bodyExcerpt: string;
  cta: string;
  deaiPassed: boolean;
  dedupMaxSimilarity: number | null;
}

export interface SheetReadDto {
  sheet: SheetDetailDto;
  artifacts: SheetArtifactDto[];
  generatedImages: SheetGeneratedImageDto[];
  issues: SheetIssueDto[];
  variants: ScriptVariantSummaryDto[];
}

export interface SheetGeneratedImageDto {
  id: string;
  role: 'cover' | 'broll';
  cue: string | null;
  path: string;
  exists: boolean;
}

export interface ArtifactPreviewDto {
  kind: 'text' | 'image';
  content: string;
  mimeType?: string;
  truncated: boolean;
}

export interface DeliveryFileDto {
  label: string;
  path: string | null;
  exists: boolean;
  source?: 'script_version' | 'file' | 'missing';
}

export interface DeliveryFactDto {
  evidenceId: string;
  sourceKind: 'own_media' | 'reference' | null;
  sourceId: string | null;
  startMs: number | null;
  endMs: number | null;
  quote: string | null;
  shotNote: string | null;
  locatorKind: 'manual' | 'transcript' | 'estimated' | null;
  estimated: boolean;
  available: boolean;
  reason: 'ok' | 'evidence_missing' | 'reference_unavailable' | 'media_missing' | null;
  sourceDescription: {
    title: string | null;
    author: string | null;
    source: string | null;
    observedAt: string | null;
    canonicalUrl: string | null;
    localAssetPath: string | null;
  } | null;
  rebindPath: string | null;
  /** 不可用中文说明（含保留来源/重新绑定路径），available=true 时为 null。 */
  unavailableReason: string | null;
}

export interface PendingShotDto {
  kind: 'missing_shot' | 'missing_fact' | 'missing_time';
  note: string;
  from: 'proposal' | 'decision';
  decisionId: string | null;
}

export interface DeliveryReferenceDto {
  referenceId: string;
  description: {
    title: string | null;
    author: string | null;
    source: string | null;
    observedAt: string | null;
    canonicalUrl: string | null;
    localAssetPath: string | null;
  } | null;
  available: boolean;
}

export interface DeliveryBasisDto {
  proposalId: string | null;
  decisionId: string | null;
  angleIds: string[];
  referenceIds: string[];
  references: DeliveryReferenceDto[];
  decisions: Array<{
    decisionId: string;
    outcome: 'approve' | 'needs_evidence' | 'reject';
    reason: string;
    confirmedFacts: string[];
    decidedAt: string;
  }>;
}

export interface SheetDeliveryDto {
  accountId: string;
  sheetId: string;
  status: string;
  coreStory: string;
  files: {
    finalScript: DeliveryFileDto;
    teleprompter: DeliveryFileDto;
    shotList: DeliveryFileDto;
  };
  /** 定稿/提词稿正文（缺失为 null）。 */
  finalScriptText: string | null;
  teleprompterText: string | null;
  pendingShots: PendingShotDto[];
  facts: DeliveryFactDto[];
  basis: DeliveryBasisDto;
  notes: string[];
}

export type TaskType =
  | 'sheet_new'
  | 'script_generate'
  | 'sheet_select'
  | 'prep_generate'
  | 'deconstruct';
export type TaskStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface TaskLogDto {
  ts: string;
  level: 'info' | 'warn' | 'error';
  event: string;
  message: string;
}

export interface TaskDto {
  taskId: string;
  type: TaskType;
  status: TaskStatus;
  progress: number;
  attempts: number;
  maxRetries: number;
  accountId: string | null;
  sheetId: string | null;
  result: Record<string, unknown> | null;
  lastError: UiError | null;
  logs: TaskLogDto[];
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface TasksDto {
  tasks: TaskDto[];
  /** 最近一次启动恢复统计（running→failed / queued 保留）。 */
  recovery: RecoverySummaryDto | null;
}

export interface CreateSheetTaskInput {
  accountId: string;
  idea: string;
  goal: 'traffic' | 'persona' | 'conversion';
  framework?: string | undefined;
  corpusIds?: string[] | undefined;
}

export interface ScriptTaskInput {
  accountId: string;
  sheetId: string;
  /** 显式离线演示（fixture）；缺省走真实模型 providers.json。 */
  offline?: boolean | undefined;
}

export interface ScriptVersionDto {
  versionId: string;
  origin: 'model' | 'human';
  author: string;
  contentRef: string;
  factRefs: string[];
  revision: number;
  finalized: boolean;
  parentVersionId: string | null;
  createdAt: string;
}

export interface ScriptVersionListDto {
  revision: number;
  selectedVersionId: string | null;
  finalized: boolean;
  versions: ScriptVersionDto[];
}

export interface ScriptVersionRecordResultDto {
  dropped: boolean;
  reason: string | null;
  version: ScriptVersionDto;
  factChanges: Array<{ fact: string; missing_numbers: string[] }>;
  revision: number;
}

export interface ScriptVersionSelectResultDto {
  version: ScriptVersionDto;
  factChanges: Array<{ fact: string; missing_numbers: string[] }>;
  revision: number;
}

export interface SelectScriptTaskInput extends ScriptTaskInput {
  variantId: 'v1' | 'v2' | 'v3';
}

export interface TaskFilterInput {
  status?: TaskStatus | undefined;
  type?: TaskType | undefined;
}

export interface TaskExportDto {
  format: 'csv' | 'json';
  content: string;
}

export interface AgentToolSummaryDto {
  name: string;
  calls: number;
  lastStatus: TaskStatus | null;
}

export interface AgentInfoDto {
  status: 'configured' | 'unconfigured' | 'error';
  model: string | null;
  channel: string | null;
  session: 'idle';
  tools: AgentToolSummaryDto[];
  budget: {
    limitCny: number | null;
    spentCny: number | null;
    source: 'providers' | 'none';
  };
  error: UiError | null;
}

export type RadarSourceKind =
  | 'youtube'
  | 'github'
  | 'rss'
  | 'user_import'
  | 'commercial_api';
export type RadarLicense =
  | 'public_domain'
  | 'licensed_api'
  | 'user_owned'
  | 'user_authorized'
  | 'unknown';
export type RadarForm = 'video' | 'article' | 'repository' | 'post';
export type RadarSort =
  | 'imported_at_desc'
  | 'published_at_desc'
  | 'likes_desc'
  | 'followers_desc'
  | 'like_fan_ratio_desc';

export interface RadarSourceStatusDto {
  id: string;
  sourceKind: RadarSourceKind;
  enabled: boolean;
  license: RadarLicense;
  requiresUserKey: boolean;
  status: 'ready' | 'disabled' | 'commercial_disabled' | 'needs_key';
  note: string | null;
}

export interface RadarConfigDto {
  enabled: boolean;
  lowFanThreshold: number;
  sources: RadarSourceStatusDto[];
  error: UiError | null;
}

export interface RadarItemDto {
  radarItemId: string;
  source: string;
  sourceKind: RadarSourceKind;
  form: RadarForm | null;
  url: string;
  author: string;
  title: string;
  excerpt: string;
  followers: number | null;
  /** 粉丝未知（null ≠ 0）；依赖粉丝的筛选会排除该条。 */
  fansUnknown: boolean;
  likes: number | null;
  saves: number | null;
  plays: number | null;
  likeFanRatio: number | null;
  publishedAt: string | null;
  importedAt: string;
  license: RadarLicense;
  status: 'new' | 'shortlisted' | 'discarded' | 'archived';
  accountId: string | null;
}

export interface RadarSearchDto {
  items: RadarItemDto[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  emptyReason: string | null;
  todayCount: number;
  lowFanThreshold: number;
}

export interface RadarTopicDto {
  topicId: string;
  radarItemId: string;
  accountId: string;
  title: string;
  url: string;
  note: string;
  createdAt: string;
}

export interface RadarFilterInput {
  keyword?: string | undefined;
  source?: string | undefined;
  sourceKind?: RadarSourceKind | undefined;
  form?: RadarForm | undefined;
  publishedFrom?: string | undefined;
  publishedTo?: string | undefined;
  lowFanOnly?: boolean | undefined;
  lowFanThreshold?: number | undefined;
  sort?: RadarSort | undefined;
  page?: number | undefined;
  pageSize?: number | undefined;
  todayOnly?: boolean | undefined;
}

export interface RadarImportRowErrorDto {
  line: number;
  reason: string;
}

export interface RadarImportResultDto {
  added: number;
  updated: number;
  duplicate: number;
  failed: RadarImportRowErrorDto[];
  total: number;
  batchId: string;
}

export interface RadarCsvDto {
  filename: string;
  content: string;
  /** 实际导出行数（单次上限 100）。 */
  rows: number;
  /** 命中总数；大于 rows 时表示被截断。 */
  total: number;
  truncated: boolean;
}

export type RewriteStyle = 'oral' | 'insight' | 'story';
export type RewriteRiskCategory = 'violation' | 'superlative' | 'diversion' | 'rate_limit' | 'duplicate';

export interface RewriteSixPointDto {
  hook: string;
  pain: string;
  solution: string;
  evidence: string;
  turn: string;
  action: string;
}

export interface RewriteVariantDto {
  style: RewriteStyle;
  styleLabel: string;
  sixPoint: RewriteSixPointDto;
  bodyMarkdown: string;
  estimatedDurationSec: number;
  deaiPassed: boolean;
  dedupMaxSimilarity: number;
}

export interface RewriteRiskDto {
  category: RewriteRiskCategory;
  severity: 'high' | 'medium' | 'low';
  excerpt: string;
  suggestion: string;
}

export interface RewriteReviewDto {
  passed: boolean;
  risks: RewriteRiskDto[];
  disclaimer: string;
  modelReviewed: boolean;
  checkedAt: string;
}

export interface RewriteScoreItemDto {
  key: 'hook' | 'resonance' | 'speakability' | 'structure';
  score: number;
  reason: string;
}

export interface RewriteScoreDto {
  total: number;
  items: RewriteScoreItemDto[];
  disclaimer: string;
}

export type DeconstructVariantStyle = 'oral' | 'insight' | 'story';

export interface DeconstructVariantDto {
  variantId: 'v1' | 'v2' | 'v3';
  style: DeconstructVariantStyle;
  title: string;
  hook: string;
  bodyMarkdown: string;
  cta: string;
  estimatedDurationSec: number;
  deaiPassed: boolean;
}

export interface DeconstructScoreItemDto {
  key: 'hook' | 'structure' | 'reuse' | 'speakability';
  score: number;
  reason: string;
}

export interface RewriteScoreDto {
  total: number;
  items: RewriteScoreItemDto[];
  disclaimer: string;
}

export interface RewriteTitleDto {
  title: string;
  style: 'curiosity' | 'result' | 'conflict' | 'howto' | 'question' | 'list';
}

export interface RewriteTopicDto {
  topic: string;
}

export interface RewriteCreditEntryDto {
  transactionId: string;
  type: 'grant' | 'reserve' | 'refund' | 'consume';
  units: number;
  balanceAfter: number;
  note: string;
  createdAt: string;
}

export interface RewriteCreditsDto {
  balance: number;
  cacheHit: boolean;
  disclaimer: string;
  recent: RewriteCreditEntryDto[];
}

export interface RewriteReportDto {
  accountId: string;
  sheetId: string;
  sourceKind: 'sheet' | 'authorized_text';
  commentsUsed: number;
  sixPoint: RewriteSixPointDto;
  variants: RewriteVariantDto[];
  review: RewriteReviewDto;
  score: RewriteScoreDto;
  titles: RewriteTitleDto[];
  topics: RewriteTopicDto[];
  cacheHit: boolean;
  createdAt: string;
  credits: RewriteCreditsDto;
}

export interface RewriteCommentInput {
  id: string;
  text: string;
  source: 'official_api' | 'user_export';
  authorized: true;
}

export interface RewriteRunInput {
  accountId: string;
  sheetId: string;
  sourceText?: string | undefined;
  comments?: RewriteCommentInput[] | undefined;
}

export interface RewriteFinalizeInput {
  accountId: string;
  sheetId: string;
  style: RewriteStyle;
  titleIndex?: number | undefined;
  /** 覆盖已推进的定稿（默认拒绝）。 */
  force?: boolean | undefined;
}

export interface RewriteFinalizeResultDto {
  accountId: string;
  sheetId: string;
  style: RewriteStyle;
  title: string;
  scriptFinalPath: string;
  status: string;
}

export interface RewriteDeconstructSourceDto {
  text: string;
  comments: RewriteCommentInput[];
}

export interface DeconstructScoreDto {
  total: number;
  items: DeconstructScoreItemDto[];
  disclaimer: string;
}

export interface DeconstructVariantFailureDto {
  variantId: 'v1' | 'v2' | 'v3';
  style: DeconstructVariantStyle;
  code: string;
  message: string;
}

export interface DeconstructHookDto {
  text: string;
  start_ms: number;
  end_ms: number;
  why: string;
}

export interface DeconstructStructureDto {
  role: string;
  start_ms: number;
  end_ms: number;
  summary: string;
  quote: string;
  /** 时间轴估算时该镜头建议按估算切分（UI 需标注）。 */
  estimated?: boolean;
}

export interface DeconstructEmotionTurnDto {
  at_ms: number;
  emotion: string;
  reason: string;
  quote: string;
}

export interface DeconstructPainPointDto {
  text: string;
  count: number;
  comment_ids: string[];
}

export interface DeconstructReportDto {
  accountId: string;
  sheetId: string;
  sourceKind: string;
  durationMs: number;
  /** 时间轴来源：exact / estimated（估算时间不得当作精确时间）。 */
  timingMode: 'exact' | 'estimated';
  transcriptChars: number;
  segments: number;
  hook: DeconstructHookDto;
  structure: DeconstructStructureDto[];
  emotionTurns: DeconstructEmotionTurnDto[];
  conversion: { cta: string | null; design: string };
  commentsUsed: number;
  painPoints: DeconstructPainPointDto[];
  reuseSuggestions: string[];
  variants: DeconstructVariantDto[];
  variantFailures: DeconstructVariantFailureDto[];
  score: DeconstructScoreDto | null;
  cacheHit: boolean;
  cacheExpiresAt: string | null;
  disclaimer: string;
  createdAt: string;
  reportFile: string;
}

export interface DeconstructRunInput {
  accountId: string;
  sheetId: string;
}

export interface DeconstructCreateSheetInput {
  accountId: string;
  sheetId: string;
  goal: 'traffic' | 'persona' | 'conversion';
}

export interface DeconstructCreateSheetResult {
  sheetId: string;
  accountId: string;
}

export interface ConnectorCapabilityFlagsDto {
  publish: 'official_api' | 'export_package' | 'none';
  metrics: boolean;
  requires_qualification: boolean;
  requires_oauth: boolean;
  export_only: boolean;
}

export interface ConnectorAccountDto {
  platformAccountId: string;
  platform: string;
  displayName: string;
  authKind: string;
  credentialRef: string | null;
  externalId: string | null;
  status: string;
  capabilities: ConnectorCapabilityFlagsDto;
  accountId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConnectorVerifyResultDto {
  account: ConnectorAccountDto;
}

export type WechatCredentialState =
  | 'connected'
  | 'expired'
  | 'unverified'
  | 'manual'
  | 'disabled'
  | 'missing';

export interface PublishCapabilityDto {
  platform: string;
  label: string;
  publish: 'official_api' | 'export_package' | 'none';
  metrics: boolean;
  requiresQualification: boolean;
  requiresOauth: boolean;
  exportOnly: boolean;
  canDirectPublish: boolean;
  titleLimit: number;
  requirements: string[];
  unavailableReason: string | null;
}

export interface PublishTaskSummaryDto {
  taskId: string;
  platform: string;
  label: string;
  title: string;
  status: string;
  adapter: 'official_api' | 'export_package' | 'none';
  exportOnly: boolean;
  canDirectPublish: boolean;
  titleLimit: number;
  scheduledAt: string;
  attempts: number;
  maxAttempts: number;
  error: string | null;
  exportReady: boolean;
  exportDir: string | null;
  exportChecksum: string | null;
  manualCompleted: boolean;
  manualCompletedAt: string | null;
}

export interface PublishExportDto {
  taskId: string;
  exportDir: string;
  relativeDir: string;
  files: string[];
  checksum: string;
  reused: boolean;
}

export interface PublishManualCompleteDto {
  taskId: string;
  completed: true;
  completedAt: string;
  duplicate: boolean;
}

export interface WechatCredentialStatusDto {
  configured: boolean;
  platformAccountId: string | null;
  displayName: string | null;
  status: WechatCredentialState;
  missing: Array<'app_id' | 'app_secret'>;
  message: string;
}

export interface WechatArticlePreviewDto {
  accountId: string;
  sheetId: string;
  articleId: string;
  title: string;
  author: string;
  digest: string;
  theme: string;
  themeLabel: string;
  html: string;
  coverSvg: string;
  coverWidth: number;
  coverHeight: number;
  coverRatio: number;
  titleCandidates: string[];
  images: { total: number; local: number; external: number };
  status: 'draft' | 'ready' | 'exported';
  draftMediaId: string | null;
  coverMediaId: string | null;
  publishId: string | null;
  readbackUrl: string | null;
  /** 最近一次失败原因（如 40164），用于展示降级与重试。 */
  lastError: string | null;
}

export type WechatPublishStepDto =
  | 'read'
  | 'upload_image'
  | 'upload_cover'
  | 'draft'
  | 'publish'
  | 'readback'
  | 'done';

export interface WechatPublishProgressDto {
  accountId: string;
  sheetId: string;
  step: WechatPublishStepDto;
  label: string;
  index?: number | undefined;
  total?: number | undefined;
}

export interface WechatThemePreviewDto {
  theme: string;
  label: string;
  html: string;
}

export interface WechatGenerateInput {
  accountId: string;
  sheetId: string;
  source: string;
  title: string;
  author: string;
  digest: string;
  theme: string;
  humanize?: boolean | undefined;
}

export interface WechatGenerateResultDto {
  articleId: string;
  articlePath: string;
  title: string;
  theme: string;
  titles: string[];
  images: number;
  cover: { width: number; height: number; ratio: number };
  warnings: string[];
  themes: WechatThemePreviewDto[];
}

export interface WechatExportResultDto {
  exportDir: string;
  zipPath: string;
  files: string[];
}

export interface WechatReadbackDto {
  publishId: string;
  status: number;
  statusLabel: string;
  articleUrl: string | null;
  failReason: string | null;
}

export interface WechatPublishInput {
  accountId: string;
  sheetId: string;
  action: 'draft' | 'publish';
}

export interface WechatPublishResultDto {
  articleId: string;
  draftMediaId: string | null;
  coverMediaId: string | null;
  publishId: string | null;
  status: 'draft' | 'ready';
  readback: { status: number; statusLabel: string; articleUrl: string | null } | null;
  images: { uploaded: number; total: number; external: number };
  coverUploaded: boolean;
  draftPushed: boolean;
  published: boolean;
  /** 命中已有发布记录（重复点击/已发布）时为 true。 */
  alreadySubmitted: boolean;
  articlePath: string;
}

export interface TrendPointDto {
  date: string;
  followers: number | null;
  reads: number | null;
  plays: number | null;
  dailyNew: number | null;
}

export interface PlatformSummaryDto {
  platform: string;
  platformAccountId: string;
  displayName: string;
  followers: number | null;
  reads: number | null;
  plays: number | null;
  dailyNew: number | null;
  lastObservedAt: string | null;
  followersShare: number | null;
  syncStatus: 'synced' | 'not_connected' | 'expired';
}

export interface DataCenterWorkDto {
  workId: string;
  platform: string;
  title: string | null;
  url: string | null;
  reads: number | null;
  likes: number | null;
  plays: number | null;
}

export interface DataCenterSummaryDto {
  accountId: string;
  windowDays: 7 | 14;
  totals: {
    followers: number | null;
    reads: number | null;
    plays: number | null;
    dailyNew: number | null;
  };
  trend: TrendPointDto[];
  platforms: PlatformSummaryDto[];
  works: DataCenterWorkDto[];
  sync: { connected: number; missing: number; lastSyncedAt: string | null };
}

export interface MetricsImportInput {
  accountId: string;
  content: string;
}

export interface MetricsImportResultDto {
  added: number;
  updated: number;
  duplicate: number;
  keptExisting: number;
  failed: Array<{ line: number; reason: string }>;
  total: number;
}

export interface ConnectorConnectInput {
  platform: string;
  displayName: string;
  authKind: string;
  accountId?: string | undefined;
  externalId?: string | undefined;
  fields?: Record<string, string> | undefined;
  envKeys?: string[] | undefined;
}

export interface AngleDto {
  angleId: string;
  accountId: string;
  referenceId: string;
  statement: string;
  audience: string;
  locator: { kind: 'time' | 'sentence' | 'manual'; startMs?: number | undefined; endMs?: number | undefined; quote?: string | undefined };
  limitations: string | null;
  rationale: string;
  createdBy: string;
}

export interface AngleCandidateDto {
  statement: string;
  audience: string;
  locator: { kind: 'time' | 'sentence' | 'manual'; startMs?: number | undefined; endMs?: number | undefined; quote?: string | undefined };
  limitations: string | null;
  rationale: string;
}

export interface AngleExtractResultDto {
  referenceId: string;
  candidates: AngleCandidateDto[];
  /** 定位无法解析到来源段落、被丢弃的候选（不编造；UI 需提示）。 */
  dropped: Array<{ statement: string; reason: string }>;
}

export interface DiscussionFindingDto {
  kind: string;
  verdict: 'ok' | 'mismatch' | 'missing_evidence' | null;
  detail: string;
  basis: string;
  locator: { sourceKind: string; sourceId: string; startMs: number; endMs: number } | null;
}

export interface DiscussionProposalDto {
  proposalId: string;
  title: string;
  audienceReason: string;
  status: string;
  angleIds: string[];
  referenceIds: string[];
  evidence: Array<{
    evidenceId: string;
    sourceKind: 'own_media' | 'reference';
    sourceId: string;
    quote: string | null;
    shotNote: string | null;
    speaker: string | null;
    actionObject: string | null;
    startMs: number;
    endMs: number;
    locatorKind: 'manual' | 'transcript' | 'estimated';
  }>;
  basis: string[];
  verify: DiscussionFindingDto[];
  review: Array<{ kind: string; detail: string; basis: string }>;
  gaps: Array<{ kind: string; note: string }>;
  /** 反对意见（保留，不因状态丢弃）。 */
  objections: Array<{ by: string; reason: string; at: string }>;
}

export interface DiscussionRoundDto {
  roundId: string;
  tasks: Array<{ kind: string; status: string; outputRef: string | null }>;
  proposals: DiscussionProposalDto[];
  emptyReason: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export type DecisionOutcomeDto = 'approve' | 'needs_evidence' | 'reject';

export interface ProposalSummaryDto {
  proposalId: string;
  accountId: string;
  title: string;
  audienceReason: string;
  status: string;
  goal: 'traffic' | 'persona' | 'conversion';
  angleIds: string[];
  referenceIds: string[];
  evidenceIds: string[];
  objections: Array<{ by: string; reason: string; at: string }>;
  gaps: Array<{ kind: string; note: string }>;
  decisionId: string | null;
  sheetId: string | null;
  updatedAt: string;
}

export interface DecisionDto {
  decisionId: string;
  proposalId: string;
  decidedBy: string;
  outcome: DecisionOutcomeDto;
  reason: string;
  confirmedFacts: string[];
  objectionsKept: Array<{ by: string; reason: string }>;
  reshootList: Array<{ kind: string; note: string }>;
  decidedAt: string;
}

export interface DecisionHistoryDto {
  proposalId: string;
  decisions: DecisionDto[];
}

export interface DiscussionRunInput {
  accountId: string;
  goal: 'traffic' | 'persona' | 'conversion';
  angleIds: string[];
  referenceIds: string[];
  ownMedia: Array<{
    mediaId: string;
    startMs: number;
    endMs: number;
    text?: string | undefined;
    shotNote?: string | undefined;
    speaker?: string | undefined;
    actionObject?: string | undefined;
  }>;
  referenceSegments?:
    | Array<{
        referenceId: string;
        segments: Array<{ start_ms: number; end_ms: number; text: string; speaker?: string | undefined }>;
      }>
    | undefined;
}

export interface MediaDeskApi {
  files: {
    /** 仅用于把用户显式选择的文件转成绝对路径（Electron webUtils.getPathForFile）。 */
    pathForFile(file: File): string | null;
  };
  app: {
    info(): Promise<UiResult<AppInfoDto>>;
  };
  connectors: {
    list(input?: { accountId?: string | undefined }): Promise<UiResult<{ accounts: ConnectorAccountDto[] }>>;
    connect(input: ConnectorConnectInput): Promise<UiResult<ConnectorAccountDto>>;
    verify(input: {
      platformAccountId: string;
      accountId?: string | undefined;
    }): Promise<UiResult<ConnectorVerifyResultDto>>;
    disconnect(input: { platformAccountId: string }): Promise<UiResult<ConnectorAccountDto>>;
  };
  dataCenter: {
    summary(input: { accountId: string; windowDays: 7 | 14 }): Promise<UiResult<DataCenterSummaryDto>>;
    importMetrics(input: MetricsImportInput): Promise<UiResult<MetricsImportResultDto>>;
  };
  accounts: {
    list(): Promise<UiResult<AccountsDto>>;
    /** 创建首个账号（引导向导）；已存在返回 MD_ACC_EXISTS（退出 4），不覆盖。 */
    create(input: {
      id: string;
      mode: 1 | 2 | 3;
      name?: string | undefined;
      role?: string | undefined;
      audience?: string | undefined;
    }): Promise<UiResult<{ accountId: string; mode: number }>>;
  };
  sheets: {
    list(input: { accountId: string }): Promise<UiResult<SheetsDto>>;
  };
  sheet: {
    read(input: { accountId: string; sheetId: string }): Promise<UiResult<SheetReadDto>>;
    artifactPreview(input: {
      accountId: string;
      sheetId: string;
      path: string;
    }): Promise<UiResult<ArtifactPreviewDto>>;
    delivery(input: { accountId: string; sheetId: string }): Promise<UiResult<SheetDeliveryDto>>;
  };
  tasks: {
    list(input?: TaskFilterInput): Promise<UiResult<TasksDto>>;
    get(input: { taskId: string }): Promise<UiResult<TaskDto>>;
    createSheet(input: CreateSheetTaskInput): Promise<UiResult<TaskDto>>;
    generateScript(input: ScriptTaskInput): Promise<UiResult<TaskDto>>;
    selectScript(input: SelectScriptTaskInput): Promise<UiResult<TaskDto>>;
    generatePrep(input: ScriptTaskInput): Promise<UiResult<TaskDto>>;
    cancel(input: { taskId: string }): Promise<UiResult<TaskDto>>;
    retry(input: { taskId: string }): Promise<UiResult<TaskDto>>;
    export(input: { format: 'csv' | 'json'; taskId?: string }): Promise<UiResult<TaskExportDto>>;
    onEvent(listener: (task: TaskDto) => void): () => void;
  };
  agent: {
    info(): Promise<UiResult<AgentInfoDto>>;
  };
  clipboard: {
    write(input: { text: string }): Promise<UiResult<{ copied: true }>>;
  };
  onboarding: {
    get(): Promise<UiResult<OnboardingDto>>;
    update(input: OnboardingUpdateInput): Promise<UiResult<OnboardingDto>>;
  };
  secure: {
    status(): Promise<UiResult<SecureStatusDto>>;
    set(input: { name: string; value: string }): Promise<UiResult<SecureStatusDto>>;
    remove(input: { name: string }): Promise<UiResult<SecureStatusDto>>;
  };
  providers: {
    /** 模型配置是否已存在（供引导页提示「还需初始化模型配置」）。 */
    status(): Promise<UiResult<{ configured: boolean }>>;
    /** 一键初始化：config/providers.json 不存在时写入最小模板（已存在不覆盖）。 */
    bootstrap(): Promise<UiResult<{ path: string; created: boolean; configured: true }>>;
  };
  publish: {
    capabilities(): Promise<UiResult<{ capabilities: PublishCapabilityDto[] }>>;
    list(): Promise<UiResult<{ tasks: PublishTaskSummaryDto[] }>>;
    export(input: { taskId: string }): Promise<UiResult<PublishExportDto>>;
    manualComplete(input: { taskId: string; note?: string | undefined }): Promise<UiResult<PublishManualCompleteDto>>;
    exportText(input: {
      taskId: string;
    }): Promise<UiResult<{ title: string; description: string } | null>>;
    reveal(input: { taskId: string }): Promise<UiResult<{ opened: boolean }>>;
  };
  wechat: {
    status(input: { accountId: string }): Promise<UiResult<WechatCredentialStatusDto>>;
    read(input: { accountId: string; sheetId: string }): Promise<UiResult<WechatArticlePreviewDto>>;
    generate(input: WechatGenerateInput): Promise<UiResult<WechatGenerateResultDto>>;
    titleCandidates(input: { accountId: string; sheetId: string }): Promise<UiResult<{ titles: string[] }>>;
    cover(input: {
      accountId: string;
      sheetId: string;
    }): Promise<UiResult<{ svg: string; width: number; height: number; ratio: number }>>;
    export(input: { accountId: string; sheetId: string }): Promise<UiResult<WechatExportResultDto>>;
    readback(input: { accountId: string; sheetId: string }): Promise<UiResult<WechatReadbackDto>>;
    publish(input: WechatPublishInput): Promise<UiResult<WechatPublishResultDto>>;
    onProgress(listener: (event: WechatPublishProgressDto) => void): () => void;
  };
  diagnostics: {
    export(): Promise<UiResult<DiagnosticsResultDto>>;
    bundle(): Promise<UiResult<DiagnosticsBundleDto>>;
  };
  logs: {
    list(): Promise<UiResult<{ files: LogFileDto[] }>>;
    clean(): Promise<UiResult<{ removed: string[]; kept: number }>>;
  };
  recovery: {
    /** 最近一次未确认的崩溃记录（无则 null）。 */
    crash(): Promise<UiResult<CrashSummaryDto | null>>;
    /** 确认关闭崩溃提示（写 .crash-ack.json，之后不再返回该条）。 */
    ackCrash(input: { fileName: string }): Promise<UiResult<{ fileName: string }>>;
  };
  about(): Promise<UiResult<AboutDto>>;
  rewrite: {
    read(input: { accountId: string; sheetId: string }): Promise<UiResult<RewriteReportDto>>;
    run(input: RewriteRunInput): Promise<UiResult<RewriteReportDto>>;
    finalize(input: RewriteFinalizeInput): Promise<UiResult<RewriteFinalizeResultDto>>;
    deconstructSource(input: {
      accountId: string;
      sheetId: string;
    }): Promise<UiResult<RewriteDeconstructSourceDto>>;
  };
  deconstruct: {
    read(input: DeconstructRunInput): Promise<UiResult<DeconstructReportDto>>;
    run(input: DeconstructRunInput): Promise<UiResult<DeconstructReportDto>>;
    createSheet(input: DeconstructCreateSheetInput): Promise<UiResult<DeconstructCreateSheetResult>>;
  };
  director: {
    extractAngles(input: {
      accountId: string;
      referenceId: string;
      segments?:
        | Array<{ start_ms: number; end_ms: number; text: string; speaker?: string | undefined }>
        | undefined;
    }): Promise<UiResult<AngleExtractResultDto>>;
    /** F02：从拆解报告段落提取角度（来源作品需已存在）。 */
    extractAnglesFromReport(input: {
      accountId: string;
      referenceId: string;
      sheetId: string;
    }): Promise<UiResult<AngleExtractResultDto>>;
    /** F02：把拆解报告留作参考（幂等），返回 referenceId。 */
    keepReportReference(input: { accountId: string; sheetId: string }): Promise<UiResult<{ referenceId: string }>>;
    saveAngle(input: {
      accountId: string;
      referenceId: string;
      statement: string;
      audience: string;
      locator: AngleCandidateDto['locator'];
      limitations?: string | undefined;
      rationale: string;
      createdBy: string;
    }): Promise<UiResult<AngleDto>>;
    listAngles(input: { accountId: string }): Promise<UiResult<{ angles: AngleDto[] }>>;
    runDiscussion(input: DiscussionRunInput): Promise<UiResult<DiscussionRoundDto>>;
    keepReference(input: { accountId: string; radarItemId: string }): Promise<UiResult<{ referenceId: string }>>;
    /** F04 裁决面板：本账号提案列表（跨账号隔离）。 */
    listProposals(input: { accountId: string }): Promise<UiResult<{ proposals: ProposalSummaryDto[] }>>;
    /** F04 裁决历史（append-only）。 */
    decisionHistory(input: {
      accountId: string;
      proposalId: string;
    }): Promise<UiResult<DecisionHistoryDto>>;
    /** F04 人工裁决：主编执行 approve/needs_evidence/reject。 */
    decide(input: {
      accountId: string;
      proposalId: string;
      decidedBy: string;
      outcome: DecisionOutcomeDto;
      reason: string;
      confirmedFacts?: string[] | undefined;
      reshootList?: Array<{ kind: 'missing_shot' | 'missing_fact' | 'missing_time'; note: string }> | undefined;
    }): Promise<UiResult<DecisionHistoryDto>>;
    /** F04 补证后重新送审：needs_evidence → reviewing。 */
    resubmit(input: { accountId: string; proposalId: string }): Promise<UiResult<ProposalSummaryDto>>;
    /** F05 立项：已批准提案 → 1_brief 制片单（幂等）。 */
    adopt(input: {
      accountId: string;
      proposalId: string;
      coreStory?: string | undefined;
      ownMediaIds?: string[] | undefined;
      timeRange?: { start_ms: number; end_ms: number } | undefined;
    }): Promise<UiResult<{ proposalId: string; sheetId: string; created: boolean }>>;
  };
  radar: {
    config(): Promise<UiResult<RadarConfigDto>>;
    search(input: RadarFilterInput): Promise<UiResult<RadarSearchDto>>;
    listTopics(input: { accountId: string }): Promise<UiResult<{ topics: RadarTopicDto[] }>>;
    addTopic(input: {
      accountId: string;
      radarItemId: string;
      note?: string;
    }): Promise<UiResult<RadarTopicDto>>;
    removeTopic(input: { accountId: string; topicId: string }): Promise<UiResult<{ topicId: string }>>;
    exportCsv(input: RadarFilterInput): Promise<UiResult<RadarCsvDto>>;
    importReferences(input: { accountId: string; filePath: string }): Promise<UiResult<RadarImportResultDto>>;
  };
  /** F06 脚本版本：三态列表 / 记录人工稿 / 选定定稿 / 提词稿。 */
  scriptVersion: {
    list(input: { accountId: string; sheetId: string }): Promise<UiResult<ScriptVersionListDto>>;
    recordHuman(input: {
      accountId: string;
      sheetId: string;
      content: string;
      author: string;
      factRefs?: string[] | undefined;
    }): Promise<UiResult<ScriptVersionRecordResultDto>>;
    select(input: {
      accountId: string;
      sheetId: string;
      versionId: string;
      confirmFacts?: boolean | undefined;
    }): Promise<UiResult<ScriptVersionSelectResultDto>>;
    teleprompter(input: {
      accountId: string;
      sheetId: string;
      versionId: string;
    }): Promise<UiResult<{ versionId: string; text: string }>>;
  };
}