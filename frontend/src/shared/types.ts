export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: ErrorEnvelope };

export interface ErrorEnvelope {
  code: string;
  message: string;
  detail?: string;
}

export type AccountMode = 'store_ip' | 'creator' | 'matrix' | 'general';

export interface AccountDto {
  id: string;
  slug: string;
  name: string;
  mode: AccountMode;
  roleDesc: string;
  audience: string;
  toneStyle: string;
  catchphrases: string[];
  tabooWords: string[];
  learnedNotes: string;
  createdAt: string;
  updatedAt: string;
}

export interface AccountCreateDto {
  name: string;
  mode?: AccountMode;
  roleDesc?: string;
  audience?: string;
  toneStyle?: string;
  catchphrases?: string[];
  tabooWords?: string[];
  learnedNotes?: string;
}

export type AccountUpdateDto = Partial<AccountCreateDto>;

export type ProjectStage = 'idea' | 'drafting' | 'shooting' | 'editing' | 'published';

export interface ProjectDto {
  id: string;
  accountId: string | null;
  title: string;
  stage: ProjectStage;
  goal: string;
  folderRelPath: string;
  sourceRefId: string | null;
  sourceAngleId: string | null;
  tags: string[];
  scriptUpdatedAt: string | null;
  charCount: number;
  frameworkId: string | null;
  factInputs: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}
export interface FrameworkSlotDto {
  stepNo: number;
  name: string;
  pct: number;
  roleTag: string;
  formula: string;
  writingTips: string;
  exampleSnippet: string;
}
export interface RequiredFactDto {
  key: string;
  label: string;
  placeholder: string;
  required: boolean;
}
export interface CopyFrameworkDto {
  id: string;
  name: string;
  category: string;
  summary: string;
  platformFit: string[];
  targetDurationSec: number;
  slots: FrameworkSlotDto[];
  requiredFacts: RequiredFactDto[];
  constraints: string[];
  isBuiltin: boolean;
  sourceRefId: string | null;
  usageCount: number;
  createdAt: string;
  updatedAt: string;
}
export interface FrameworkDraftDto {
  name: string;
  category: string;
  summary: string;
  platformFit: string[];
  targetDurationSec: number;
  slots: FrameworkSlotDto[];
  requiredFacts: RequiredFactDto[];
  constraints: string[];
}
export interface FrameworkGenerateResultDto {
  previewId: string;
  projectId: string;
  frameworkId: string;
  hadScript: boolean;
  expiresAt: string;
  versions: Array<{ label: string; fullText: string; charCount: number }>;
}
export interface FrameworkApplyResultDto {
  saved: true;
  projectId: string;
  choice: number;
  backup: boolean;
}
export interface CreatorMatrixRowDto {
  creatorId: string;
  name: string;
  platform: string;
  followers: number | null;
  sampleSize: number;
  monthlyCount: number | null;
  medianLikes: number | null;
  hitCount: number;
  hitRate: number | null;
  commentLikeRatio: number | null;
  topHitTitle: string | null;
}
export interface ComparisonMatrixDto {
  rows: CreatorMatrixRowDto[];
  best: Record<string, string | null>;
}
export interface ComparisonReportDto {
  commonPatterns: string[];
  eachCreatorEdge: Array<{
    creatorId: string;
    name: string;
    moat: string;
    copyable: string[];
    notCopyable: string[];
  }>;
  blueOceanGaps: Array<{ gap: string; evidence: string; angle: string }>;
  actionableTopics: Array<{
    title: string;
    angle: string;
    whyItWorks: string;
    frameworkId: string;
    factHints: string[];
  }>;
}
export interface BenchmarkComparisonDto {
  id: string;
  title: string;
  creatorIds: string[];
  accountId: string | null;
  matrix: ComparisonMatrixDto;
  report: ComparisonReportDto;
  createdAt: string;
}
export interface FaststartDto {
  atomOrder: string[];
  moovBeforeMdat: boolean;
  isFaststart: boolean;
}
export interface MaitianExportResultDto {
  dirRelPath: string;
  absoluteDir: string;
  files: string[];
  warnings: string[];
  publishJson: Record<string, unknown>;
  faststart: FaststartDto | null;
  videoPath: string | null;
}
export interface EpisodeReviewDto {
  id: string;
  projectId: string | null;
  milestoneDay: number;
  summary: {
    milestoneDay: number;
    generatedAt: string;
    workCount: number;
    totalViews: number;
    platforms: Array<{
      platform: string;
      label: string;
      views: number;
      sharePct: number;
      engagementRate: number | null;
      deltaPct: number | null;
    }>;
    topWorks: Array<{ platform: string; title: string; views: number | null }>;
    previousTotalViews: number;
    deltaPct: number | null;
    diagnosis?: {
      stage: string;
      stageLabel: string;
      bottlenecks: string[];
      advice: string[];
      decayRatio: number | null;
    } | null;
  };
  aiInsight: { conclusion: string; insights: string[]; actions: string[] } | null;
  aiError?: string | null;
  notifiedFeishu: boolean;
  createdAt: string;
  rootCause: string;
  nextAction: string;
  closedAt: string | null;
}
export interface ResearchConfigDto {
  searxngBaseUrl: string;
  order: string[];
  chromiumEngine: string;
}
export interface ResearchSearchItemDto {
  title: string;
  url: string;
  snippet: string;
  source: string;
  rank: number;
}
export interface ResearchSearchResultDto {
  query: string;
  backend: string;
  items: ResearchSearchItemDto[];
  attempts: Array<{ backend: string; ok: boolean; count: number; message: string }>;
}
export interface FetchedPageDto {
  previewHash?: string;
  canonicalUrl: string;
  title: string;
  author: string;
  publishedAt: string | null;
  excerpt: string;
  contentMarkdown: string;
  charCount: number;
  fetchedBy: string;
}
export interface BenchmarkCompareResultDto {
  comparisonId: string;
  title: string;
  matrix: ComparisonMatrixDto;
  report: ComparisonReportDto;
  accountId: string | null;
  createdAt: string;
}

export interface CreateProjectDto {
  title: string;
  accountId?: string | null;
  goal?: string;
  platform?: string;
  originMode?: string;
  sourceRefId?: string | null;
}

export type ScriptOrigin = 'ai' | 'human' | 'deai' | 'import';

export interface ScriptReadDto {
  content: string;
  updatedAt: string | null;
  charCount: number;
}

export interface ScriptVersionDto {
  relPath: string;
  label: string;
  origin: ScriptOrigin;
  charCount: number;
  createdAt: string;
}

export interface SaveScriptDto {
  projectId: string;
  content: string;
  expectedUpdatedAt?: string | null;
  expectedContent?: string;
  origin?: ScriptOrigin;
  label?: string;
  forceSnapshot?: boolean;
}

export interface SaveScriptResultDto {
  saved: boolean;
  conflict?: { currentUpdatedAt: string };
  version?: ScriptVersionDto;
  updatedAt: string;
  charCount: number;
}

export interface ModelSelectionDto {
  provider: string;
  id: string;
}

export interface ModelsConfigDto {
  chat: ModelSelectionDto | null;
  utility: ModelSelectionDto | null;
  image: ModelSelectionDto | null;
}

export interface CustomProviderDto {
  id: string;
  name: string;
  baseUrl: string;
  modelIds: string[];
  protocol?: string;
  headers?: Record<string, string>;
}

export interface ProviderCardDto {
  id: string;
  name: string;
  kind: 'builtin' | 'custom' | 'file';
  configured: boolean;
  authType: 'api_key' | 'oauth' | 'none';
  supportsOAuth: boolean;
  maskedKey: string;
  baseUrl?: string;
  models: string[];
  imageModels: string[];
  hidden: boolean;
  protocol: string;
  headers: Record<string, string>;
}

export interface UsageRowDto {
  providerId: string;
  modelId: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  lastUsedAt: string;
}

export interface UsageLedgerDto {
  rows: UsageRowDto[];
  totalRequests: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  days: number;
}

export interface ProviderOAuthEventDto {
  requestId: string;
  event: {
    type: string;
    message?: string;
    url?: string;
    instructions?: string;
    userCode?: string;
    verificationUri?: string;
    promptId?: string;
    promptType?: 'text' | 'secret' | 'select' | 'manual_code';
    promptMessage?: string;
    placeholder?: string;
    options?: Array<{ id: string; label: string; description?: string }>;
  };
}

export interface ModelCatalogDto {
  providers: ProviderCardDto[];
  defaults: ModelsConfigDto;
  customProviders: CustomProviderDto[];
}

export interface ProviderTestResultDto {
  ok: true;
  latencyMs: number;
  model: string;
  sample: string;
}

export interface EngineInfoDto {
  workspacePinned?: boolean;
  workspacePicker?: boolean;
  nextWorkspaceRoot?: string | null;
  restartRequired?: boolean;
  version: string;
  workspaceRoot: string;
  dbPath: string;
  schemaVersion: number;
  sqlite: boolean;
}

export interface UpdateStatusDto {
  currentVersion: string;
  latestVersion: string | null;
  available: boolean;
  checkedAt: string | null;
  releaseUrl: string | null;
}

export interface AppInfoDto {
  cancelled?: boolean;
  engine: EngineInfoDto;
  encryption: { available: boolean; warning: string | null };
}

export type ReferenceSourceDto = 'manual' | 'csv' | 'json' | 'deepseek_search' | 'url_fetch' | 'research';

export interface DeconstructResultDto {
  hook: string;
  structure: Array<{ label: string; summary: string; technique: string }>;
  emotionTurns: Array<{ moment: string; emotion: string }>;
  goldenLines: string[];
  conversionDesign: string;
  limitations: string[];
  takeaways: string[];
}

export interface ReferenceDto {
  id: string;
  source: ReferenceSourceDto;
  sourceItemId: string | null;
  url: string | null;
  title: string;
  author: string;
  publishedAt: string | null;
  observedAt: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  fans: number | null;
  contentText: string;
  isStarred: boolean;
  deconstruct: DeconstructResultDto | null;
  platform: string;
  category: string;
  coverUrl: string | null;
  durationSec: number | null;
  collects: number | null;
  status: string;
  transcript: string | null;
  deepBreakdown: unknown | null;
  commentAnalysis: unknown | null;
  createdAt: string;
  updatedAt: string;
  lowFanScore: number | null;
  engageRate: number | null;
  collectRate: number | null;
  accountId: string | null;
  topicScore: number | null;
  topicDemand: number | null;
  topicTimeliness: number | null;
  topicSpread: number | null;
  topicMatch: number | null;
  topicCost: number | null;
}

export interface RadarFilterDto {
  keyword?: string;
  source?: ReferenceSourceDto;
  starredOnly?: boolean;
  lowFansHighLikes?: boolean;
  limit?: number;
  offset?: number;
  sort?: string;
}

export interface ImportStatsDto {
  retryText?: string;
  duplicates?: Array<{ row: number; message: string }>;
  total: number;
  inserted: number;
  updated: number;
  skipped: number;
  failed: Array<{ row: number; message: string }>;
}

export interface AngleDto {
  revision?: string;
  id: string;
  referenceId: string | null;
  accountId: string | null;
  statement: string;
  audience: string;
  locatorText: string;
  limitations: string;
  notes: string;
  createdAt: string;
}

export interface DeepseekSearchItemDto {
  title: string;
  url: string;
  snippet: string;
  summary: string;
  siteName: string | null;
  date: string | null;
}

export interface DeepseekToolsInfoDto {
  enabled: boolean;
  baseUrl: string;
  keyConfigured: boolean;
}

export interface DeaiHitDto {
  kind: 'term' | 'pattern';
  text: string;
  index: number;
  length: number;
  excerpt: string;
}

export interface DeaiScanDto {
  hits: DeaiHitDto[];
  termCount: number;
  patternCount: number;
  risk: 'clean' | 'low' | 'medium' | 'high';
  totalChars: number;
}

export interface DeaiRewriteResultDto {
  version: ScriptVersionDto;
  text: string;
  scan: DeaiScanDto;
}

export interface PrepDocsDto {
  teleprompter: string;
  shotList: string;
  teleprompterPath: string;
  shotListPath: string;
  generatedAt: string;
}

export type CreationEventDto =
  | {
      type: 'variant_start';
      requestId: string;
      projectId: string;
      index: number;
      label: string;
    }
  | {
      type: 'variant_delta';
      requestId: string;
      projectId: string;
      index: number;
      text: string;
    }
  | {
      type: 'variant_done';
      requestId: string;
      projectId: string;
      index: number;
      label: string;
      version: ScriptVersionDto;
    }
  | {
      type: 'variants_done';
      requestId: string;
      projectId: string;
      versions: ScriptVersionDto[];
      aborted: boolean;
    }
  | {
      type: 'variants_error';
      requestId: string;
      projectId: string;
      message: string;
    };

export type MediaKindDto = 'video' | 'audio' | 'image' | 'cover' | 'subtitle';

export interface SubtitleCueDto {
  startMs: number;
  endMs: number;
  text: string;
}

export interface MediaAssetDto {
  id: string;
  projectId: string;
  kind: MediaKindDto;
  filename: string;
  relPath: string;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  asr: SubtitleCueDto[] | null;
  meta: Record<string, unknown>;
  createdAt: string;
}

export interface ImportMediaDto {
  assets: MediaAssetDto[];
  warnings: string[];
}

export interface AsrInfoDto {
  mode: 'deepseek' | 'whisper';
  baseUrl: string;
  model: string;
  keyConfigured: boolean;
}

export interface MediaToolsInfoDto {
  ffmpegPath: string | null;
  ffprobePath: string | null;
  ytdlpPath: string | null;
  detectedYtdlpPath: string | null;
  configuredYtdlpPath: string | null;
}

export interface ChannelPlatformDto {
  id: string;
  label: string;
}

export interface ChannelAccountDto {
  id: string;
  accountId: string | null;
  platform: string;
  handleName: string;
  platformUid: string | null;
  profileUrl: string | null;
  avatarUrl: string | null;
  authMode: 'oauth' | 'official_api' | 'public_profile' | 'portal_manual' | 'manual';
  oauthExpiresAt: string | null;
  followers: number | null;
  totalReads: number | null;
  totalPlays: number | null;
  totalLikes: number | null;
  diagnosis: unknown | null;
  lastSyncedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChannelProfileDto {
  platform: string;
  platformUid: string;
  handleName: string;
  avatarUrl: string | null;
  followers: number | null;
  totalReads: number | null;
  totalPlays: number | null;
  totalLikes: number | null;
}

export interface ChannelSnapshotDto {
  id: string;
  channelAccountId: string;
  statDate: string;
  followers: number | null;
  newFollowers: number | null;
  reads: number | null;
  plays: number | null;
  createdAt: string;
}

export interface TrendPointDto {
  date: string;
  value: number | null;
}

export interface AnalyticsOverviewDto {
  metric: 'followers' | 'reads' | 'plays' | 'new_followers';
  rangeDays: number;
  totalFollowers: number | null;
  series: TrendPointDto[];
  channels: Array<ChannelAccountDto & { latest: ChannelSnapshotDto | null }>;
  recentProjects: Array<{ id: string; title: string; stage: string; updatedAt: string }>;
  recentPublishes: Array<{
    id: string;
    projectId: string;
    title: string;
    platform: string;
    status: string;
    updatedAt: string;
  }>;
}

export interface SnapshotImportResultDto {
  rows: number;
  snapshots: number;
  createdChannels: number;
  failed: Array<{ row: number; message: string }>;
}

export interface ChannelDiagnosisDto {
  summary: string;
  strengths: string[];
  risks: string[];
  actions: string[];
}

export type ResolverProviderDto = 'off' | 'tikhub' | 'custom';

export interface ResolverConfigDto {
  provider: ResolverProviderDto;
  baseUrl: string;
  itemEndpointUrl: string;
  creatorEndpointUrl: string;
}

export interface ResolverInfoDto extends ResolverConfigDto {
  tokenConfigured: boolean;
}

export interface McpInfoDto {
  enabled: boolean;
  port: number;
  running: boolean;
  actualPort: number | null;
  tokenConfigured: boolean;
}

export interface PublishVideoInventoryDto {
  projectId: string;
  ready: boolean;
  videos: Array<{ assetId: string; filename: string; durationMs: number | null }>;
}

export interface PublishVideoPrepareDto {
  asset: MediaAssetDto;
  covers: { vertical: MediaAssetDto; horizontal: MediaAssetDto };
  warnings: string[];
}

export interface YoutubeInfoDto {
  configured: boolean;
  maskedKey: string;
}

export interface ConnectionTestDto {
  ok: boolean;
  status?: number;
  message: string;
}

export interface MediaToolsStatusDto {
  tools: MediaToolsInfoDto;
  asr: AsrInfoDto;
}

export interface MediaTranscribeResultDto {
  asset: MediaAssetDto;
  cues: SubtitleCueDto[];
  provider: string;
  timingMode: string;
}

export interface GenerateCoverRequestDto {
  projectId: string;
  prompt: string;
  aspectRatio: string;
  kind: 'cover' | 'image';
}

export interface GenerateCoverResultDto {
  asset: MediaAssetDto;
  prompt: string;
}

export interface EditPlanClipDto {
  order: number;
  assetId: string;
  startMs: number;
  endMs: number;
  text: string;
  reason: string;
}

export interface EditPlanDto {
  synopsis: string;
  totalEstimatedMs: number;
  clips: EditPlanClipDto[];
}

// ---------- ChatCut transcript-driven editing (Phase 1) ----------

export interface EditRangeDto {
  startMs: number;
  endMs: number;
}

export interface TimelineClipDto {
  id: string;
  assetId: string;
  inMs: number;
  outMs: number;
  order: number;
}

export interface TimelineTrackDto {
  id: string;
  kind: string;
  name: string;
  muted?: boolean;
  clips: TimelineClipDto[];
}

export interface SubtitleStyleDto {
  preset: string;
  fontFamily: string;
  fontSize: number;
  primaryColor: string;
  outlineColor: string;
  backColor: string;
  outlineWidth: number;
  shadow: number;
  bold: boolean;
  position: string;
  marginV: number;
}

export interface TranscriptCueDto {
  id: string;
  assetId: string;
  startMs: number;
  endMs: number;
  text: string;
  enabled: boolean;
  origin?: string;
  originalText?: string;
  style?: SubtitleStyleDto | null;
}

export interface EditRemovalDto extends EditRangeDto {
  reason: string;
}

export interface CleanOptionsDto {
  removeFillers: boolean;
  fillerWords: string[];
  fillerPaddingMs: number;
  removeSilence: boolean;
  silenceThresholdDb: number;
  silenceMinDurationMs: number;
  silencePaddingMs: number;
  cutPaddingMs: number;
  joinGapMs: number;
  minClipMs: number;
}

export interface RenderSettingsDto {
  width: number;
  height: number;
  fps: number;
  crf: number;
  preset: string;
  burnSubtitles: boolean;
}

export interface TimelineStatsDto {
  sourceDurationMs: number;
  outputDurationMs: number;
  removedMs: number;
  removedCueMs: number;
  removedFillerMs: number;
  removedSilenceMs: number;
  removedManualMs: number;
  cutCount: number;
  cueCount: number;
  enabledCueCount: number;
  fillerCount: number;
  silenceCount: number;
  lastCleanedAt?: string;
  lastRenderedAt?: string;
}

export interface EditTimelineDto {
  projectId: string;
  revision: number;
  primaryAssetId: string;
  sourceDurationMs: number;
  tracks: TimelineTrackDto[];
  cues: TranscriptCueDto[];
  removed: EditRemovalDto[];
  silences: EditRangeDto[];
  cleanOptions: CleanOptionsDto;
  subtitleStyle: SubtitleStyleDto;
  render: RenderSettingsDto;
  stats: TimelineStatsDto;
  updatedAt: string;
}

export interface OutputCueDto {
  startMs: number;
  endMs: number;
  text: string;
  style?: SubtitleStyleDto | null;
}

export interface TimelineViewDto {
  timeline: EditTimelineDto;
  cutList: EditRangeDto[];
  outputCues: OutputCueDto[];
}

export interface TimelineDeliveryDto {
  id: string;
  projectId: string;
  kind: 'mp4' | 'srt';
  fileName: string;
  createdAt: string;
  revision: number;
  durationMs: number;
  sizeBytes: number;
  burned: boolean;
  current: boolean;
  available: boolean;
}

export interface RenderOptionsDto {
  expectedRevision?: number;
  width?: number;
  height?: number;
  fps?: number;
  crf?: number;
  preset?: string;
  burnSubtitles?: boolean;
  outputName?: string;
}

export type RenderJobStatus =
  | 'queued'
  | 'running'
  | 'cancelling'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

export interface RenderJobDto {
  id: string;
  projectId: string;
  status: RenderJobStatus;
  progress: number;
  outTimeMs: number;
  expectedDurationMs: number;
  fileName?: string;
  relPath?: string;
  absPath?: string;
  sizeBytes?: number;
  durationMs?: number;
  error?: string;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface SubtitlePresetDto {
  id: string;
  label: string;
  style: SubtitleStyleDto;
}

export interface TimelinePresetsDto {
  subtitlePresets: SubtitlePresetDto[];
  defaultStyle: SubtitleStyleDto;
  defaultClean: CleanOptionsDto;
  defaultRender: RenderSettingsDto;
  defaultFillerWords: string[];
}

export interface TimelineCleanInputDto extends Partial<CleanOptionsDto> {
  projectId: string;
  cues?: TranscriptCueDto[];
}


export interface WechatThemeDto {
  id: string;
  label: string;
}

export interface WechatInfoDto {
  appIdMasked: string;
  appIdConfigured: boolean;
  secretConfigured: boolean;
}

export interface WechatRenderDto {
  title: string;
  digest: string;
  html: string;
  htmlBody: string;
  themeId: string;
  plainText: string;
}

export interface WechatExportDto {
  htmlRelPath: string;
  zipRelPath: string;
  title: string;
}

export interface WechatDraftResultDto {
  mediaId: string;
}

export interface PlatformDto {
  id: string;
  label: string;
  titleLimit: number;
  summaryLimit: number;
}

export interface PlatformAdaptationDto {
  title: string;
  summary: string;
  tags: string[];
  coverSuggestion: string;
  notes: string;
}

export interface PlatformExportResultDto {
  recordId: string;
  exportRelPath: string;
  zipRelPath: string;
  adaptation: PlatformAdaptationDto;
  manifest: {
    platform: string;
    label: string;
    generatedAt: string;
    files: Array<{ name: string; bytes: number; sha256: string }>;
    checksum: string;
  };
}

export interface PublishMetricsDto {
  views?: number;
  likes?: number;
  favorites?: number;
  comments?: number;
  shares?: number;
  followersGained?: number;
}

export interface PublishRecordDto {
  id: string;
  reviewVersion: string;
  projectId: string;
  projectTitle: string;
  platform: string;
  status: string;
  exportRelPath: string | null;
  externalId: string | null;
  publishedUrl: string | null;
  publishedAt: string | null;
  metrics: PublishMetricsDto;
  reviewNotes: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewAnalysisDto {
  recordId: string;
  accountId: string;
  contextVersion: string;
  summary: string;
  insights: string[];
  rules: string[];
}

export interface ParsedShareDto {
  rawInput: string;
  url: string | null;
  platform: string;
  hintTitle: string;
  isShortLink: boolean;
}
export interface ShareMetricsDto {
  views: number | null;
  likes: number | null;
  collects: number | null;
  comments: number | null;
  shares: number | null;
  fans: number | null;
}
export interface ResolvedContentItemDto {
  resolution?: 'unresolved' | 'located' | 'metadata' | 'subtitles';
  pageStatus?: string;
  titleSource?: 'douyin_open' | 'douyin_page' | null;
  titleStatus?: string | null;
  shareTitle?: string | null;
  platform: string;
  kind: 'item';
  canonicalUrl: string;
  itemId: string | null;
  title: string;
  author: string;
  authorId: string | null;
  authorAvatar: string | null;
  coverUrl: string | null;
  durationSec: number | null;
  metrics: ShareMetricsDto;
  description: string;
  transcript: string | null;
  transcriptSource: string | null;
  audioUrl: string | null;
  status: 'ok' | 'partial';
  missingHints: string[];
  sourceLayer: string;
}
export interface ResolvedCreatorDto {
  platform: string;
  kind: 'creator';
  canonicalUrl: string;
  uid: string | null;
  name: string;
  avatarUrl: string | null;
  bio: string;
  ipLocation: string | null;
  tags: string[];
  metrics: { followers: number | null; totalLikes: number | null; totalWorks: number | null };
  status: 'ok' | 'partial';
  missingHints: string[];
  sourceLayer: string;
}
export interface DiscoverColumnDto {
  key: string;
  label: string;
  count?: number;
}
export interface DiscoverSyncResultDto {
  column: string;
  fetched: number;
  inserted: number;
  updated: number;
  note: string;
}
export interface MaterialFilterDto {
  column?: string;
  limit?: number;
  offset?: number;
  keyword?: string;
  status?: string;
  starredOnly?: boolean;
  lowFansOnly?: boolean;
  sort?: 'latest' | 'likes' | 'collects' | 'fans' | 'lowfan' | 'engage' | 'collectRate';
}
export interface NewsFeedDto {
  id: string;
  name: string;
  url: string;
  category: string;
  enabled: boolean;
  lastFetchedAt: string | null;
  lastError: string | null;
  createdAt: string;
}
export interface NewsItemDto {
  id: string;
  feedId: string | null;
  title: string;
  url: string;
  sourceName: string;
  summary: string;
  category: string;
  publishedAt: string;
  fetchedAt: string;
  isBookmarked: boolean;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  appearCount: number;
}
export interface NewsRefreshResultDto {
  fetchedFeeds: number;
  newItems: number;
  failed: Array<{ feedId: string; name: string; error: string }>;
}
export interface ChannelWorkDto {
  id: string;
  channelAccountId: string;
  platformItemId: string | null;
  title: string;
  url: string | null;
  publishedAt: string | null;
  views: number | null;
  likes: number | null;
  collects: number | null;
  shares: number | null;
  comments: number | null;
  extra: Record<string, unknown>;
  outlierScore: number | null;
  collectedAt: string;
  active: boolean;
}
export interface WorkSnapshotDto {
  channelAccountId: string;
  platformItemId: string;
  statDate: string;
  views: number | null;
  likes: number | null;
  collects: number | null;
  shares: number | null;
  comments: number | null;
  collectedAt: string;
}
export interface PlatformDoctorDto {
  platform: string;
  loggedIn: boolean;
  state: string;
  reason: string;
  at: string;
}
export interface SyncAllDto {
  state: string;
  worksCount: number;
  followers: number | null;
  at: string;
  platform: string;
  handleName: string;
}
export interface HotspotSourceDto {
  id: string;
  name: string;
  url: string;
  category: string;
  enabled: boolean;
  lastFetchedAt: string | null;
  lastError: string | null;
  itemCount: number;
  key: string;
}
export interface HotspotRefreshResultDto {
  fetchedSources: number;
  newItems: number;
  failed: Array<{ feedId: string; name: string; error: string }>;
}
export interface CreatorDto {
  hidden?: boolean;
  id: string;
  platform: string;
  uid: string | null;
  name: string;
  profileUrl: string | null;
  avatarUrl: string | null;
  ipLocation: string | null;
  bio: string;
  tags: string[];
  followers: number | null;
  totalLikes: number | null;
  totalWorks: number | null;
  lastSyncedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface CreatorWorkDto {
  hidden?: boolean;
  transcript?: string | null;
  id: string;
  creatorId: string;
  platformItemId: string | null;
  title: string;
  url: string | null;
  coverUrl: string | null;
  publishedAt: string | null;
  durationSec: number | null;
  views: number | null;
  likes: number | null;
  collects: number | null;
  shares: number | null;
  comments: number | null;
  outlierScore: number | null;
  createdAt: string;
  updatedAt: string;
}
export interface CreatorOverviewDto {
  metric: string;
  sampleSize: number;
  median: number | null;
  hitThreshold: number | null;
  hitCount: number;
  hits: Array<{ workId: string; title: string; value: number; ratio: number | null }>;
  commentLikeRatio: number | null;
  last30Count: number | null;
  series: Array<{ date: string; value: number | null }>;
}

export interface BreakdownStageDto {
  id: string;
  rangeLabel: string;
  pct: number;
  name: string;
  kind: string;
  roleTag: 'hook' | 'body' | 'cta';
  color: string;
  purpose: string;
  transcriptSegment: string;
  timeMarks: Array<{ time: string; note: string }>;
  reusableStructureTip: string;
}
export interface DeepBreakdownReportDto {
  coreConclusion: {
    viralMechanism: string;
    bestActionsToCopy: string;
    forbiddenBoundaries: string;
    transcriptSourceLabel: string;
  };
  quantitative: {
    totalChars: number;
    durationSec: number;
    durationLabel: string;
    speechRateCharsPerSec: number;
    sentenceCount: number;
    avgCharsPerSentence: number;
    isDurationEstimated: boolean;
    basisNote: string;
  };
  copyArchitecture: {
    archetypeTag: string;
    flowChainText: string;
    overview: string;
    openingHook: { hookType: string; quote: string; analysis: string; catalogExpectation: string };
    transitions: {
      techniqueTag: string;
      items: Array<{ fromTo: string; sentence: string; whyItWorks: string }>;
    };
    metaphorsAndCases: {
      styleTag: string;
      mainMetaphor: string;
      runningExample: string;
      teasingBoundary: string;
      goldenQuotes: string[];
    };
    toneAndCompliance: {
      toneFingerprint: string;
      concreteNumbers: string[];
      complianceRisks: string[];
    };
  };
  stages: BreakdownStageDto[];
  visualAndShots: {
    formatSummary: string;
    pacingAdvice: string;
    subtitleAndAudioRule: string;
    shots: Array<{ title: string; timeRange: string; visualSpec: string }>;
  };
  fillBlankTemplate: {
    templateName: string;
    steps: Array<{
      stepName: string;
      secRange: string;
      patternWithSlots: string;
      functionNote: string;
    }>;
    hardConstraints: string[];
  };
  differentiation: {
    boundAccountName: string | null;
    upgradeActions: string[];
    structureNodes: string[];
    shootingPlaybooks: Array<{
      label: string;
      suitableScene: string;
      howToShoot: string;
      hookAndConversion: string;
    }>;
  };
  readyToShoot: {
    recommendedTitle: string;
    customProductPrompt: string | null;
    totalChars: number;
    estimatedDurationLabel: string;
    segments: Array<{
      no: string;
      name: string;
      timeRange: string;
      charCount: number;
      directorCue: string;
      spokenText: string;
    }>;
  };
}
export interface CommentDeskDto {
  projectState: '' | 'same' | 'changed' | 'check' | 'missing';
  version: string;
  sampleCount: number;
  choices: Array<{ key: string; kind: string; title: string; detail: string }>;
  discarded: number;
  invalid: boolean;
  stale: boolean;
  candidate: {
    id: string;
    title: string;
    script: string;
    manual: boolean;
    keys: string[];
    projectId?: string;
  } | null;
  projects: Array<{ id: string; title: string }>;
}

export interface CommentAnalysisDto {
  sampleCount: number;
  painPoints: Array<{
    keyword: string;
    frequencyHint: string;
    representativeQuote: string;
    angleOpportunity: string;
  }>;
  unansweredQuestions: Array<{
    question: string;
    audienceIntent: string;
    suggestedVideoTitle: string;
  }>;
  controversies: string[];
  recommendedTopics: Array<{ title: string; hook: string; whyItWorks: string }>;
}
export interface BreakdownSummaryDto {
  referenceId: string;
  title: string;
  platform: string;
  sourceUrl: string | null;
  updatedAt: string;
}
export interface PlaybookVerdictDto {
  id: string;
  title: string;
  verdict: 'pass' | 'warn' | 'fail' | 'unknown';
  evidence: string;
  advice: string;
}

export interface TodayOutlierWorkDto {
  id: string;
  title: string;
  url: string | null;
  views: number | null;
  likes: number | null;
  publishedAt: string | null;
  creatorName: string;
  outlierScore: number | null;
}

export type TodayPickKind = 'hotspot' | 'reference' | 'work';

export interface TodayPickLinkDto {
  referenceId: string;
  inPool: boolean;
  imported?: boolean;
  added?: boolean;
}

export interface TodayPicksDto {
  links: Record<string, TodayPickLinkDto>;
  hotspots: NewsItemDto[];
  lowFanRefs: ReferenceDto[];
  outlierWorks: TodayOutlierWorkDto[];
}

export interface TopicCollectionDto {
  id: string;
  name: string;
  description: string;
  sortOrder: number;
  itemCount: number;
  createdAt: string;
}
export type TopicAnalysisFilterDto = 'all' | 'both' | 'comments' | 'breakdown' | 'pending';
export interface TopicItemDto extends ReferenceDto {
  collectionIds: string[];
}

export interface ComplianceHitDto {
  id: string;
  start: number;
  end: number;
  matchedText: string;
  category: string;
  severity: 'high' | 'medium';
  reason: string;
  safeReplacement: string;
  source: 'local' | 'ai';
  manualOnly?: boolean;
}
export interface ViralDimensionDto {
  score: number;
  comment: string;
}
export interface ViralScoreDto {
  totalScore: number;
  gradeLabel: '待打磨' | '可发布' | '潜力爆款' | '高爆款潜质';
  estimatedSec: number;
  dimensions: {
    hookPower: ViralDimensionDto;
    infoDensity: ViralDimensionDto;
    emotionArc: ViralDimensionDto;
    oralFluency: ViralDimensionDto;
    conversionCta: ViralDimensionDto;
  };
  actionableFixes: Array<{ dimension: string; issue: string; suggestion: string }>;
}
export interface CopyStateDto {
  projectId: string;
  step: 'input' | 'rewrite' | 'compliance' | 'score' | 'final';
  compliance: { hits: ComplianceHitDto[]; aiUsed: boolean } | null;
  viralScore: ViralScoreDto | null;
}
export interface CardSlideDto {
  id: string;
  index: number;
  kind: 'cover' | 'step' | 'list' | 'quote' | 'summary';
  kicker: string;
  heading: string;
  body: string;
  bullets: string[];
  highlightBox: string;
  imageDataUrl?: string | null;
  imageRelPath?: string | null;
  footnote: string;
}
export interface CardDeckDto {
  id: string;
  projectId: string | null;
  accountId: string | null;
  title: string;
  deckType: string;
  themeId: string;
  publishStatus: string;
  slides: CardSlideDto[];
  exportDirRelPath: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface CardDeckSummaryDto {
  id: string;
  title: string;
  projectId: string | null;
  themeId: string;
  slideCount: number;
  exportDirRelPath: string | null;
  updatedAt: string;
}
export interface CardExportResultDto {
  dirRelPath: string;
  absoluteDir: string;
  files: string[];
  pngBytes: number[];
  widths: number[];
  heights: number[];
}

export interface MediadeskApi {
  settings: {
    info(): Promise<IpcResult<AppInfoDto>>;
    updateStatus(): Promise<IpcResult<UpdateStatusDto>>;
    checkUpdate(): Promise<IpcResult<UpdateStatusDto>>;
    catalog(): Promise<IpcResult<ModelCatalogDto>>;
    saveDefaults(config: ModelsConfigDto): Promise<IpcResult<ModelCatalogDto>>;
    saveCustomProviders(list: CustomProviderDto[]): Promise<IpcResult<ModelCatalogDto>>;
    saveProviderOverride(input: {
      id: string;
      baseUrl?: string;
      hidden?: boolean;
      models?: string[];
      headers?: Record<string, string>;
    }): Promise<IpcResult<ModelCatalogDto>>;
    discoverModels(input: {
      provider: string;
    }): Promise<IpcResult<{ models: string[] }>>;
    usageLedger(input?: { days?: number }): Promise<IpcResult<UsageLedgerDto>>;
    saveHotspotBrief(input: { enabled: boolean; hour?: number }): Promise<
      IpcResult<{ enabled: boolean; hour: number; lastSent: string }>
    >;
    saveReviewsAuto(input: { enabled: boolean; hour?: number }): Promise<
      IpcResult<{ enabled: boolean; hour: number; lastDate: string }>
    >;
    saveKey(input: { providerId: string; key: string }): Promise<IpcResult<{ maskedKey: string }>>;
    deleteKey(providerId: string): Promise<IpcResult<ModelCatalogDto>>;
    testProvider(input: {
      provider?: string;
      modelId?: string;
    }): Promise<IpcResult<ProviderTestResultDto>>;
    startProviderOAuth(providerId: string): Promise<IpcResult<{ authType: 'oauth' }>>;
    submitProviderOAuthInput(
      promptId: string,
      value: string,
    ): Promise<IpcResult<{ accepted: boolean }>>;
    logoutProvider(providerId: string): Promise<IpcResult<{ loggedOut: boolean }>>;
    importCodexLogin(): Promise<IpcResult<{ imported: boolean }>>;
    onProviderOAuthEvent(callback: (event: ProviderOAuthEventDto) => void): () => void;
    pickWorkspace(): Promise<IpcResult<AppInfoDto>>;
    openWorkspace(): Promise<IpcResult<{ opened: boolean }>>;
    deepseekTools(): Promise<IpcResult<DeepseekToolsInfoDto>>;
    saveDeepseekTools(input: {
      enabled: boolean;
      baseUrl: string;
    }): Promise<IpcResult<DeepseekToolsInfoDto>>;
    asrTools(): Promise<IpcResult<AsrInfoDto>>;
    saveAsrTools(input: {
      mode: 'deepseek' | 'whisper';
      baseUrl: string;
      model: string;
    }): Promise<IpcResult<AsrInfoDto>>;
    saveAsrKey(key: string): Promise<IpcResult<{ maskedKey: string }>>;
    resolverInfo(): Promise<IpcResult<ResolverInfoDto>>;
    saveResolver(input: ResolverConfigDto): Promise<IpcResult<ResolverInfoDto>>;
    saveResolverToken(token: string): Promise<IpcResult<{ maskedKey: string }>>;
    testParser(): Promise<IpcResult<ConnectionTestDto>>;
    youtubeInfo(): Promise<IpcResult<YoutubeInfoDto>>;
    saveYoutubeKey(key: string): Promise<IpcResult<{ maskedKey: string }>>;
    testYoutube(): Promise<IpcResult<ConnectionTestDto>>;
    saveYtdlpPath(path: string | null): Promise<IpcResult<MediaToolsStatusDto>>;
    mcpInfo(): Promise<IpcResult<McpInfoDto>>;
    saveMcp(input: { enabled: boolean; port: number }): Promise<IpcResult<McpInfoDto>>;
    rotateMcpToken(): Promise<IpcResult<{ maskedKey: string }>>;
    copyMcpConfig(): Promise<IpcResult<{ copied: boolean }>>;
    feishuInfo(): Promise<IpcResult<{ webhook: string }>>;
    saveFeishu(input: { webhook: string }): Promise<IpcResult<{ webhook: string }>>;
    testFeishu(): Promise<IpcResult<{ ok: boolean; error?: string }>>;
  };
  analytics: {
    overview(
      metric: 'followers' | 'reads' | 'plays' | 'new_followers',
      rangeDays: number,
    ): Promise<IpcResult<AnalyticsOverviewDto>>;
    platforms(): Promise<IpcResult<ChannelPlatformDto[]>>;
    listChannels(): Promise<IpcResult<ChannelAccountDto[]>>;
    upsertChannel(input: {
      id?: string;
      accountId?: string | null;
      platform: string;
      handleName: string;
      platformUid?: string | null;
      profileUrl?: string | null;
      avatarUrl?: string | null;
      authMode?: 'oauth' | 'official_api' | 'public_profile' | 'portal_manual' | 'manual';
      oauthExpiresAt?: string | null;
      followers?: number | null;
      totalReads?: number | null;
      totalPlays?: number | null;
      totalLikes?: number | null;
    }): Promise<IpcResult<ChannelAccountDto>>;
    oauthConnect(input: {
      platform: string;
      clientId: string;
      clientSecret?: string;
      redirectPort?: number;
      accountId?: string | null;
    }): Promise<
      IpcResult<{ account: ChannelAccountDto; profile: ChannelProfileDto; expiresAt: string }>
    >;
    inspectProfile(input: {
      platform: string;
      platformUid?: string | null;
      profileUrl?: string | null;
    }): Promise<IpcResult<ChannelProfileDto>>;
    deleteChannel(id: string): Promise<IpcResult<{ deleted: boolean }>>;
    listSnapshots(id: string): Promise<IpcResult<ChannelSnapshotDto[]>>;
    recordSnapshot(input: {
      channelAccountId: string;
      statDate?: string;
      followers?: number | null;
      newFollowers?: number | null;
      reads?: number | null;
      plays?: number | null;
    }): Promise<IpcResult<ChannelSnapshotDto>>;
    importFileContent(input: {
      name: string;
      text: string;
    }): Promise<IpcResult<SnapshotImportResultDto>>;
    connectWechat(input: {
      id?: string;
      handleName: string;
      accountId?: string | null;
      appId: string;
      appSecret: string;
      replaceConfig: boolean;
    }): Promise<IpcResult<{ account: ChannelAccountDto; snapshot: ChannelSnapshotDto }>>;
    syncOfficial(
      id: string,
    ): Promise<IpcResult<{ account: ChannelAccountDto; snapshot: ChannelSnapshotDto }>>;
    diagnose(
      id: string,
    ): Promise<IpcResult<{ diagnosis: ChannelDiagnosisDto; account: ChannelAccountDto }>>;
    listWorks(input: {
      channelId: string;
      keyword?: string;
      limit?: number;
      offset?: number;
    }): Promise<IpcResult<ChannelWorkDto[]>>;
    workSnapshots(input: {
      channelId: string;
      itemId: string;
    }): Promise<IpcResult<WorkSnapshotDto[]>>;
    platformDoctor(input: {
      platform: string;
      channelId?: string;
    }): Promise<IpcResult<PlatformDoctorDto>>;
    syncAll(input: { channelId: string }): Promise<IpcResult<SyncAllDto>>;
  };
  hotspot: {
    sources(): Promise<IpcResult<HotspotSourceDto[]>>;
    items(filter?: {
      sourceKey?: string;
      keyword?: string;
      limit?: number;
    }): Promise<IpcResult<NewsItemDto[]>>;
    refresh(input?: { keys?: string[] }): Promise<IpcResult<HotspotRefreshResultDto>>;
    setEnabled(input: { id: string; enabled: boolean }): Promise<
      IpcResult<{ id: string; enabled: boolean }>
    >;
    dailyBrief(input?: { push?: boolean }): Promise<
      IpcResult<{ text: string; itemCount: number; pushed: boolean; pushError: string }>
    >;
    briefInfo(): Promise<IpcResult<{ enabled: boolean; hour: number; lastSent: string }>>;
  };
  frameworks: {
    list(filter?: {
      category?: string;
      platform?: string;
      keyword?: string;
    }): Promise<IpcResult<CopyFrameworkDto[]>>;
    get(id: string): Promise<IpcResult<CopyFrameworkDto>>;
    create(input: FrameworkDraftDto): Promise<IpcResult<CopyFrameworkDto>>;
    update(id: string, input: Partial<FrameworkDraftDto>): Promise<IpcResult<CopyFrameworkDto>>;
    duplicate(id: string): Promise<IpcResult<CopyFrameworkDto>>;
    delete(id: string): Promise<IpcResult<{ deleted: boolean }>>;
    fromBreakdown(referenceId: string): Promise<IpcResult<CopyFrameworkDto>>;
    generate(input: {
      projectId: string;
      frameworkId: string;
      facts: Record<string, string>;
      accountId?: string | null;
    }): Promise<IpcResult<FrameworkGenerateResultDto>>;
    apply(input: {
      projectId: string;
      frameworkId: string;
      previewId: string;
      choice: number;
      confirmed: true;
    }): Promise<IpcResult<FrameworkApplyResultDto>>;
  };
  research: {
    config(): Promise<IpcResult<ResearchConfigDto>>;
    saveConfig(input: Partial<ResearchConfigDto>): Promise<IpcResult<ResearchConfigDto>>;
    search(input: {
      query: string;
      count?: number;
      backend?: string;
    }): Promise<IpcResult<ResearchSearchResultDto>>;
    fetch(input: { url: string }): Promise<IpcResult<FetchedPageDto>>;
    saveToReferences(input: {
      items: Array<{ url: string; title?: string; previewHash?: string }>;
    }): Promise<
      IpcResult<{
        saved: Array<{ referenceId: string; title: string; url: string; fetchedBy: string; existing?: boolean }>;
        failed: Array<{ url: string; message: string }>;
      }>
    >;
  };
  benchmark: {
    matrix(input: { creatorIds: string[] }): Promise<IpcResult<ComparisonMatrixDto>>;
    cancel(input: { requestId: string }): Promise<IpcResult<{ cancelled: boolean }>>;
    compare(input: {
      requestId?: string;
      creatorIds: string[];
      accountId?: string | null;
    }): Promise<IpcResult<BenchmarkCompareResultDto>>;
    comparisons(): Promise<IpcResult<BenchmarkComparisonDto[]>>;
  };
  reviews: {
    generate(input: {
      milestoneDay: number;
      projectId?: string | null;
      notify?: boolean;
    }): Promise<IpcResult<EpisodeReviewDto>>;
    list(projectId?: string): Promise<IpcResult<EpisodeReviewDto[]>>;
    update(input: {
      id: string;
      rootCause?: string;
      nextAction?: string;
      closed?: boolean;
    }): Promise<IpcResult<{ updated: boolean }>>;
    autoInfo(): Promise<IpcResult<{ enabled: boolean; hour: number; lastDate: string }>>;
  };
  portal: {
    collect(
      id: string,
      benchmark: boolean,
      action: 'open' | 'capture' | 'latest' | 'folder' | 'followers',
    ): Promise<
      IpcResult<{
        at: string;
        rows: CollectionRow[];
        followers?: number | null;
        followersResult?: {
          total: number;
          todayNet?: number | null;
          history: Array<Record<string, unknown>>;
        } | null;
        followersDaily?: Array<{
          day: string;
          total: number;
          gain: number | null;
          loss: number | null;
          source: string;
        }>;
        worksCount?: number;
      }>
    >;
    bridgeInfo(): Promise<IpcResult<{ port: number; token: string }>>;
    open(platform: string): Promise<IpcResult<{ opened: boolean; platform: string }>>;
    sessionStatus(): Promise<IpcResult<Record<string, boolean>>>;
    onSessionChanged(callback: () => void): () => void;
  };
  resolver: {
    parse(rawInput: string): Promise<IpcResult<ParsedShareDto>>;
    resolve(
      rawInput: string,
      extractTranscript?: boolean,
      sourceLayer?: 'douyin_public',
    ): Promise<IpcResult<ResolvedContentItemDto>>;
    resolveCreator(rawInput: string): Promise<IpcResult<ResolvedCreatorDto>>;
  };
  discover: {
    columns(): Promise<IpcResult<DiscoverColumnDto[]>>;
    list(filter: MaterialFilterDto): Promise<IpcResult<ReferenceDto[]>>;
    sync(column: string, query?: string): Promise<IpcResult<DiscoverSyncResultDto>>;
    setStatus(id: string, status: string): Promise<IpcResult<ReferenceDto>>;
    importResolved(item: ResolvedContentItemDto): Promise<IpcResult<ReferenceDto>>;
    exportCsv(
      filter: MaterialFilterDto & { referenceIds?: string[] },
    ): Promise<IpcResult<{ csv: string; count: number; protected: number }>>;
  };
  news: {
    feeds(): Promise<IpcResult<NewsFeedDto[]>>;
    upsertFeed(input: {
      id?: string;
      name: string;
      url: string;
      category?: string;
      enabled?: boolean;
    }): Promise<IpcResult<NewsFeedDto>>;
    deleteFeed(id: string): Promise<IpcResult<{ deleted: boolean }>>;
    refresh(feedIds?: string[]): Promise<IpcResult<NewsRefreshResultDto>>;
    items(filter?: {
      category?: string;
      bookmarkedOnly?: boolean;
      keyword?: string;
    }): Promise<IpcResult<NewsItemDto[]>>;
    searchHot(query: string): Promise<IpcResult<DeepseekSearchItemDto[]>>;
    toggleBookmark(id: string): Promise<IpcResult<NewsItemDto>>;
    sendToTopic(id: string): Promise<IpcResult<{ referenceId: string }>>;
    sendToShortCopy(id: string): Promise<IpcResult<{ projectId: string }>>;
  };
  creators: {
    list(platform?: string): Promise<IpcResult<CreatorDto[]>>;
    detail(
      id: string,
      metric?: string,
    ): Promise<
      IpcResult<{ creator: CreatorDto; works: CreatorWorkDto[]; overview: CreatorOverviewDto }>
    >;
    addFromUrl(url: string): Promise<IpcResult<{ creator: CreatorDto; syncError: string | null }>>;
    addManual(input: {
      createOnly?: boolean;
      platform: string;
      name: string;
      uid?: string | null;
      profileUrl?: string | null;
      followers?: number | null;
    }): Promise<IpcResult<CreatorDto>>;
    delete(id: string): Promise<IpcResult<{ deleted: boolean }>>;
    syncWorks(id: string): Promise<IpcResult<{ synced: number; inserted: number }>>;
    setHidden(input: { id: string; workId?: string; hidden: boolean }): Promise<IpcResult<{ hidden: boolean }>>;
    importWorksCsv(input: { id: string; text: string }): Promise<
      IpcResult<{ rows: number; inserted: number; skipped: number; failed: number; issues: string[] }>
    >;
  };
  copy: {
    state(projectId: string): Promise<IpcResult<CopyStateDto>>;
    scan(input: {
      projectId: string;
      text?: string;
      useAi?: boolean;
    }): Promise<IpcResult<{ content: string; hits: ComplianceHitDto[]; aiUsed: boolean }>>;
    applyFixes(input: {
      projectId: string;
      content: string;
      fixIds: string[];
    }): Promise<
      IpcResult<{ content: string; applied: number; backupRelPath: string; saved: boolean }>
    >;
    score(projectId: string, source?: string): Promise<IpcResult<ViralScoreDto>>;
    optimize(
      projectId: string,
      source?: string,
    ): Promise<IpcResult<{ version: ScriptVersionDto; text: string; score: ViralScoreDto | null }>>;
    setStep(projectId: string, step: string, source?: string): Promise<IpcResult<CopyStateDto>>;
  };
  cards: {
    list(projectId?: string): Promise<IpcResult<CardDeckSummaryDto[]>>;
    get(id: string): Promise<IpcResult<CardDeckDto>>;
    create(input: {
      title: string;
      projectId?: string | null;
      themeId?: string;
      slideCount?: number;
    }): Promise<IpcResult<CardDeckDto>>;
    generate(input: {
      deckId: string;
      sourceText: string;
      count: 4 | 6 | 8;
    }): Promise<IpcResult<CardDeckDto>>;
    update(
      id: string,
      patch: { title?: string; themeId?: string; slides?: CardSlideDto[] },
    ): Promise<IpcResult<CardDeckDto>>;
    delete(id: string): Promise<IpcResult<{ deleted: boolean }>>;
    preview(input: { deckId: string; slideIndex: number }): Promise<IpcResult<{ html: string }>>;
    exportPng(id: string): Promise<IpcResult<CardExportResultDto>>;
    exportMarkdown(id: string): Promise<IpcResult<{ markdown: string }>>;
  };
  breakdown: {
    list(): Promise<IpcResult<BreakdownSummaryDto[]>>;
    get(
      referenceId: string,
    ): Promise<IpcResult<{ reference: ReferenceDto; report: DeepBreakdownReportDto }>>;
    runFromText(input: {
      text: string;
      title?: string;
    }): Promise<IpcResult<{ referenceId: string; report: DeepBreakdownReportDto }>>;
    runFromInput(
      rawInput: string,
    ): Promise<IpcResult<{ referenceId: string; report: DeepBreakdownReportDto }>>;
    rewriteForProduct(input: {
      referenceId: string;
      productContext: string;
      accountId?: string | null;
    }): Promise<IpcResult<DeepBreakdownReportDto>>;
    exportMarkdown(referenceId: string): Promise<IpcResult<{ markdown: string; title: string }>>;
    sendToCopy(referenceId: string, content?: string): Promise<IpcResult<{ projectId: string }>>;
    analyzeComments(input: {
      referenceId: string;
      text?: string;
      expectedVersion?: string;
      replacePreview?: boolean;
    }): Promise<IpcResult<{ analysis: CommentAnalysisDto; stored: boolean; discarded: number }>>;
    commentDesk(input: { action: 'read'; referenceId: string } | {
      action: 'prepare'; referenceId: string; expectedVersion: string;
      keys: string[]; manual: boolean; replacePreview: boolean;
    }): Promise<IpcResult<CommentDeskDto>>;
    commentDesk(input: {
      action: 'confirm'; referenceId: string; expectedVersion: string;
      candidateId: string; confirmed: true; title: string; script: string;
    }): Promise<IpcResult<{ project: ProjectDto; saved: boolean; existing: boolean; recorded?: boolean }>>;
    runBatch(input: { referenceIds: string[] }): Promise<
      IpcResult<{
        results: Array<{ referenceId: string; ok: boolean; error?: string }>;
        succeeded: number;
        failed: number;
      }>
    >;
  };
  topics: {
    collections(): Promise<IpcResult<TopicCollectionDto[]>>;
    createCollection(input: {
      name: string;
      description?: string;
    }): Promise<IpcResult<TopicCollectionDto>>;
    deleteCollection(id: string): Promise<IpcResult<{ deleted: boolean }>>;
    list(filter: {
      collectionId?: string;
      analysis?: TopicAnalysisFilterDto;
      referenceIds?: string[];
      keyword?: string;
      sort?: string;
    }): Promise<IpcResult<TopicItemDto[]>>;
    assign(referenceId: string, collectionId: string): Promise<IpcResult<{ assigned: boolean }>>;
    todayPicks(): Promise<IpcResult<TodayPicksDto>>;
    useTodayPick(input: {
      id: string;
      kind: TodayPickKind;
      toPool: boolean;
    }): Promise<IpcResult<TodayPickLinkDto>>;
    remove(referenceId: string, collectionId: string): Promise<IpcResult<{ removed: boolean }>>;
  };
  accounts: {
    list(): Promise<IpcResult<AccountDto[]>>;
    create(input: AccountCreateDto): Promise<IpcResult<AccountDto>>;
    update(id: string, patch: AccountUpdateDto): Promise<IpcResult<AccountDto>>;
    delete(id: string): Promise<IpcResult<{ deleted: boolean }>>;
  };
  projects: {
    list(): Promise<IpcResult<ProjectDto[]>>;
    create(input: CreateProjectDto): Promise<IpcResult<ProjectDto>>;
    updateStage(id: string, stage: ProjectStage): Promise<IpcResult<ProjectDto>>;
    delete(id: string): Promise<IpcResult<{ deleted: boolean }>>;
    openFolder(id: string): Promise<IpcResult<{ opened: boolean }>>;
  };
  script: {
    read(projectId: string): Promise<IpcResult<ScriptReadDto>>;
    save(input: SaveScriptDto): Promise<IpcResult<SaveScriptResultDto>>;
    versions(projectId: string): Promise<IpcResult<ScriptVersionDto[]>>;
    readVersion(projectId: string, relPath: string): Promise<IpcResult<string | { content: string }>>;
    applyVersion(
      projectId: string,
      relPath: string,
      source?: string,
      preview?: { content: string; updatedAt: string | null },
    ): Promise<IpcResult<SaveScriptResultDto>>;
  };
  materials: {
    importLaowangba(input: {
      dir: string;
      parts?: string[];
    }): Promise<IpcResult<Record<string, unknown>>>;
    status(): Promise<IpcResult<Record<string, unknown>>>;
    localizeCovers(input: { dir: string }): Promise<IpcResult<Record<string, unknown>>>;
  };
  radar: {
    list(filter?: RadarFilterDto): Promise<IpcResult<ReferenceDto[]>>;
    get(id: string): Promise<IpcResult<ReferenceDto>>;
    importCsv(text?: string): Promise<IpcResult<ImportStatsDto>>;
    importJson(text?: string): Promise<IpcResult<ImportStatsDto>>;
    importUrl(url: string): Promise<IpcResult<{ item: ReferenceDto; created: boolean }>>;
    importText(input: {
      title?: string;
      text: string;
      url?: string;
    }): Promise<IpcResult<ReferenceDto>>;
    search(query: string, count?: number): Promise<IpcResult<DeepseekSearchItemDto[]>>;
    importSearch(items: DeepseekSearchItemDto[]): Promise<IpcResult<ImportStatsDto>>;
    toggleStar(id: string): Promise<IpcResult<ReferenceDto>>;
    playbookDiagnose(input: { referenceId: string }): Promise<
      IpcResult<{ verdicts: PlaybookVerdictDto[]; counts: Record<string, number> }>
    >;
    generateViralCopy(input: {
      referenceId: string;
      productContext?: string;
      scriptType?: 'seed' | 'qianchuan';
    }): Promise<
      IpcResult<{
        projectId: string;
        text: string;
        storyboard: string;
        frameworkSource: string;
        scriptType: string;
        warnings: string[];
      }>
    >;
  };
  deconstruct: {
    run(
      referenceId: string,
    ): Promise<IpcResult<{ reference: ReferenceDto; result: DeconstructResultDto }>>;
    extractAngles(referenceId: string): Promise<IpcResult<AngleDto[]>>;
  };
  angles: {
    list(filter?: { referenceId?: string; accountId?: string }): Promise<IpcResult<AngleDto[]>>;
    create(input: {
      referenceId?: string | null;
      accountId?: string | null;
      statement: string;
      audience?: string;
      locatorText?: string;
      limitations?: string;
      notes?: string;
    }): Promise<IpcResult<AngleDto>>;
    update(
      id: string,
      patch: {
        expectedRevision?: string;
        expectedReferenceId?: string;
        statement?: string;
        audience?: string;
        locatorText?: string;
        limitations?: string;
        notes?: string;
      },
    ): Promise<IpcResult<AngleDto>>;
    delete(id: string, expected?: { expectedRevision?: string; expectedReferenceId: string }): Promise<IpcResult<{ deleted: boolean }>>;
    createProject(
      angleId: string,
      title?: string,
      preview?: { expectedRevision?: string; expectedReferenceId: string; opening?: string },
    ): Promise<IpcResult<ProjectDto & { openingSaved?: boolean }>>;
  };
  media: {
    list(projectId: string): Promise<IpcResult<MediaAssetDto[]>>;
    import(projectId: string, paths?: string[]): Promise<IpcResult<ImportMediaDto | null>>;
    transcribe(input: {
      assetId: string;
      requestId: string;
    }): Promise<IpcResult<MediaTranscribeResultDto>>;
    abortTranscribe(requestId: string): Promise<IpcResult<{ aborted: boolean }>>;
    saveSubtitles(
      assetId: string,
      cues: SubtitleCueDto[],
    ): Promise<IpcResult<{ asset: MediaAssetDto; relPath: string }>>;
    readSrt(assetId: string): Promise<IpcResult<{ content: string }>>;
    exportSrt(assetId: string): Promise<IpcResult<{ savedPath: string | null }>>;
    readImage(assetId: string): Promise<IpcResult<{ dataUrl: string; mimeType: string }>>;
    setCover(projectId: string, assetId: string): Promise<IpcResult<{ done: boolean }>>;
    suggestCoverPrompt(projectId: string): Promise<IpcResult<{ prompt: string }>>;
    generateCover(input: GenerateCoverRequestDto): Promise<IpcResult<GenerateCoverResultDto>>;
    plan(projectId: string, preferences: string): Promise<IpcResult<EditPlanDto>>;
    readPlan(projectId: string): Promise<IpcResult<EditPlanDto | null>>;
    savePlan(projectId: string, plan: EditPlanDto): Promise<IpcResult<EditPlanDto>>;
    toolsStatus(): Promise<IpcResult<MediaToolsStatusDto>>;
    refreshTools(): Promise<IpcResult<MediaToolsStatusDto>>;
    openPath(projectId: string, relPath: string): Promise<IpcResult<{ opened: boolean }>>;
  };
  timeline: {
    get(projectId: string): Promise<IpcResult<TimelineViewDto>>;
    save(input: {
      projectId: string;
      timeline: EditTimelineDto;
      rebuild?: boolean;
    }): Promise<IpcResult<TimelineViewDto>>;
    setSource(input: {
      projectId: string;
      assetId: string;
    }): Promise<IpcResult<TimelineViewDto>>;
    autoClean(input: TimelineCleanInputDto): Promise<IpcResult<TimelineViewDto>>;
    setCueEnabled(input: {
      projectId: string;
      cueId: string;
      enabled: boolean;
    }): Promise<IpcResult<TimelineViewDto>>;
    deleteCue(input: {
      projectId: string;
      cueId: string;
    }): Promise<IpcResult<TimelineViewDto>>;
    removeCueText(input: {
      projectId: string;
      cueId: string;
      startOffset: number;
      endOffset: number;
    }): Promise<IpcResult<TimelineViewDto>>;
    deliveries(projectId: string): Promise<IpcResult<{ projectId: string; items: TimelineDeliveryDto[] }>>;
    openDelivery(input: { projectId: string; id: string }): Promise<IpcResult<{ opened: boolean }>>;
    exportSrt(input: string | { projectId: string; expectedRevision: number }): Promise<
      IpcResult<{ content: string; relPath: string; fileName: string }>
    >;
    presets(): Promise<IpcResult<TimelinePresetsDto>>;
    render(input: {
      projectId: string;
      options?: RenderOptionsDto;
    }): Promise<IpcResult<RenderJobDto>>;
    renderStatus(input: {
      jobId?: string;
      projectId?: string;
    }): Promise<IpcResult<RenderJobDto>>;
    cancelRender(input: { jobId: string }): Promise<IpcResult<{ cancelled: boolean }>>;
  };
  publish: {
    themes(): Promise<IpcResult<WechatThemeDto[]>>;
    wechatInfo(): Promise<IpcResult<WechatInfoDto>>;
    saveWechatConfig(input: {
      appId: string;
      appSecret: string;
    }): Promise<IpcResult<WechatInfoDto>>;
    render(input: {
      projectId: string;
      themeId: string;
      title?: string;
      digest?: string;
      markdown?: string;
    }): Promise<IpcResult<WechatRenderDto>>;
    suggestTitles(projectId: string): Promise<IpcResult<{ titles: string[]; digest: string }>>;
    exportHtml(input: {
      projectId: string;
      expectedScript?: string;
      themeId: string;
      title?: string;
      digest?: string;
    }): Promise<IpcResult<WechatExportDto>>;
    pushDraft(input: {
      projectId: string;
      expectedScript?: string;
      themeId: string;
      title?: string;
      digest?: string;
      coverAssetId?: string;
    }): Promise<IpcResult<WechatDraftResultDto>>;
    platforms(): Promise<IpcResult<PlatformDto[]>>;
    prepareVideo(projectId: string): Promise<IpcResult<PublishVideoInventoryDto | PublishVideoPrepareDto | null>>;
    exportPlatform(
      projectId: string,
      platform: string,
      expectedScript?: string,
    ): Promise<IpcResult<PlatformExportResultDto>>;
    exportMaitian(input: {
      projectId: string;
      videoAssetId?: string | null;
      schedule?: string | null;
    }): Promise<IpcResult<MaitianExportResultDto>>;
    fixFaststart(input: {
      projectId: string;
      relPath: string;
    }): Promise<IpcResult<{ outputRelPath: string; faststart: FaststartDto }>>;
    records(projectId?: string): Promise<IpcResult<PublishRecordDto[]>>;
    createRecord(input: {
      projectId: string;
      requestId?: string;
      platform: string;
      status?: string;
      publishedUrl?: string | null;
      publishedAt?: string | null;
      metrics?: PublishMetricsDto;
      reviewNotes?: string;
    }): Promise<IpcResult<PublishRecordDto>>;
    updateRecord(
      id: string,
      patch: {
        expectedReviewVersion?: string;
        status?: string;
        publishedUrl?: string | null;
        publishedAt?: string | null;
        metrics?: PublishMetricsDto;
        reviewNotes?: string;
      },
    ): Promise<IpcResult<PublishRecordDto>>;
    analyze(recordId: string, expectedReviewVersion?: string): Promise<IpcResult<ReviewAnalysisDto>>;
    appendReviewRules(input: {
      recordId: string;
      contextVersion: string;
      projectId: string;
      accountId: string;
      accountName: string;
      expectedNotes: string;
      rules: string[];
      confirmed: true;
    }): Promise<IpcResult<{ added: number }>>;
  };
  writing: {
    variants(input: {
      projectId: string;
      requestId: string;
    }): Promise<IpcResult<{ versions: ScriptVersionDto[] }>>;
    abort(requestId: string): Promise<IpcResult<{ aborted: boolean }>>;
    onVariantEvent(callback: (event: CreationEventDto) => void): () => void;
    deaiScan(projectId: string, content?: string): Promise<IpcResult<DeaiScanDto>>;
    deaiRewrite(projectId: string, content?: string): Promise<IpcResult<DeaiRewriteResultDto>>;
    prepDocs(projectId: string, source?: string): Promise<IpcResult<PrepDocsDto>>;
    readPrepDocs(projectId: string): Promise<
      IpcResult<{
        current?: boolean;
        teleprompter: string;
        shotList: string;
        teleprompterPath: string;
        shotListPath: string;
      }>
    >;
  };
}

export const IPC = {
  settingsInfo: 'settings:info',
  settingsCatalog: 'settings:catalog',
  settingsSaveDefaults: 'settings:save-defaults',
  settingsSaveCustomProviders: 'settings:save-custom-providers',
  settingsSaveKey: 'settings:save-key',
  settingsDeleteKey: 'settings:delete-key',
  settingsTestProvider: 'settings:test-provider',
  settingsStartProviderOAuth: 'settings:start-provider-oauth',
  settingsProviderOAuthInput: 'settings:provider-oauth-input',
  settingsProviderOAuthEvent: 'settings:provider-oauth-event',
  settingsLogoutProvider: 'settings:logout-provider',
  settingsPickWorkspace: 'settings:pick-workspace',
  settingsOpenWorkspace: 'settings:open-workspace',
  accountsList: 'accounts:list',
  accountsCreate: 'accounts:create',
  accountsUpdate: 'accounts:update',
  accountsDelete: 'accounts:delete',
  projectsList: 'projects:list',
  projectsCreate: 'projects:create',
  projectsUpdateStage: 'projects:update-stage',
  projectsDelete: 'projects:delete',
  projectsOpenFolder: 'projects:open-folder',
  scriptRead: 'script:read',
  scriptSave: 'script:save',
  scriptVersions: 'script:versions',
  scriptReadVersion: 'script:read-version',
  scriptApplyVersion: 'script:apply-version',
  settingsDeepseekTools: 'settings:deepseek-tools',
  settingsSaveDeepseekTools: 'settings:save-deepseek-tools',
  radarList: 'radar:list',
  radarGet: 'radar:get',
  radarImportCsv: 'radar:import-csv',
  radarImportJson: 'radar:import-json',
  radarImportUrl: 'radar:import-url',
  radarImportText: 'radar:import-text',
  radarSearch: 'radar:search',
  radarImportSearch: 'radar:import-search',
  radarToggleStar: 'radar:toggle-star',
  deconstructRun: 'deconstruct:run',
  anglesExtract: 'angles:extract',
  anglesList: 'angles:list',
  anglesCreate: 'angles:create',
  anglesUpdate: 'angles:update',
  anglesDelete: 'angles:delete',
  anglesCreateProject: 'angles:create-project',
  writingVariants: 'writing:variants',
  writingAbort: 'writing:abort',
  writingDeaiScan: 'writing:deai-scan',
  writingDeaiRewrite: 'writing:deai-rewrite',
  writingPrepDocs: 'writing:prep-docs',
  writingPrepRead: 'writing:prep-read',
  creationEvent: 'creation:event',
  settingsAsrTools: 'settings:asr-tools',
  settingsSaveAsrTools: 'settings:save-asr-tools',
  settingsSaveAsrKey: 'settings:save-asr-key',
  mediaList: 'media:list',
  mediaImport: 'media:import',
  mediaTranscribe: 'media:transcribe',
  mediaAbortTranscribe: 'media:abort-transcribe',
  mediaSaveSubtitles: 'media:save-subtitles',
  mediaReadSrt: 'media:read-srt',
  mediaExportSrt: 'media:export-srt',
  mediaReadImage: 'media:read-image',
  mediaSetCover: 'media:set-cover',
  mediaSuggestCover: 'media:suggest-cover',
  mediaGenerateCover: 'media:generate-cover',
  mediaPlan: 'media:plan',
  mediaReadPlan: 'media:read-plan',
  mediaSavePlan: 'media:save-plan',
  mediaToolsStatus: 'media:tools-status',
  mediaRefreshTools: 'media:refresh-tools',
  mediaOpenPath: 'media:open-path',
  timelineGet: 'timeline:get',
  timelineSave: 'timeline:save',
  timelineSetSource: 'timeline:set-source',
  timelineAutoClean: 'timeline:auto-clean',
  timelineSetCueEnabled: 'timeline:set-cue-enabled',
  timelineDeleteCue: 'timeline:delete-cue',
  timelineRemoveCueText: 'timeline:remove-cue-text',
  timelineExportSrt: 'timeline:export-srt',
  timelinePresets: 'timeline:presets',
  timelineRender: 'timeline:render',
  timelineRenderStatus: 'timeline:render-status',
  timelineCancelRender: 'timeline:cancel-render',
  publishThemes: 'publish:themes',
  publishWechatInfo: 'publish:wechat-info',
  publishSaveWechatConfig: 'publish:save-wechat-config',
  publishRender: 'publish:render',
  publishSuggestTitles: 'publish:suggest-titles',
  publishExportHtml: 'publish:export-html',
  publishPushDraft: 'publish:push-draft',
  publishPlatforms: 'publish:platforms',
  publishPrepareVideo: 'publish:prepare-video',
  publishExportPlatform: 'publish:export-platform',
  publishRecords: 'publish:records',
  publishCreateRecord: 'publish:create-record',
  publishUpdateRecord: 'publish:update-record',
  publishAnalyze: 'publish:analyze',
  publishConfirm: 'publish:confirm',
  settingsResolverInfo: 'settings:resolver-info',
  settingsSaveResolver: 'settings:save-resolver',
  settingsSaveResolverToken: 'settings:save-resolver-token',
  settingsTestParser: 'settings:test-parser',
  settingsYoutubeInfo: 'settings:youtube-info',
  settingsSaveYoutubeKey: 'settings:save-youtube-key',
  settingsTestYoutube: 'settings:test-youtube',
  settingsSaveYtdlp: 'settings:save-ytdlp',
  settingsMcpInfo: 'settings:mcp-info',
  settingsFeishuInfo: 'settings:feishu-info',
  settingsSaveFeishu: 'settings:save-feishu',
  settingsTestFeishu: 'settings:test-feishu',
  settingsSaveMcp: 'settings:save-mcp',
  settingsRotateMcpToken: 'settings:rotate-mcp-token',
  settingsCopyMcpConfig: 'settings:copy-mcp-config',
  analyticsOverview: 'analytics:overview',
  analyticsPlatforms: 'analytics:platforms',
  analyticsListChannels: 'analytics:list-channels',
  analyticsUpsertChannel: 'analytics:upsert-channel',
  analyticsOauthConnect: 'analytics:oauth-connect',
  analyticsInspectProfile: 'analytics:inspect-profile',
  analyticsDeleteChannel: 'analytics:delete-channel',
  analyticsRecordSnapshot: 'analytics:record-snapshot',
  analyticsImportFile: 'analytics:import-file',
  analyticsSyncOfficial: 'analytics:sync-official',
  analyticsDiagnose: 'analytics:diagnose',
  analyticsListSnapshots: 'analytics:list-snapshots',
  collectPage: 'collection:page',
  collectBridgeInfo: 'collection:bridge-info',
  portalOpen: 'portal:open',
  portalSessionStatus: 'portal:session-status',
  portalSessionChanged: 'portal:session-changed',
  resolverParse: 'resolver:parse',
  resolverResolve: 'resolver:resolve',
  resolverCreator: 'resolver:creator',
  discoverColumns: 'discover:columns',
  discoverList: 'discover:list',
  discoverSync: 'discover:sync',
  discoverSetStatus: 'discover:set-status',
  discoverImportResolved: 'discover:import-resolved',
  discoverExportCsv: 'discover:export-csv',
  newsFeeds: 'news:feeds',
  newsUpsertFeed: 'news:upsert-feed',
  newsDeleteFeed: 'news:delete-feed',
  newsRefresh: 'news:refresh',
  newsItems: 'news:items',
  newsSearchHot: 'news:search-hot',
  newsToggleBookmark: 'news:toggle-bookmark',
  newsSendToTopic: 'news:send-to-topic',
  newsSendToShortCopy: 'news:send-to-shortcopy',
  creatorsList: 'creators:list',
  creatorsDetail: 'creators:detail',
  creatorsAddFromUrl: 'creators:add-from-url',
  creatorsAddManual: 'creators:add-manual',
  creatorsDelete: 'creators:delete',
  creatorsSyncWorks: 'creators:sync-works',
  creatorsImportWorks: 'creators:import-works',
  breakdownList: 'breakdown:list',
  breakdownGet: 'breakdown:get',
  breakdownRunText: 'breakdown:run-text',
  breakdownRunInput: 'breakdown:run-input',
  breakdownRewrite: 'breakdown:rewrite',
  breakdownExportMd: 'breakdown:export-md',
  breakdownSendCopy: 'breakdown:send-copy',
  breakdownComments: 'breakdown:comments',
  topicsCollections: 'topics:collections',
  topicsCreateCollection: 'topics:create-collection',
  topicsDeleteCollection: 'topics:delete-collection',
  topicsList: 'topics:list',
  topicsAssign: 'topics:assign',
  topicsRemove: 'topics:remove',
  copyState: 'copy:state',
  copyScan: 'copy:scan',
  copyApplyFixes: 'copy:apply-fixes',
  copyScore: 'copy:score',
  copyOptimize: 'copy:optimize',
  copySetStep: 'copy:set-step',
  cardsList: 'cards:list',
  cardsGet: 'cards:get',
  cardsCreate: 'cards:create',
  cardsGenerate: 'cards:generate',
  cardsUpdate: 'cards:update',
  cardsDelete: 'cards:delete',
  cardsPreview: 'cards:preview',
  cardsExportPng: 'cards:export-png',
  cardsExportMd: 'cards:export-md',
} as const;

export const CHANNEL_PLATFORM_LABELS: Record<string, string> = {
  wechat: '公众号',
  xiaohongshu: '小红书',
  douyin: '抖音',
  channels: '视频号',
  bilibili: 'B站',
  youtube: 'YouTube',
  x: 'X',
};

export const STAGE_LABELS: Record<ProjectStage, string> = {
  idea: '灵感',
  drafting: '写稿中',
  shooting: '拍摄筹备',
  editing: '剪辑中',
  published: '已发布',
};

export const MODE_LABELS: Record<AccountMode, string> = {
  store_ip: '门店/老板 IP',
  creator: '个人博主',
  matrix: '多号矩阵',
  general: '通用',
};

export const ORIGIN_LABELS: Record<ScriptOrigin, string> = {
  ai: 'AI 生成',
  human: '人工',
  deai: '去 AI 味',
  import: '导入',
};

export function formatClock(iso: string | null): string {
  if (iso === null || iso.length === 0) {
    return '未保存';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatDateTime(iso: string | null): string {
  if (iso === null || iso.length === 0) {
    return '未有记录';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

export interface CollectionRow {
  title: string;
  id: string | null;
  url: string | null;
  publishedAt?: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  favorites?: number | null;
  shares: number | null;
  extra?: Record<string, unknown>;
}
