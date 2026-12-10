import { assertSafeUrl } from '../../infra/ssrf.js';
import { MediaDeskError } from '../../infra/errors.js';
import type { AppContext } from '../context.js';
import { asRecord, readString } from './util.js';
import type { LegacyHandler } from './settings.js';

const PORTAL_URLS: Record<string, string> = {
  douyin: 'https://creator.douyin.com/',
  xiaohongshu: 'https://creator.xiaohongshu.com/',
  bilibili: 'https://member.bilibili.com/platform/home',
  channels: 'https://channels.weixin.qq.com/',
  wechat: 'https://mp.weixin.qq.com/',
  youtube: 'https://studio.youtube.com/',
  x: 'https://x.com/',
};

export function createPortalHandlers(ctx: AppContext): Map<string, LegacyHandler> {
  const handlers = new Map<string, LegacyHandler>();
  handlers.set('portal.open', async (payload) => {
    const platform = readString(asRecord(payload), 'platform');
    const url = PORTAL_URLS[platform];
    if (url === undefined) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知渠道：${platform}`);
    }
    await assertSafeUrl(url);
    await ctx.cdp.openVisibleTab(url);
    return { opened: true, platform };
  });
  handlers.set('portal.sessionStatus', async () => {
    // 登录态由麦田体检链路（Wave 4）落库，此处不臆造任何 true。
    return {};
  });
  return handlers;
}
