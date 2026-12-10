import type { IncomingMessage, ServerResponse } from 'node:http';
import { MediaDeskError } from '../infra/errors.js';
import type { AppContext } from './context.js';
import { readJsonBody, sendError, sendOk } from './http-utils.js';
import { fetchPageWithChromium } from '../research/fetch-page.js';
import type { SearchBackend } from '../research/web-search.js';
import { platformOfHost, type ResolvedContentItem } from '../resolver/share.js';

function platformOfUrl(rawUrl: string): ResolvedContentItem['platform'] {
  try {
    return platformOfHost(new URL(rawUrl).hostname);
  } catch {
    return 'web';
  }
}

/**
 * 需求 1/2 REST：分享链接解析、真实 DOM 全文抓取、多引擎搜索与批量入库。
 */
export async function handleResearchRoutes(
  ctx: AppContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<boolean> {
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/research') && !pathname.startsWith('/api/resolver/')) {
    return false;
  }
  try {
    if (pathname === '/api/research/search' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const query = typeof body['query'] === 'string' ? body['query'] : '';
      const count = typeof body['count'] === 'number' ? body['count'] : 10;
      const backendRaw = body['backend'];
      const backend: SearchBackend | undefined =
        backendRaw === 'searxng' || backendRaw === 'chromium' || backendRaw === 'deepseek'
          ? backendRaw
          : undefined;
      sendOk(
        res,
        await ctx.engine.research.search({
          query,
          count,
          ...(backend === undefined ? {} : { backend }),
        }),
      );
      return true;
    }
    if (pathname === '/api/research/fetch' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const target = typeof body['url'] === 'string' ? body['url'] : '';
      if (target.length === 0) {
        throw new MediaDeskError('ERR_INVALID_ARGUMENT', '缺少 url。');
      }
      sendOk(res, await fetchPageWithChromium(ctx.cdp, target));
      return true;
    }
    if (pathname === '/api/research/save-to-references' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const rawItems = body['items'];
      if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > 5) {
        throw new MediaDeskError('ERR_INVALID_ARGUMENT', '请勾选 1-5 条要抓取全文的资料。');
      }
      const saved: Array<{ referenceId: string; title: string; url: string; fetchedBy: string }> =
        [];
      const failed: Array<{ url: string; message: string }> = [];
      for (const raw of rawItems) {
        const record =
          typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
        const target = typeof record['url'] === 'string' ? record['url'] : '';
        if (target.length === 0) {
          failed.push({ url: '', message: '缺少 url' });
          continue;
        }
        try {
          const page = await fetchPageWithChromium(ctx.cdp, target);
          const hintTitle = typeof record['title'] === 'string' ? record['title'] : '';
          const item: ResolvedContentItem = {
            platform: platformOfUrl(page.canonicalUrl || target),
            kind: 'item',
            canonicalUrl: page.canonicalUrl || target,
            itemId: null,
            title: page.title.length > 0 ? page.title : hintTitle || '未命名资料',
            author: page.author,
            authorId: null,
            authorAvatar: null,
            coverUrl: null,
            durationSec: null,
            metrics: {
              views: null,
              likes: null,
              collects: null,
              comments: null,
              shares: null,
              fans: null,
            },
            description: page.excerpt,
            ...(page.publishedAt === null ? {} : { publishedAt: page.publishedAt }),
            transcript: page.contentMarkdown,
            transcriptSource: 'article_body',
            audioUrl: null,
            status: 'ok',
            missingHints: [],
            sourceLayer: page.fetchedBy === 'chromium' ? 'chromium' : 'html_meta',
          };
          const reference = ctx.engine.radar.insertResolvedItem(item);
          saved.push({
            referenceId: reference.id,
            title: reference.title,
            url: reference.url ?? target,
            fetchedBy: page.fetchedBy,
          });
        } catch (error) {
          failed.push({
            url: target,
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }
      sendOk(res, { saved, failed }, saved.length > 0 ? 201 : 200);
      return true;
    }
    if (pathname === '/api/research/config' && req.method === 'GET') {
      sendOk(res, ctx.engine.research.config());
      return true;
    }
    if (pathname === '/api/resolver/resolve' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const rawInput = typeof body['rawInput'] === 'string' ? body['rawInput'] : '';
      const extractTranscript = body['extractTranscript'] === true;
      sendOk(res, await ctx.engine.resolver.resolve(rawInput, { extractTranscript }));
      return true;
    }
    return false;
  } catch (error) {
    sendError(res, error);
    return true;
  }
}
