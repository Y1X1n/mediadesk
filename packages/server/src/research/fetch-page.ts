import { MediaDeskError } from '../infra/errors.js';
import { assertSafeUrl, safeFetchText } from '../infra/ssrf.js';
import type { ChromiumCdpDriver } from '../browser/cdp-driver.js';
import { logger } from '../infra/logger.js';
import { extractReadableContent, type ExtractedPage } from './readability.js';

export interface FetchedPage extends ExtractedPage {
  fetchedBy: 'chromium' | 'http_fallback';
}

/**
 * 先用专用 Chromium 真实渲染等待主内容稳定，再跑 Readability；
 * 未安装/临时不可用时诚实降级到安全 HTTP 并标注 fetchedBy，绝不静默返回空字符串。
 */
export async function fetchPageWithChromium(
  cdp: ChromiumCdpDriver,
  rawUrl: string,
): Promise<FetchedPage> {
  const url = await assertSafeUrl(rawUrl);
  try {
    const page = await cdp.withTab(
      url.toString(),
      async (tab) => {
        await cdp.detectHumanGate(tab, 'web');
        await tab.waitFor('document.readyState === "complete"', 12_000);
        const stable = await tab.waitFor(
          '(document.body && document.body.innerText.trim().length > 120)',
          8_000,
        );
        if (!stable) {
          logger.info('Chromium 正文稳定等待超时，继续读取当前 DOM', { url: url.hostname });
        }
        await new Promise((resolve) => setTimeout(resolve, 600));
        const html = await tab.evaluate<string>(
          '(document.documentElement ? document.documentElement.outerHTML : "")',
        );
        const currentUrl = await tab.currentUrl();
        const extracted = extractReadableContent(html, currentUrl);
        if (extracted.contentMarkdown.trim().length < 80) {
          throw new MediaDeskError(
            'ERR_PROVIDER_REQUEST',
            'Chromium 渲染后正文仍为空（可能需要登录或页面未加载）。',
          );
        }
        return { ...extracted, fetchedBy: 'chromium' as const };
      },
      { rateLimitKey: `research:${url.hostname}`, waitMs: 800, timeoutMs: 35_000 },
    );
    return page;
  } catch (error) {
    if (error instanceof MediaDeskError && error.code === 'ERR_NEEDS_HUMAN_ACTION') {
      throw error;
    }
    const fetched = await safeFetchText(url.toString(), { maxBytes: 3_000_000 });
    const extracted = extractReadableContent(fetched.text, fetched.url || url.toString());
    if (extracted.contentMarkdown.trim().length === 0) {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        `HTTP 降级也未提取到正文：${error instanceof Error ? error.message : String(error)}`,
        '可打开专用 Chromium 完成登录/验证后重试。',
      );
    }
    return { ...extracted, fetchedBy: 'http_fallback' };
  }
}
