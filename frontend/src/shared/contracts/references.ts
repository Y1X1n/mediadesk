import type { NewsItemDto } from './discovery';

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
  duplicateGroup?: string;
  duplicateCount?: number;
  duplicateReason?: DuplicateReasonDto;
}

export type DuplicateReasonDto = 'title' | 'content' | 'both';

export interface DuplicateItemDto {
  id: string;
  title: string;
  url: string;
  author: string;
  platform: string;
  source: string;
  views: number | null;
  likes: number | null;
  collects: number | null;
}

export interface DuplicateGroupDto {
  group: string;
  reason: DuplicateReasonDto;
  count: number;
  items: DuplicateItemDto[];
}

export interface DuplicatesResultDto {
  scope: 'live' | 'archived' | 'all';
  total: number;
  duplicateGroups: DuplicateGroupDto[];
  duplicateRowCount: number;
  rule: string;
}

export interface RadarFilterDto {
  archived?: boolean;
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

export interface DiscoverCreatorWorkDto {
  id: string;
  creatorId: string;
  creatorName: string;
  platform: string;
  title: string;
  url: string;
  coverUrl: string;
  publishedAt: string;
  views: number | null;
  likes: number | null;
  collects: number | null;
  comments: number | null;
  hasTranscript: boolean;
}
