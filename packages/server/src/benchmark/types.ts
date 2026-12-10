export interface CollectedProfile {
  platform: string;
  uid: string | null;
  name: string;
  profileUrl: string;
  avatarUrl: string | null;
  bio: string;
  ipLocation: string | null;
  followers: number | null;
  totalLikes: number | null;
  totalWorks: number | null;
}

export interface CollectedWork {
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
}

export interface CollectorResult {
  profile: CollectedProfile;
  works: CollectedWork[];
  source: 'bilibili-api' | 'chromium' | 'youtube-api';
}

export interface CreatorMatrixRow {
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

export interface ComparisonMatrix {
  rows: CreatorMatrixRow[];
  best: {
    followers: string | null;
    sampleSize: string | null;
    monthlyCount: string | null;
    medianLikes: string | null;
    hitRate: string | null;
    commentLikeRatio: string | null;
  };
}

export interface DouyinRawWork {
  url: string;
  title: string;
  likesText: string;
  coverUrl: string | null;
  publishedText: string;
}

export interface DouyinRawProfile {
  pageUrl: string;
  nickname: string;
  bio: string;
  avatarUrl: string | null;
  statsText: string;
  renderFollowers?: number | null;
  renderLikes?: number | null;
  works: DouyinRawWork[];
}

/** YouTube 公开频道页 window.ytInitialData 原始 JSON 字符串。 */
export interface YoutubeInitialDataRaw {
  pageUrl: string;
  initialData: string;
}

export interface XhsRawWork {
  url: string;
  title: string;
  likesText: string;
  coverUrl: string | null;
  publishedText: string;
}

export interface XhsRawProfile {
  pageUrl: string;
  nickname: string;
  bio: string;
  avatarUrl: string | null;
  statsText: string;
  stateFans?: number | null;
  stateLiked?: number | null;
  works: XhsRawWork[];
}

export interface BilibiliSpaceRawWork {
  bvid: string;
  title: string;
  coverUrl: string | null;
  publishedText: string;
  viewsText: string;
  commentsText: string;
  durationText: string;
}

export interface BilibiliSpaceRawProfile {
  pageUrl: string;
  nickname: string;
  bio: string;
  avatarUrl: string | null;
  statsText: string;
  works: BilibiliSpaceRawWork[];
}
