export type MaitianPlatform =
  'bilibili' | 'douyin' | 'xhs' | 'channels' | 'wechat' | 'youtube' | 'x';

export type LoginStatus = 'logged_in' | 'logged_out' | 'unknown';

export interface MaitianPlatformDefinition {
  platform: MaitianPlatform;
  label: string;
  loginUrl: string;
}

/** 7 平台定义：仅保留平台身份与真实登录页 URL，采集逻辑在 platforms/ 独立模块。 */
export const MAITIAN_PLATFORMS: ReadonlyArray<MaitianPlatformDefinition> = [
  { platform: 'bilibili', label: 'B站', loginUrl: 'https://member.bilibili.com/platform/home' },
  { platform: 'douyin', label: '抖音', loginUrl: 'https://creator.douyin.com/' },
  { platform: 'xhs', label: '小红书', loginUrl: 'https://creator.xiaohongshu.com/login' },
  { platform: 'channels', label: '视频号', loginUrl: 'https://channels.weixin.qq.com/' },
  { platform: 'wechat', label: '公众号', loginUrl: 'https://mp.weixin.qq.com/' },
  { platform: 'youtube', label: 'YouTube', loginUrl: 'https://studio.youtube.com/' },
  { platform: 'x', label: 'X', loginUrl: 'https://x.com/home' },
];

export const PLATFORM_BY_ID: Record<MaitianPlatform, MaitianPlatformDefinition> =
  Object.fromEntries(
    MAITIAN_PLATFORMS.map((definition) => [definition.platform, definition]),
  ) as Record<MaitianPlatform, MaitianPlatformDefinition>;

export interface MaitianPlatformState {
  platform: MaitianPlatform;
  label: string;
  enabled: boolean;
  loginStatus: LoginStatus;
  accountNickname: string | null;
  platformUid: string | null;
  avatarUrl: string | null;
  followers: number | null;
  workCount: number;
  lastCheckedAt: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
  updatedAt: string;
}

export interface DoctorResultItem {
  platform: MaitianPlatform;
  label: string;
  status: LoginStatus;
  nickname: string | null;
  reason: string;
}

export interface DoctorResult {
  checkedAt: string;
  browserAvailable: boolean;
  items: DoctorResultItem[];
}

export interface FollowerCollectResult {
  platform: MaitianPlatform;
  label: string;
  followers: number | null;
  nickname: string | null;
  error: string | null;
  collectedAt: string;
}

export interface WorkCollectResultItem {
  platform: MaitianPlatform;
  label: string;
  collected: number;
  inserted: number;
  error: string | null;
}

export interface MaitianWork {
  id: string;
  platform: string;
  platformItemId: string;
  title: string;
  url: string | null;
  publishedAt: string | null;
  views: number | null;
  likes: number | null;
  collects: number | null;
  comments: number | null;
  shares: number | null;
  collectedAt: string;
}

export interface PlatformSyncResult {
  platform: MaitianPlatform;
  label: string;
  check: {
    status: LoginStatus;
    nickname: string | null;
    reason: string | null;
  };
  followers: {
    total: number;
    historyDays: number;
    error: string | null;
  } | null;
  works: {
    collected: number;
    inserted: number;
    error: string | null;
  } | null;
  channelAccountId: string | null;
  syncedAt: string;
}

export interface PlatformReviewSlice {
  platform: string;
  label: string;
  views: number;
  sharePct: number;
  engagementRate: number | null;
  deltaPct: number | null;
}

export interface EpisodeReviewSummary {
  milestoneDay: number;
  generatedAt: string;
  workCount: number;
  totalViews: number;
  platforms: PlatformReviewSlice[];
  topWorks: Array<{ platform: string; title: string; views: number | null }>;
  previousTotalViews: number | null;
  deltaPct: number | null;
}

export interface EpisodeReview {
  id: string;
  projectId: string | null;
  milestoneDay: number;
  summary: EpisodeReviewSummary;
  aiInsight: { conclusion: string; insights: string[]; actions: string[] } | null;
  aiError?: string | null;
  notifiedFeishu: boolean;
  createdAt: string;
}

export interface MaitianSchedule {
  dailyCollect: boolean;
  time: string;
  autoReview: boolean;
}

export interface FaststartCheck {
  filePath: string;
  isFaststart: boolean;
  atomOrder: string[];
  moovBeforeMdat: boolean;
  fileBytes: number;
}
