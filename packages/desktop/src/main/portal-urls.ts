export const PORTAL_URLS: Readonly<Record<string, string>> = {
  wechat: 'https://mp.weixin.qq.com/',
  xiaohongshu: 'https://creator.xiaohongshu.com/',
  douyin: 'https://creator.douyin.com/',
  channels: 'https://channels.weixin.qq.com/',
  bilibili: 'https://member.bilibili.com/',
  youtube: 'https://studio.youtube.com/',
  x: 'https://x.com/',
};

export const PORTAL_ALLOWED_DOMAINS: Readonly<Record<string, readonly string[]>> = {
  wechat: ['mp.weixin.qq.com', 'open.weixin.qq.com', 'weixin.qq.com', 'qq.com'],
  xiaohongshu: ['creator.xiaohongshu.com', 'xiaohongshu.com', 'xhslink.com'],
  douyin: [
    'creator.douyin.com',
    'douyin.com',
    'sso.douyin.com',
    'open.douyin.com',
    'bytedance.com',
    'snssdk.com',
  ],
  channels: [
    'channels.weixin.qq.com',
    'mp.weixin.qq.com',
    'open.weixin.qq.com',
    'weixin.qq.com',
    'qq.com',
  ],
  bilibili: ['member.bilibili.com', 'passport.bilibili.com', 'bilibili.com'],
  youtube: [
    'studio.youtube.com',
    'youtube.com',
    'accounts.google.com',
    'myaccount.google.com',
    'google.com',
  ],
  x: ['x.com', 'twitter.com', 'accounts.google.com', 'appleid.apple.com'],
};

export function resolvePortalUrl(platform: string): string | null {
  return PORTAL_URLS[platform] ?? null;
}

export function isAllowedPortalUrl(url: string, platform: string): boolean {
  const domains = PORTAL_ALLOWED_DOMAINS[platform];
  if (domains === undefined) {
    return false;
  }
  try {
    const target = new URL(url);
    if (target.protocol !== 'https:') {
      return false;
    }
    return domains.some(
      (domain) => target.hostname === domain || target.hostname.endsWith(`.${domain}`),
    );
  } catch {
    return false;
  }
}
