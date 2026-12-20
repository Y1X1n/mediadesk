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
  editorialPlatform?: string;
}

export type TrendChange = 'baseline' | 'new' | 'back' | 'same' | 'up' | 'down' | 'out';
export interface HotspotEvidence {
  id: string;
  boardId: string;
  board: string;
  title: string;
  url: string;
  summary?: string;
  position: number;
  observedAt: string;
  revision?: string;
}

export interface HotspotReport {
  revision: string;
  state: 'empty' | 'ready';
  actions: 'shortlist'[];
  issues: string[];
  since: string;
  asOf: string;
  boards: number;
  total: number;
  multiSource: number;
  groups: Array<{
    title: string;
    sourceCount: number;
    heat: number;
    evidence: HotspotEvidence[];
  }>;
}

export interface TopicTrace {
  feedId: string;
  name: string;
  title: string;
  url: string;
  lastSeen: string;
  best: number;
  current: number;
  matched: number;
  total: number;
}
export interface TrendItem {
  summary?: string;
  id: string;
  title: string;
  url: string;
  platform?: string;
  change: TrendChange;
  position: number;
  best: number;
  delta: number;
  samples: number;
  history: number[];
}
export interface TrendReport {
  feedId: string;
  times: string[];
  items: TrendItem[];
}
export interface NewsRefreshResultDto {
  unchanged: number;
  fetchedFeeds: number;
  newItems: number;
  failed: Array<{ feedId: string; name: string; error: string }>;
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
