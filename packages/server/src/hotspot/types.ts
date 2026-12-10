export interface HotItem {
  title: string;
  url: string | null;
  summary: string;
  hotScoreText: string;
  hotScoreNum: number | null;
  rank: number;
}

export interface HotspotSource {
  id: string;
  name: string;
  kind: 'builtin_hot' | 'rss';
  adapterKey: string;
  url: string | null;
  enabled: boolean;
  lastFetchedAt: string | null;
  lastError: string | null;
  createdAt: string;
}

export interface HotspotItem {
  id: string;
  sourceId: string;
  sourceName: string;
  sourceKey: string;
  title: string;
  titleHash: string;
  url: string | null;
  hotScoreText: string;
  hotScoreNum: number | null;
  rankNow: number | null;
  rankDelta: number | null;
  summary: string;
  relevanceScore: number;
  matchedKeywords: string[];
  firstSeenAt: string;
  lastSeenAt: string;
  isBookmarked: boolean;
}

export interface HotspotConfig {
  intervalMinutes: 0 | 30 | 120 | 360;
  keywords: string[];
}

export const DEFAULT_HOTSPOT_CONFIG: HotspotConfig = {
  intervalMinutes: 0,
  keywords: [],
};

export interface HotspotAngle {
  title: string;
  angle: string;
  whyItWorks: string;
  frameworkId: string;
  factHints: string[];
}

export interface HotspotAnglesResult {
  hotspot: HotspotItem;
  angles: HotspotAngle[];
}

export const BUILTIN_SOURCES: ReadonlyArray<{
  id: string;
  name: string;
  adapterKey: string;
  url: string | null;
}> = [
  { id: 'src-douyin', name: '抖音热点', adapterKey: 'douyin_hot', url: null },
  { id: 'src-bilibili', name: 'B站热门', adapterKey: 'bilibili_hot', url: null },
  { id: 'src-weibo', name: '微博热搜', adapterKey: 'weibo_hot', url: null },
  { id: 'src-zhihu', name: '知乎热榜', adapterKey: 'zhihu_hot', url: null },
  { id: 'src-baidu', name: '百度热搜', adapterKey: 'baidu_hot', url: null },
  { id: 'src-kr36', name: '36氪快讯', adapterKey: 'kr36_flash', url: 'https://36kr.com/feed' },
  { id: 'src-github', name: 'GitHub Trending', adapterKey: 'github_trending', url: null },
  { id: 'src-hackernews', name: 'Hacker News', adapterKey: 'hackernews', url: null },
];
