import type {
  CompareResultDto,
  HotspotAnglesResultDto,
  HotspotConfigDto,
  HotspotItemDto,
  HotspotRefreshResultDto,
  HotspotSourceDto,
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
