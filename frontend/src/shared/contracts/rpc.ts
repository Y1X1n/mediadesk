import type { WorkflowAPI, EditorialAPI, MethodsAPI, DraftAPI } from './editorial';
import type { DirectorAPI } from '../director';
import type { PlaybookApi, PlaybookRulesDto } from './playbook';
import type { AgentApi, CitationApi, ExtensionApi, WatcherApi } from './agent';
import type { AssetApi, TrashApi } from './assets';
import type { CorpusApi } from './corpus';
import type { BreakdownSummaryDto, CommentAnalysisDto, CommentDeskDto, DeepBreakdownReportDto, PlaybookVerdictDto } from './analysis';
import type { AnalyticsOverviewDto, ChannelAccountDto, ChannelDiagnosisDto, ChannelPlatformDto, ChannelProfileDto, ChannelSnapshotDto, ChannelWorkDto, PlatformDoctorDto, ResearchOverviewDto, SnapshotImportResultDto, SyncAllDto, WorkSnapshotDto, WorksExportDto } from './analytics';
import type { JobDto, JobItemDto, JobState, SourceViewDto } from './jobs';
import type { SystemDoctorDto, SystemOverviewDto, SystemSchedulesDto } from './system';
import type {
  DouyinDoctorDto, DouyinDownloadResultDto, DouyinHotResultDto, DouyinInspectDto, DouyinLiveResultDto,
  DouyinLoginResultDto, DouyinParseResultDto, DouyinSearchResultDto, DouyinToolsStatusDto,
  DouyinTranscribeResultDto, DouyinUserDto,
} from './douyinTools';
import type { BenchmarkCompareResultDto, BenchmarkComparisonDto, ComparisonMatrixDto, CreatorDetailDto, CreatorDto } from './benchmark';
import type { CardDeckDto, CardDeckSummaryDto, CardExportResultDto, CardSlideDto } from './cards';
import type { EditTimelineDto, RenderJobDto, RenderOptionsDto, TimelineCleanInputDto, TimelineDeliveryDto, TimelinePresetsDto, TimelineViewDto } from './chatcut';
import type { ConnectionTestDto, McpInfoDto, MediaToolsStatusDto, MediaTranscribeResultDto, PublishVideoInventoryDto, PublishVideoPrepareDto, ResolverConfigDto, ResolverInfoDto, YoutubeInfoDto } from './connections';
import type { AccountCreateDto, AccountDto, AccountUpdateDto, CreateProjectDto, IpcResult, ProjectDto, ProjectStage, SaveScriptDto, SaveScriptResultDto, ScriptReadDto, ScriptVersionDto } from './core';
import type { EpisodeReviewDto, FaststartDto, MaitianExportResultDto, PlatformDto, PlatformExportResultDto, PublishMetricsDto, PublishRecordDto, ReviewAnalysisDto, WechatDraftResultDto, WechatExportDto, WechatInfoDto, WechatRenderDto, WechatThemeDto } from './delivery';
import type { HotspotRefreshResultDto, HotspotSourceDto, NewsFeedDto, NewsItemDto, NewsRefreshResultDto } from './discovery';
import type { CopyFrameworkDto, CopywritingHandbookDto, FrameworkApplyResultDto, FrameworkDraftDto, FrameworkGenerateResultDto } from './frameworks';
import type { AsrInfoDto, EditPlanDto, GenerateCoverRequestDto, GenerateCoverResultDto, ImportMediaDto, MediaAssetDto, SubtitleCueDto } from './media';
import type { CollectionRow } from './presentation';
import type { AppInfoDto, CustomProviderDto, ModelCatalogDto, ModelsConfigDto, ProviderOAuthEventDto, ProviderTestResultDto, UpdateStatusDto, UsageLedgerDto } from './providers';
import type { AngleDto, DeconstructResultDto, DeepseekSearchItemDto, DeepseekToolsInfoDto, DiscoverColumnDto, DiscoverCreatorWorkDto, DiscoverSyncResultDto, DuplicatesResultDto, ImportStatsDto, MaterialFilterDto, ParsedShareDto, RadarFilterDto, ReferenceDto, ResolvedContentItemDto, ResolvedCreatorDto, TodayPickKind, TodayPickLinkDto, TodayPicksDto, TopicAnalysisFilterDto, TopicCollectionDto, TopicItemDto } from './references';
import type { FetchedPageDto, ResearchConfigDto, ResearchSearchResultDto } from './research';
import type { ComplianceHitDto, CopyStateDto, CreationEventDto, DeaiRewriteResultDto, DeaiScanDto, PrepDocsDto, ViralScoreDto } from './writing';

export interface MediadeskApi {
  playbook: PlaybookApi;
  agent: AgentApi;
  asset: AssetApi;
  corpus: CorpusApi;
  trash: TrashApi;
  citation: CitationApi;
  extension: ExtensionApi;
  watcher: WatcherApi;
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
    saveHotspotBrief(input: { enabled: boolean; hour?: number }): Promise<IpcResult<{ enabled: boolean; hour: number; lastSent: string }>>;
    saveReviewsAuto(input: { enabled: boolean; hour?: number }): Promise<IpcResult<{ enabled: boolean; hour: number; lastDate: string }>>;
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
    researchOverview(): Promise<IpcResult<ResearchOverviewDto>>;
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
    exportWorksJson(input?: {
      scope?: 'creator' | 'channel' | 'all';
      channelId?: string;
      creatorId?: string;
      keyword?: string;
    }): Promise<IpcResult<WorksExportDto>>;
  };
  jobs: {
    create(input: {
      type: string;
      sourceId?: string;
      idempotencyKey?: string;
      payload?: Record<string, unknown>;
      items?: Array<{ workId: string; title?: string }>;
    }): Promise<IpcResult<{ job: JobDto; duplicate: boolean }>>;
    get(input: { id: string } | string): Promise<IpcResult<{ job: JobDto; items: JobItemDto[] }>>;
    list(input?: { limit?: number }): Promise<IpcResult<JobDto[]>>;
    cancel(input: { id: string }): Promise<IpcResult<{ id: string; state: JobState }>>;
    retry(input: { id: string }): Promise<IpcResult<{ id: string; requeued: number }>>;
    resume(input: { id: string }): Promise<IpcResult<{ id: string; state: JobState }>>;
  };
  sources: {
    list(): Promise<IpcResult<SourceViewDto[]>>;
    test(input: { id: string } | string): Promise<IpcResult<SourceViewDto>>;
  };
  hotspot: {
    digest(keyword: string, signal?: AbortSignal): Promise<IpcResult<import('./discovery').HotspotReport>>;
    shortlist(id: string, revision: string): Promise<IpcResult<TodayPickLinkDto>>;
    trace(query: string, signal?: AbortSignal): Promise<IpcResult<import('./discovery').TopicTrace[]>>;
    trends(feedId: string, signal?: AbortSignal): Promise<IpcResult<import('./discovery').TrendReport>>;
    sources(): Promise<IpcResult<HotspotSourceDto[]>>;
    items(filter?: {
      sourceKey?: string;
      keyword?: string;
      limit?: number;
    }): Promise<IpcResult<NewsItemDto[]>>;
    refresh(input?: { keys: string[] }, signal?: AbortSignal): Promise<IpcResult<HotspotRefreshResultDto>>;
    setEnabled(input: { id: string; enabled: boolean }): Promise<IpcResult<{ id: string; enabled: boolean }>>;
    dailyBrief(input?: { push?: boolean }): Promise<IpcResult<{ text: string; itemCount: number; pushed: boolean; pushError: string }>>;
    briefInfo(): Promise<IpcResult<{ enabled: boolean; hour: number; lastSent: string }>>;
  };
  workflow: WorkflowAPI;
  editorial: EditorialAPI;
  methods: MethodsAPI;
  sop: {
    get(): Promise<IpcResult<PlaybookRulesDto>>;
    update(rules: PlaybookRulesDto): Promise<IpcResult<PlaybookRulesDto>>;
  };
  frameworks: {
    handbook(): Promise<IpcResult<CopywritingHandbookDto>>;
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
      productId?: string;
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
  douyinTools: {
    status(): Promise<IpcResult<DouyinToolsStatusDto>>;
    parse(input: { url: string }): Promise<IpcResult<DouyinParseResultDto>>;
    hot(input?: { max?: number }): Promise<IpcResult<DouyinHotResultDto>>;
    search(input: { keyword: string; max?: number; sort?: 'general' | 'likes' | 'latest'; publishDays?: 0 | 1 | 7 | 182 }): Promise<IpcResult<DouyinSearchResultDto>>;
    doctor(): Promise<IpcResult<DouyinDoctorDto>>;
    inspect(input: { url: string }): Promise<IpcResult<DouyinInspectDto>>;
    user(input: { target: string }): Promise<IpcResult<DouyinUserDto>>;
    login(input?: { timeoutSec?: number; fromFile?: string }): Promise<IpcResult<DouyinLoginResultDto>>;
    live(input: { url: string; maxDurationSec: number; out?: string }): Promise<IpcResult<DouyinLiveResultDto>>;
    transcribe(input: { path: string; model?: string; language?: string; out?: string; timeoutSec?: number }): Promise<IpcResult<DouyinTranscribeResultDto>>;
    download(input: {
      url: string;
      mode?: 'post' | 'like' | 'mix' | 'allmix' | 'music' | 'collect' | 'collectmix';
      limit?: number;
      video?: boolean;
      json?: boolean;
      comments?: boolean;
      out?: string;
      timeoutSec?: number;
    }): Promise<IpcResult<DouyinDownloadResultDto>>;
  };
  system: {
    overview(): Promise<IpcResult<SystemOverviewDto>>;
    doctor(input?: { platform?: string }): Promise<IpcResult<SystemDoctorDto | SystemDoctorDto[]>>;
    setPlatform(input: { platform: string; disabled: boolean }): Promise<IpcResult<{ platform: string; disabled: boolean; disabledPlatforms: string[] }>>;
    saveSchedules(input: SystemSchedulesDto): Promise<IpcResult<SystemSchedulesDto>>;
  };
  discover: {
    creatorWorks(input?: { keyword?: string; limit?: number }): Promise<IpcResult<DiscoverCreatorWorkDto[]>>;
    columns(): Promise<IpcResult<DiscoverColumnDto[]>>;
    duplicates(input?: { scope?: 'live' | 'archived' | 'all' }): Promise<IpcResult<DuplicatesResultDto>>;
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
    refresh(feedIds?: string[], signal?: AbortSignal): Promise<IpcResult<NewsRefreshResultDto>>;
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
    list(filter?: {
      platform?: string;
      keyword?: string;
      category?: string;
      starredOnly?: boolean;
    }): Promise<IpcResult<CreatorDto[]>>;
    setMeta(input: { id: string; category?: string; starred?: boolean; profileUrl?: string }): Promise<IpcResult<CreatorDto>>;
    capabilities(): Promise<IpcResult<string[]>>;
    detail(id: string, metric?: string): Promise<IpcResult<CreatorDetailDto>>;
    addFromUrl(url: string): Promise<IpcResult<{ creator: CreatorDto; syncError: string | null }>>;
    addManual(input: {
      createOnly?: boolean;
      platform: string;
      name: string;
      uid?: string | null;
      profileUrl?: string | null;
      bio?: string | null;
      followers?: number | null;
      totalLikes?: number | null;
      totalWorks?: number | null;
    }): Promise<IpcResult<CreatorDto>>;
    delete(id: string): Promise<IpcResult<{ deleted: boolean }>>;
    syncWorks(id: string): Promise<IpcResult<{ synced: number; inserted: number; source?: string }>>;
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
      expectedRevision?: string;
    }): Promise<IpcResult<{ content: string; hits: ComplianceHitDto[]; aiUsed: boolean }>>;
    applyFixes(input: {
      projectId: string;
      content: string;
      fixIds: string[];
      expectedRevision?: string;
    }): Promise<
      IpcResult<{ content: string; applied: number; backupRelPath: string; saved: boolean; revision?: string }>
    >;
    score(projectId: string, source?: string, expectedRevision?: string): Promise<IpcResult<ViralScoreDto>>;
    optimize(
      projectId: string,
      source?: string,
      expectedRevision?: string,
    ): Promise<IpcResult<{ version: ScriptVersionDto; text: string; score: ViralScoreDto | null; revision?: string }>>;
    setStep(projectId: string, step: string, source?: string, expectedRevision?: string): Promise<IpcResult<CopyStateDto>>;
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
  script: DraftAPI & {
    read(projectId: string): Promise<IpcResult<ScriptReadDto>>;
    save(input: SaveScriptDto): Promise<IpcResult<SaveScriptResultDto>>;
    versions(projectId: string): Promise<IpcResult<ScriptVersionDto[]>>;
    readVersion(projectId: string, relPath: string): Promise<IpcResult<string | { content: string }>>;
    applyVersion(
      projectId: string,
      relPath: string,
      source?: string,
      preview?: { content: string; updatedAt: string | null; revision?: string },
    ): Promise<IpcResult<SaveScriptResultDto>>;
  };
  director: DirectorAPI;
  radar: {
    autoTranscript(input: { referenceId: string }): Promise<IpcResult<{ reference: ReferenceDto; chars: number; via: string; reused?: boolean }>>;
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
      scriptType?: 'seed' | 'direct';
      productId?: string;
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
