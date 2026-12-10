import { MediaDeskError } from '../../infra/errors.js';
import { assertSafeUrl } from '../../infra/ssrf.js';
import type { AppContext } from '../context.js';
import { asRecord, readOptionalString, readString } from './util.js';
import type { LegacyHandler } from './settings.js';

export function createBrowserHandlers(ctx: AppContext): Map<string, LegacyHandler> {
  const handlers = new Map<string, LegacyHandler>();
  handlers.set('browser.status', async () => ctx.cdp.status());
  handlers.set('browser.detect', async () => ({
    candidates: ctx.cdp.candidateList(),
    configuredPath: ctx.cdp.browserPath,
    port: ctx.cdp.port,
    profileDir: ctx.cdp.profileDir,
  }));
  handlers.set('browser.launch', async (payload) => {
    const record = payload === undefined || payload === null ? {} : asRecord(payload);
    return ctx.cdp.ensureBrowser({ foreground: record['foreground'] === true });
  });
  handlers.set('browser.foreground', async () => {
    await ctx.cdp.bringToFront();
    return { foregrounded: true };
  });
  handlers.set('browser.openTab', async (payload) => {
    const record = asRecord(payload);
    const url = readString(record, 'url');
    await assertSafeUrl(url);
    return ctx.cdp.openVisibleTab(url);
  });
  handlers.set('browser.check', async () => {
    const status = await ctx.cdp.status();
    if (!status.running) {
      throw new MediaDeskError(
        'ERR_UNSUPPORTED',
        status.error ?? '专用 Chromium 未运行，请先启动。',
      );
    }
    return {
      ok: true,
      browserVersion: status.browserVersion,
      port: status.port,
      webSocketDebuggerUrl: status.webSocketDebuggerUrl,
    };
  });
  handlers.set('browser.openLogin', async (payload) => {
    const platform = readOptionalString(asRecord(payload), 'platform') ?? 'bilibili';
    const urls: Record<string, string> = {
      bilibili: 'https://member.bilibili.com/platform/home',
      douyin: 'https://creator.douyin.com/',
      xhs: 'https://creator.xiaohongshu.com/',
      channels: 'https://channels.weixin.qq.com/',
      wechat: 'https://mp.weixin.qq.com/',
      youtube: 'https://studio.youtube.com/',
      x: 'https://x.com/',
    };
    const url = urls[platform];
    if (url === undefined) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知平台：${platform}`);
    }
    await assertSafeUrl(url);
    return ctx.cdp.openVisibleTab(url);
  });
  return handlers;
}
