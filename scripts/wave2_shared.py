import pathlib

p = pathlib.Path('packages/desktop/src/shared/types.ts')
s = p.read_text(encoding='utf-8')

# extend ReferenceDto
s = s.replace(
    """  isStarred: boolean;
  deconstruct: DeconstructResultDto | null;
  createdAt: string;
  updatedAt: string;
}""",
    """  isStarred: boolean;
  deconstruct: DeconstructResultDto | null;
  platform: string;
  category: string;
  coverUrl: string | null;
  durationSec: number | null;
  collects: number | null;
  status: string;
  transcript: string | null;
  createdAt: string;
  updatedAt: string;
}""",
)

dtos = '''export interface ParsedShareDto {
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
  keyword?: string;
  status?: string;
  starredOnly?: boolean;
  lowFansOnly?: boolean;
  sort?: 'latest' | 'likes' | 'collects' | 'fans';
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
}

export interface NewsRefreshResultDto {
  fetchedFeeds: number;
  newItems: number;
  failed: Array<{ feedId: string; name: string; error: string }>;
}

export interface CreatorDto {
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
  last30Count: number;
  series: Array<{ date: string; value: number | null }>;
}

'''

s = s.replace('export interface MediadeskApi {', dtos + 'export interface MediadeskApi {')

s = s.replace(
    """  portal: {
    open(platform: string): Promise<IpcResult<{ opened: boolean; platform: string }>>;
  };""",
    """  portal: {
    open(platform: string): Promise<IpcResult<{ opened: boolean; platform: string }>>;
  };
  resolver: {
    parse(rawInput: string): Promise<IpcResult<ParsedShareDto>>;
    resolve(
      rawInput: string,
      extractTranscript?: boolean,
    ): Promise<IpcResult<ResolvedContentItemDto>>;
    resolveCreator(rawInput: string): Promise<IpcResult<ResolvedCreatorDto>>;
  };
  discover: {
    columns(): Promise<IpcResult<DiscoverColumnDto[]>>;
    list(filter: MaterialFilterDto): Promise<IpcResult<ReferenceDto[]>>;
    sync(column: string, query?: string): Promise<IpcResult<DiscoverSyncResultDto>>;
    setStatus(id: string, status: string): Promise<IpcResult<ReferenceDto>>;
    importResolved(item: ResolvedContentItemDto): Promise<IpcResult<ReferenceDto>>;
    exportCsv(filter: MaterialFilterDto): Promise<IpcResult<{ csv: string }>>;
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
    ): Promise<IpcResult<{ creator: CreatorDto; works: CreatorWorkDto[]; overview: CreatorOverviewDto }>>;
    addFromUrl(url: string): Promise<IpcResult<{ creator: CreatorDto; syncError: string | null }>>;
    addManual(input: {
      platform: string;
      name: string;
      uid?: string | null;
      profileUrl?: string | null;
      followers?: number | null;
    }): Promise<IpcResult<CreatorDto>>;
    delete(id: string): Promise<IpcResult<{ deleted: boolean }>>;
    syncWorks(id: string): Promise<IpcResult<{ synced: number; inserted: number }>>;
    importWorksCsv(id: string): Promise<IpcResult<{ rows: number; inserted: number; failed: number } | null>>;
  };""",
)

s = s.replace(
    """  portalOpen: 'portal:open',
} as const;""",
    """  portalOpen: 'portal:open',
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
} as const;""",
)

p.write_text(s, encoding='utf-8')
print('shared wave2 patched')