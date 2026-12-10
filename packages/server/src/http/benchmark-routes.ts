import type { IncomingMessage, ServerResponse } from 'node:http';
import { MediaDeskError } from '../infra/errors.js';
import type { AppContext } from './context.js';
import { readJsonBody, sendError, sendOk } from './http-utils.js';
import { optionalNumberOrNull, readOptionalString, readString } from './handlers/util.js';

function creatorIdsOf(body: Record<string, unknown>): string[] {
  const raw = body['creatorIds'];
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 5) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', '横向对比必须勾选 2-5 个对标账号。');
  }
  const ids = raw.map((item) => {
    if (typeof item !== 'string' || item.trim().length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', 'creatorIds 必须是字符串数组。');
    }
    return item.trim();
  });
  return [...new Set(ids)];
}

/**
 * 对标账号 CDP 采集与横向对比 REST 契约：
 * POST /api/creators/resolve-add、POST /api/creators/:id/sync-cdp、
 * POST /api/benchmark/matrix、POST /api/benchmark/compare、GET /api/benchmark/comparisons。
 */
export async function handleBenchmarkRoutes(
  ctx: AppContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<boolean> {
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/creators') && !pathname.startsWith('/api/benchmark')) {
    return false;
  }
  try {
    if (pathname === '/api/creators/resolve-add' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const target = typeof body['url'] === 'string' ? body['url'] : '';
      sendOk(res, await ctx.engine.benchmark.addFromUrl(target));
      return true;
    }
    const syncMatch = /^\/api\/creators\/([^/]+)\/sync-cdp$/.exec(pathname);
    if (syncMatch !== null && req.method === 'POST') {
      sendOk(res, await ctx.engine.benchmark.syncViaCdp(syncMatch[1] ?? ''));
      return true;
    }
    const worksMatch = /^\/api\/creators\/([^/]+)\/works$/.exec(pathname);
    if (worksMatch !== null && req.method === 'POST') {
      const id = worksMatch[1] ?? '';
      const body = await readJsonBody(req);
      ctx.engine.creators.getCreator(id);
      const result = ctx.engine.creators.insertCollectedWorks(id, [
        {
          platformItemId: readOptionalString(body, 'platformItemId') ?? null,
          title: readString(body, 'title'),
          url: readOptionalString(body, 'url') ?? null,
          coverUrl: readOptionalString(body, 'coverUrl') ?? null,
          publishedAt: readOptionalString(body, 'publishedAt') ?? null,
          durationSec: optionalNumberOrNull(body, 'durationSec') ?? null,
          views: optionalNumberOrNull(body, 'views') ?? null,
          likes: optionalNumberOrNull(body, 'likes') ?? null,
          collects: optionalNumberOrNull(body, 'collects') ?? null,
          shares: optionalNumberOrNull(body, 'shares') ?? null,
          comments: optionalNumberOrNull(body, 'comments') ?? null,
        },
      ]);
      sendOk(res, result, 201);
      return true;
    }
    const overviewMatch = /^\/api\/creators\/([^/]+)\/overview$/.exec(pathname);
    if (overviewMatch !== null && req.method === 'GET') {
      const metric = url.searchParams.get('metric');
      sendOk(
        res,
        ctx.engine.creators.getDetail(
          overviewMatch[1] ?? '',
          metric === 'likes' || metric === 'collects' || metric === 'comments' ? metric : 'views',
        ),
      );
      return true;
    }
    if (pathname === '/api/benchmark/matrix' && req.method === 'POST') {
      const body = await readJsonBody(req);
      sendOk(res, ctx.engine.benchmark.matrix(creatorIdsOf(body)));
      return true;
    }
    if (pathname === '/api/benchmark/compare' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const accountId = typeof body['accountId'] === 'string' ? body['accountId'] : null;
      sendOk(res, await ctx.engine.benchmark.compare(creatorIdsOf(body), accountId), 201);
      return true;
    }
    if (pathname === '/api/benchmark/comparisons' && req.method === 'GET') {
      sendOk(res, ctx.engine.benchmark.listComparisons());
      return true;
    }
    return false;
  } catch (error) {
    sendError(res, error);
    return true;
  }
}
