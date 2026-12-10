export type MaitianPlatform =
  'bilibili' | 'douyin' | 'xhs' | 'channels' | 'wechat' | 'youtube' | 'x';

export type LoginStatus = 'logged_in' | 'logged_out' | 'unknown';

export interface MaitianPlatformDefinition {
  platform: MaitianPlatform;
  label: string;
  loginUrl: string;
  checkUrl: string;
  followerUrl: string;
  worksUrl: string;
  positiveSelectors: string[];
  nicknameSelectors: string[];
  followerSelectors: string[];
  worksRowSelectors: string[];
}

export const MAITIAN_PLATFORMS: ReadonlyArray<MaitianPlatformDefinition> = [
  {
    platform: 'bilibili',
    label: 'B站',
    loginUrl: 'https://member.bilibili.com/platform/home',
    checkUrl: 'https://member.bilibili.com/platform/home',
    followerUrl: 'https://member.bilibili.com/platform/home',
    worksUrl: 'https://member.bilibili.com/platform/upload-manager/manuscript',
    positiveSelectors: ['.bili-avatar', '.user-avatar', '.nav-user-avatar', '.account-name'],
    nicknameSelectors: ['.nickname', '.user-name', '.account-name'],
    followerSelectors: ['.n-statistics', '.user-statistics', '.data-info', 'body'],
    worksRowSelectors: ['.manuscript-card', '.video-item', '.work-card', '.bcc-list-row'],
  },
  {
    platform: 'douyin',
    label: '抖音',
    loginUrl: 'https://creator.douyin.com/',
    checkUrl: 'https://creator.douyin.com/creator-micro/home',
    followerUrl: 'https://creator.douyin.com/creator-micro/home',
    worksUrl: 'https://creator.douyin.com/creator-micro/content/manage',
    positiveSelectors: ['[class*="semi-avatar"]', '[class*="user-name"]', '[class*="nickname"]'],
    nicknameSelectors: ['[class*="user-name"]', '[class*="nickname"]'],
    followerSelectors: ['[class*="data"]', '[class*="fans"]', 'body'],
    worksRowSelectors: ['[class*="content-card"]', '[class*="video-card"]', '[class*="work-card"]'],
  },
  {
    platform: 'xhs',
    label: '小红书',
    loginUrl: 'https://creator.xiaohongshu.com/',
    checkUrl: 'https://creator.xiaohongshu.com/creator/home',
    followerUrl: 'https://creator.xiaohongshu.com/creator/home',
    worksUrl: 'https://creator.xiaohongshu.com/creator/notes',
    positiveSelectors: ['.user-info', '.account-name', '[class*="avatar"]', '[class*="nickname"]'],
    nicknameSelectors: ['.user-name', '.account-name', '[class*="nickname"]'],
    followerSelectors: ['.user-data', '[class*="fans"]', '.data-card', 'body'],
    worksRowSelectors: ['.note-card', '[class*="note-item"]', '[class*="post-card"]'],
  },
  {
    platform: 'channels',
    label: '视频号',
    loginUrl: 'https://channels.weixin.qq.com/',
    checkUrl: 'https://channels.weixin.qq.com/platform',
    followerUrl: 'https://channels.weixin.qq.com/platform/account',
    worksUrl: 'https://channels.weixin.qq.com/platform/post/list',
    positiveSelectors: ['.account-info', '.nickname', '.weui-desktop-account', '[class*="avatar"]'],
    nicknameSelectors: ['.nickname', '.account-name', '[class*="nickname"]'],
    followerSelectors: ['.account-data', '[class*="fans"]', '.data-container', 'body'],
    worksRowSelectors: ['.post-item', '[class*="post-card"]', '[class*="feed-item"]'],
  },
  {
    platform: 'wechat',
    label: '公众号',
    loginUrl: 'https://mp.weixin.qq.com/',
    checkUrl: 'https://mp.weixin.qq.com/',
    followerUrl: 'https://mp.weixin.qq.com/',
    worksUrl: 'https://mp.weixin.qq.com/',
    positiveSelectors: [
      '#js_name',
      '.weui-desktop-account__info',
      '.account-name',
      '.profile_info',
    ],
    nicknameSelectors: ['#js_name', '.weui-desktop-account__nickname', '.account-name'],
    followerSelectors: ['.weui-desktop-account', '#js_fans', 'body'],
    worksRowSelectors: ['.weui-desktop-card', '.appmsg', '[class*="article-item"]'],
  },
  {
    platform: 'youtube',
    label: 'YouTube',
    loginUrl: 'https://studio.youtube.com/',
    checkUrl: 'https://studio.youtube.com/',
    followerUrl: 'https://studio.youtube.com/',
    worksUrl: 'https://studio.youtube.com/',
    positiveSelectors: ['#avatar-btn', 'ytcp-avatar', '#channel-title', '[id*="avatar"]'],
    nicknameSelectors: ['#channel-title', 'ytcp-account-name', '.account-name'],
    followerSelectors: ['#subscriber-count', 'ytcp-analytics', 'body'],
    worksRowSelectors: ['ytcp-video-row', '[class*="video-row"]'],
  },
  {
    platform: 'x',
    label: 'X',
    loginUrl: 'https://x.com/',
    checkUrl: 'https://x.com/home',
    followerUrl: 'https://x.com/home',
    worksUrl: 'https://x.com/home',
    positiveSelectors: [
      '[data-testid="SideNav_AccountSwitcher_Button"]',
      '[data-testid="AppTabBar_Profile_Link"]',
    ],
    nicknameSelectors: [
      '[data-testid="SideNav_AccountSwitcher_Button"] span',
      '[data-testid="UserName"]',
    ],
    followerSelectors: ['[data-testid="primaryColumn"]', 'body'],
    worksRowSelectors: ['article[data-testid="tweet"]', '[data-testid="cellInnerDiv"]'],
  },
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
  lastCheckedAt: string | null;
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
