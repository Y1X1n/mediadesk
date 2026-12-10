import { MediaDeskError } from '../infra/errors.js';
import { assertSafeUrl, safeFetchText } from '../infra/ssrf.js';
import type { ChromiumCdpDriver } from '../browser/cdp-driver.js';
import { logger } from '../infra/logger.js';
import { extractReadableContent, type ExtractedPage } from './readability.js';

export interface FetchedPage extends ExtractedPage {
  fetchedBy: 'chromium' | 'http_fallback';
}

const MIN_CONTENT_LENGTH = 120;

/**
 * 一层：安全直连 HTTP + Readability。
 * 二层：HTTP 401/403/503 或正文 < 120 字符（典型 SPA 壳/知乎/小红书/微信动态页）时，
 * 若专用 Chromium 可用则后台真实渲染后重新提取 article / main / #js_content / body。
 */
export async function fetchPageWithChromium(
  cdp: ChromiumCdpDriver,
  rawUrl: string,
): Promise<FetchedPage> {
  const url = await assertSafeUrl(rawUrl);
  const target = url.toString();

  let httpError: string | null = null;
  let httpPage: FetchedPage | null = null;
  try {
    const fetched = await safeFetchText(target, { maxBytes: 3_000_000 });
    const extracted = extractReadableContent(fetched.text, fetched.url || target);
    if (extracted.contentMarkdown.trim().length >= MIN_CONTENT_LENGTH) {
      return { ...extracted, fetchedBy: 'http_fallback' };
    }
    httpPage = { ...extracted, fetchedBy: 'http_fallback' };
  } catch (error) {
    httpError = error instanceof Error ? error.message : String(error);
    logger.info('HTTP 直连抓取失败，尝试专用 Chromium 渲染兜底', { url: url.hostname, httpError });
  }

  try {
    const rendered = await cdp.withTab(
      target,
      async (tab) => {
        await cdp.detectHumanGate(tab, 'web');
        await tab.waitForValue<boolean>(
          `(() => {
            const ready = document.readyState === 'complete';
            const text = document.body ? document.body.innerText.trim().length : 0;
            return ready && text > ${MIN_CONTENT_LENGTH};
          })()`,
          { timeoutMs: 12_000, intervalMs: 500, accept: (value) => value === true },
        );
        const html = await tab.evaluate<string>(
          `(() => {
            const main =
              document.querySelector('article') ||
              document.querySelector('main') ||
              document.querySelector('#js_content') ||
              document.querySelector('.rich_media_content') ||
              document.body;
            const outer = document.documentElement ? document.documentElement.outerHTML : '';
            return main && main !== document.body ? main.outerHTML + outer : outer;
          })()`,
        );
        const currentUrl = await tab.currentUrl();
        const extracted = extractReadableContent(html, currentUrl);
        if (extracted.contentMarkdown.trim().length < MIN_CONTENT_LENGTH) {
          throw new MediaDeskError(
            'ERR_PROVIDER_REQUEST',
            'Chromium 渲染后正文仍不足（可能需要登录或页面未加载）。',
          );
        }
        return { ...extracted, fetchedBy: 'chromium' as const };
      },
      { rateLimitKey: `research:${url.hostname}`, initialWaitMs: 600, timeoutMs: 35_000 },
    );
    return rendered;
  } catch (error) {
    if (error instanceof MediaDeskError && error.code === 'ERR_NEEDS_HUMAN_ACTION') {
      throw error;
    }
    const renderError = error instanceof Error ? error.message : String(error);
    if (httpPage !== null) {
      return httpPage;
    }
    throw new MediaDeskError(
      'ERR_PROVIDER_REQUEST',
      `HTTP 与 Chromium 均未提取到正文：${renderError}`,
      httpError === null ? '可打开专用 Chromium 完成登录/验证后重试。' : `HTTP 错误：${httpError}`,
    );
  }
}
