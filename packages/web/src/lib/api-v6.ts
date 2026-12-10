import type {
  CompareResultDto,
  HotspotAnglesResultDto,
  MaitianLoginPollDto,
  PlatformSyncResultDto,
  HotspotConfigDto,
  HotspotItemDto,
  HotspotRefreshResultDto,
  DoctorResultDto,
  EpisodeReviewDto,
  FeishuInfoDto,
  FollowerCollectResultDto,
  HotspotSourceDto,
  MaitianPlatformStateDto,
  MaitianScheduleDto,
  MaitianWorkDto,
  PublishProjectExportDto,
  WorkCollectResultDto,
  FetchedPageDto,
  ResearchConfigDto,
  SaveReferencesResultDto,
  SearchBackendDto,
  SearchResponseDto,
  ComparisonMatrixDto,
  ComparisonSummaryDto,
  CopyFrameworkDto,
  FrameworkDraftDto,
  FrameworkGenerateResultDto,
  IpcResult,
} from '../shared/types';
import { apiGet, apiPost, apiRequest } from './api';

export const apiV6 = {
  settings: {
    info: () => apiGet<import('../shared/types').AppInfoDto>('/api/info'),
    browserConfig: () =>
      apiPost<{ browserPath: string | null; port: number; minIntervalMs: number }>(
        '/api/settings/browserConfig',
      ),
    saveBrowserConfig: (input: {
      browserPath?: string | null;
      port?: number;
      minIntervalMs?: number;
    }) =>
      apiPost<{ browserPath: string | null; port: number; minIntervalMs: number }>(
        '/api/settings/saveBrowserConfig',
        input,
      ),
    browserStatus: () =>
      apiGet<{
        available: boolean;
        running: boolean;
        browserPath: string | null;
        candidates: Array<{ name: string; path: string; brand: string }>;
        port: number;
        profileDir: string;
        webSocketDebuggerUrl: string | null;
        browserVersion: string | null;
        error: string | null;
      }>('/api/browser/status'),
    launchBrowser: (foreground = false) => apiPost('/api/browser/launch', { foreground }),
    detectTools: () =>
      apiPost<import('../shared/types').MediaToolsStatusDto>('/api/system/detect-tools'),
    researchConfig: () => apiGet<ResearchConfigDto>('/api/research/config'),
    saveResearchConfig: (input: ResearchConfigDto) =>
      apiPost<ResearchConfigDto>('/api/settings/saveResearchConfig', input),
  },
  projects: {
    attachFramework: (
      id: string,
      frameworkId: string | null,
      factInputs?: Record<string, string>,
    ) =>
      apiPost<import('../shared/types').ProjectDto>('/api/projects/attachFramework', {
        id,
        frameworkId,
        factInputs,
      }),
  },
  frameworks: {
    list: (filter: { category?: string; platform?: string; keyword?: string } = {}) => {
      const params = new URLSearchParams();
      if (filter.category !== undefined && filter.category.length > 0) {
        params.set('category', filter.category);
      }
      if (filter.platform !== undefined && filter.platform.length > 0) {
        params.set('platform', filter.platform);
      }
      if (filter.keyword !== undefined && filter.keyword.trim().length > 0) {
        params.set('keyword', filter.keyword.trim());
      }
      const query = params.toString();
      return apiGet<CopyFrameworkDto[]>(`/api/frameworks${query.length > 0 ? `?${query}` : ''}`);
    },
    get: (id: string) => apiGet<CopyFrameworkDto>(`/api/frameworks/${encodeURIComponent(id)}`),
    create: (input: FrameworkDraftDto) => apiPost<CopyFrameworkDto>('/api/frameworks', input),
    update: (id: string, input: Partial<FrameworkDraftDto>) =>
      apiRequest(`/api/frameworks/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(input),
      }) as Promise<IpcResult<CopyFrameworkDto>>,
    delete: (id: string) =>
      apiRequest(`/api/frameworks/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }) as Promise<IpcResult<{ deleted: boolean }>>,
    duplicate: (id: string) =>
      apiPost<CopyFrameworkDto>(`/api/frameworks/${encodeURIComponent(id)}/duplicate`),
    fromBreakdown: (referenceId: string) =>
      apiPost<CopyFrameworkDto>(
        `/api/frameworks/from-breakdown/${encodeURIComponent(referenceId)}`,
      ),
    generate: (
      id: string,
      input: { projectId: string; facts: Record<string, string>; accountId?: string | null },
    ) =>
      apiPost<FrameworkGenerateResultDto>(
        `/api/frameworks/${encodeURIComponent(id)}/generate-script`,
        input,
      ),
  },
  creators: {
    resolveAdd: (url: string) =>
      apiPost<{ creator: import('../shared/types').CreatorDto; syncError: string | null }>(
        '/api/creators/resolve-add',
        { url },
      ),
    syncCdp: (id: string) =>
      apiPost<{
        creator: import('../shared/types').CreatorDto;
        synced: number;
        inserted: number;
        source: 'bilibili-api' | 'chromium' | 'youtube-api';
      }>(`/api/creators/${encodeURIComponent(id)}/sync-cdp`),
    overview: (id: string, metric?: string) => {
      const query = metric === undefined ? '' : `?metric=${encodeURIComponent(metric)}`;
      return apiGet<{
        creator: import('../shared/types').CreatorDto;
        works: import('../shared/types').CreatorWorkDto[];
        overview: import('../shared/types').CreatorOverviewDto;
      }>(`/api/creators/${encodeURIComponent(id)}/overview${query}`);
    },
  },
  research: {
    search: (input: { query: string; count?: number; backend?: SearchBackendDto }) =>
      apiPost<SearchResponseDto>('/api/research/search', input),
    fetch: (url: string) => apiPost<FetchedPageDto>('/api/research/fetch', { url }),
    saveToReferences: (items: Array<{ url: string; title?: string }>) =>
      apiPost<SaveReferencesResultDto>('/api/research/save-to-references', { items }),
    config: () => apiGet<ResearchConfigDto>('/api/research/config'),
    saveConfig: (input: ResearchConfigDto) =>
      apiPost<ResearchConfigDto>('/api/settings/saveResearchConfig', input),
  },
  maitian: {
    platforms: () => apiGet<MaitianPlatformStateDto[]>('/api/maitian/platforms'),
    setEnabled: (platform: string, enabled: boolean) =>
      apiRequest(`/api/maitian/platforms/${encodeURIComponent(platform)}`, {
        method: 'PUT',
        body: JSON.stringify({ enabled }),
      }) as Promise<IpcResult<MaitianPlatformStateDto>>,
    login: (platform: string) =>
      apiPost<{ platform: string; tabId: string; url: string }>(
        `/api/maitian/login/${encodeURIComponent(platform)}`,
      ),
    doctor: (platforms?: string[]) =>
      apiPost<DoctorResultDto>('/api/maitian/doctor', {
        ...(platforms === undefined ? {} : { platforms }),
      }),
    collectFollowers: (platforms?: string[]) =>
      apiPost<FollowerCollectResultDto[]>('/api/maitian/collect/followers', {
        ...(platforms === undefined ? {} : { platforms }),
      }),
    collectWorks: (platforms?: string[]) =>
      apiPost<WorkCollectResultDto[]>('/api/maitian/collect/works', {
        ...(platforms === undefined ? {} : { platforms }),
      }),
    syncPlatform: (platform: string) =>
      apiPost<PlatformSyncResultDto>(`/api/maitian/sync/${encodeURIComponent(platform)}`),
    syncAll: () => apiPost<PlatformSyncResultDto[]>('/api/maitian/sync-all'),
    loginPoll: (platform: string) =>
      apiGet<MaitianLoginPollDto>(`/api/maitian/login-poll/${encodeURIComponent(platform)}`),
    works: () => apiGet<MaitianWorkDto[]>('/api/maitian/works'),
    reviews: (projectId?: string | null) => {
      const query =
        projectId === undefined || projectId === null
          ? ''
          : `?projectId=${encodeURIComponent(projectId)}`;
      return apiGet<EpisodeReviewDto[]>(`/api/maitian/reviews${query}`);
    },
    generateReview: (
      milestoneDay: number,
      input: { projectId?: string | null; notify?: boolean } = {},
    ) =>
      apiPost<EpisodeReviewDto>('/api/maitian/review/generate', {
        milestoneDay,
        ...(input.projectId === undefined || input.projectId === null
          ? {}
          : { projectId: input.projectId }),
        notify: input.notify !== false,
      }),
    exportPublishProject: (
      projectId: string,
      input: { videoAssetId?: string; schedule?: string } = {},
    ) =>
      apiPost<PublishProjectExportDto>('/api/maitian/export-publish-project', {
        projectId,
        ...input,
      }),
    fixFaststart: (projectId: string, relPath: string) =>
      apiPost<{ outputRelPath: string; faststart: import('../shared/types').FaststartCheckDto }>(
        '/api/maitian/faststart/fix',
        { projectId, relPath },
      ),
    feishuInfo: () => apiGet<FeishuInfoDto>('/api/maitian/feishu'),
    saveFeishu: (webhook: string) =>
      apiRequest('/api/maitian/feishu', {
        method: 'PUT',
        body: JSON.stringify({ webhook }),
      }) as Promise<IpcResult<FeishuInfoDto>>,
    testFeishu: () => apiPost<{ sent: boolean; message: string }>('/api/maitian/feishu/test'),
    schedule: () => apiGet<MaitianScheduleDto>('/api/maitian/schedule'),
    saveSchedule: (input: MaitianScheduleDto) =>
      apiRequest('/api/maitian/schedule', {
        method: 'PUT',
        body: JSON.stringify(input),
      }) as Promise<IpcResult<MaitianScheduleDto>>,
  },
  hotspot: {
    sources: () => apiGet<HotspotSourceDto[]>('/api/hotspots/sources'),
    upsertSource: (input: { name: string; url: string }) =>
      apiPost<HotspotSourceDto>('/api/hotspots/sources', input),
    setSourceEnabled: (id: string, enabled: boolean) =>
      apiRequest(`/api/hotspots/sources/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify({ enabled }),
      }) as Promise<IpcResult<HotspotSourceDto>>,
    refresh: (sourceIds?: string[]) =>
      apiPost<HotspotRefreshResultDto[]>('/api/hotspots/refresh', {
        ...(sourceIds === undefined ? {} : { sourceIds }),
      }),
    items: (
      filter: {
        sourceId?: string;
        keyword?: string;
        minRelevance?: number;
        bookmarkedOnly?: boolean;
        limit?: number;
      } = {},
    ) => {
      const params = new URLSearchParams();
      if (filter.sourceId !== undefined && filter.sourceId.length > 0)
        params.set('sourceId', filter.sourceId);
      if (filter.keyword !== undefined && filter.keyword.trim().length > 0)
        params.set('keyword', filter.keyword.trim());
      if (filter.minRelevance !== undefined)
        params.set('minRelevance', String(filter.minRelevance));
      if (filter.bookmarkedOnly === true) params.set('bookmarked', '1');
      if (filter.limit !== undefined) params.set('limit', String(filter.limit));
      const query = params.toString();
      return apiGet<HotspotItemDto[]>(`/api/hotspots/items${query.length > 0 ? `?${query}` : ''}`);
    },
    toggleBookmark: (id: string) =>
      apiPost<HotspotItemDto>(`/api/hotspots/${encodeURIComponent(id)}/bookmark`),
    angles: (id: string, accountId?: string | null) =>
      apiPost<HotspotAnglesResultDto>(`/api/hotspots/${encodeURIComponent(id)}/angles`, {
        ...(accountId === undefined || accountId === null ? {} : { accountId }),
      }),
    createProject: (
      id: string,
      input: { frameworkId?: string | null; accountId?: string | null },
    ) =>
      apiPost<import('../shared/types').ProjectDto>(
        `/api/hotspots/${encodeURIComponent(id)}/project`,
        input,
      ),
    config: () => apiGet<HotspotConfigDto>('/api/hotspots/config'),
    saveConfig: (input: HotspotConfigDto) =>
      apiRequest('/api/hotspots/config', {
        method: 'PUT',
        body: JSON.stringify(input),
      }) as Promise<IpcResult<HotspotConfigDto>>,
  },
  benchmark: {
    matrix: (creatorIds: string[]) =>
      apiPost<ComparisonMatrixDto>('/api/benchmark/matrix', { creatorIds }),
    compare: (creatorIds: string[], accountId?: string | null) =>
      apiPost<CompareResultDto>('/api/benchmark/compare', {
        creatorIds,
        ...(accountId === undefined || accountId === null ? {} : { accountId }),
      }),
    comparisons: () => apiGet<ComparisonSummaryDto[]>('/api/benchmark/comparisons'),
  },
};
