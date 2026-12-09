import { expect, test } from 'vitest';
import { isAllowedPortalUrl, resolvePortalUrl } from '../src/main/portal-urls.js';

test('7 大官方创作者后台白名单精确映射', () => {
  const expected = ['wechat', 'xiaohongshu', 'douyin', 'channels', 'bilibili', 'youtube', 'x'];
  for (const platform of expected) {
    const url = resolvePortalUrl(platform);
    expect(url).not.toBeNull();
    expect(url?.startsWith('https://')).toBe(true);
  }
  expect(resolvePortalUrl('unknown-platform')).toBeNull();
});

test('官方后台窗口仅允许白名单 https 域及其子域', () => {
  expect(isAllowedPortalUrl('https://mp.weixin.qq.com/cgi-bin/home', 'wechat')).toBe(true);
  expect(isAllowedPortalUrl('https://creator.douyin.com/creator-micro/home', 'douyin')).toBe(true);
  expect(isAllowedPortalUrl('http://creator.douyin.com/', 'douyin')).toBe(false);
  expect(isAllowedPortalUrl('https://evil.example.com/', 'douyin')).toBe(false);
  expect(isAllowedPortalUrl('https://studio.youtube.com/channel/1', 'youtube')).toBe(true);
  expect(isAllowedPortalUrl('javascript:alert(1)', 'youtube')).toBe(false);
});
