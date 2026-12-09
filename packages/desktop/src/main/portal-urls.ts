export const PORTAL_URLS: Readonly<Record<string, string>> = {
  wechat: 'https://mp.weixin.qq.com/',
  xiaohongshu: 'https://creator.xiaohongshu.com/',
  douyin: 'https://creator.douyin.com/',
  channels: 'https://channels.weixin.qq.com/',
  bilibili: 'https://member.bilibili.com/',
  youtube: 'https://studio.youtube.com/',
  x: 'https://x.com/',
};

export function resolvePortalUrl(platform: string): string | null {
  return PORTAL_URLS[platform] ?? null;
}

export function isAllowedPortalUrl(url: string, platform: string): boolean {
  const allowed = resolvePortalUrl(platform);
  if (allowed === null) {
    return false;
  }
  try {
    const target = new URL(url);
    const allowedUrl = new URL(allowed);
    if (target.protocol !== 'https:') {
      return false;
    }
    return (
      target.hostname === allowedUrl.hostname || target.hostname.endsWith(`.${allowedUrl.hostname}`)
    );
  } catch {
    return false;
  }
}
