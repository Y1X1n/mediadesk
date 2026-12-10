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
  { id: 'src-zhihu', name: '知乎热榜', adapterKey: 'zhihu_hot', url: 'https://api.zhihu.com/topstory/hot-list?limit=50' },
  { id: 'src-douyin', name: '抖音热榜', adapterKey: 'douyin_hot', url: 'https://www.iesdouyin.com/web/api/v2/hotsearch/billboard/word/' },
  { id: 'src-bilibili', name: 'B站热门', adapterKey: 'bilibili_hot', url: 'https://api.bilibili.com/x/web-interface/popular?ps=30&pn=1' },
  { id: 'src-bilibili-search', name: 'B站热搜', adapterKey: 'bilibili_search', url: 'https://s.search.bilibili.com/main/hotword' },
  { id: 'src-weibo', name: '微博热搜', adapterKey: 'weibo_hot', url: 'https://weibo.com/ajax/side/hotSearch' },
  { id: 'src-baidu', name: '百度热搜', adapterKey: 'baidu_hot', url: 'https://top.baidu.com/api/board?platform=wise&tab=realtime' },
  { id: 'src-toutiao', name: '今日头条热榜', adapterKey: 'toutiao_hot', url: 'https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc' },
  { id: 'src-kr36', name: '36氪快讯', adapterKey: 'kr36_flash', url: 'https://gateway.36kr.com/api/mis/nav/newsflash/flow' },
  { id: 'src-thepaper', name: '澎湃热榜', adapterKey: 'thepaper_hot', url: 'https://cache.thepaper.cn/contentapi/wwwIndex/rightSidebar' },
  { id: 'src-juejin', name: '掘金热榜', adapterKey: 'juejin_hot', url: 'https://api.juejin.cn/content_api/v1/content/article_rank?category_id=1&type=hot' },
  { id: 'src-ithome', name: 'IT之家资讯', adapterKey: 'ithome_rss', url: 'https://www.ithome.com/rss/' },
  { id: 'src-sspai', name: '少数派', adapterKey: 'sspai_rss', url: 'https://sspai.com/feed' },
  { id: 'src-github', name: 'GitHub Trending', adapterKey: 'github_trending', url: 'https://github.com/trending?since=daily' },
  { id: 'src-hackernews', name: 'Hacker News', adapterKey: 'hackernews', url: 'https://hacker-news.firebaseio.com/v0/topstories.json' },
];
