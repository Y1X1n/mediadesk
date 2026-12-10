import type { IncomingMessage, ServerResponse } from 'node:http';
import { MediaDeskError } from '../infra/errors.js';
import type { AppContext } from './context.js';
import { readJsonBody, sendError, sendOk } from './http-utils.js';
import type { HotspotConfig } from '../hotspot/types.js';

function numberQuery(value: string | null): number | undefined {
  if (value === null || value.trim().length === 0) {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * 需求 4 REST：12 源热点（并发 5 路）、定时采集、赛道打分、书签与 AI 借势选题。
 */
export async function handleHotspotRoutes(
  ctx: AppContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<boolean> {
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/hotspots')) {
    return false;
  }
  try {
    if (pathname === '/api/hotspots/sources' && req.method === 'GET') {
      sendOk(res, ctx.engine.hotspot.listSources());
      return true;
    }
    if (pathname === '/api/hotspots/sources' && req.method === 'POST') {
      const body = await readJsonBody(req);
      sendOk(
        res,
        ctx.engine.hotspot.upsertRssSource({
          ...(typeof body['id'] === 'string' ? { id: body['id'] } : {}),
          name: typeof body['name'] === 'string' ? body['name'] : '',
          url: typeof body['url'] === 'string' ? body['url'] : '',
          enabled: body['enabled'] !== false,
        }),
        201,
      );
      return true;
    }
    const sourceMatch = /^\/api\/hotspots\/sources\/([^/]+)$/.exec(pathname);
    if (sourceMatch !== null && req.method === 'PUT') {
      const body = await readJsonBody(req);
      sendOk(
        res,
        ctx.engine.hotspot.setSourceEnabled(sourceMatch[1] ?? '', body['enabled'] !== false),
      );
      return true;
    }
    if (pathname === '/api/hotspots/refresh' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const idsRaw = body['sourceIds'];
      const sourceIds = Array.isArray(idsRaw)
        ? idsRaw.filter((id): id is string => typeof id === 'string')
        : undefined;
      sendOk(res, await ctx.engine.hotspot.refresh(sourceIds));
      return true;
    }
    if (pathname === '/api/hotspots/items' && req.method === 'GET') {
      const minRelevance = numberQuery(url.searchParams.get('minRelevance'));
      const limit = numberQuery(url.searchParams.get('limit'));
      sendOk(
        res,
        ctx.engine.hotspot.listItems({
          ...(url.searchParams.get('sourceId') === null
            ? {}
            : { sourceId: url.searchParams.get('sourceId') ?? '' }),
          ...(url.searchParams.get('keyword') === null
            ? {}
            : { keyword: url.searchParams.get('keyword') ?? '' }),
          ...(minRelevance === undefined ? {} : { minRelevance }),
          ...(url.searchParams.get('bookmarked') === '1' ? { bookmarkedOnly: true } : {}),
          ...(limit === undefined ? {} : { limit }),
        }),
      );
      return true;
    }
    const bookmarkMatch = /^\/api\/hotspots\/([^/]+)\/bookmark$/.exec(pathname);
    if (bookmarkMatch !== null && req.method === 'POST') {
      sendOk(res, ctx.engine.hotspot.toggleBookmark(bookmarkMatch[1] ?? ''));
      return true;
    }
    const anglesMatch = /^\/api\/hotspots\/([^/]+)\/angles$/.exec(pathname);
    if (anglesMatch !== null && req.method === 'POST') {
      const body = await readJsonBody(req);
      const accountId = typeof body['accountId'] === 'string' ? body['accountId'] : null;
      sendOk(res, await ctx.engine.hotspot.angles(anglesMatch[1] ?? '', accountId));
      return true;
    }
    const projectMatch = /^\/api\/hotspots\/([^/]+)\/project$/.exec(pathname);
    if (projectMatch !== null && req.method === 'POST') {
      const body = await readJsonBody(req);
      const hotspot = ctx.engine.hotspot.getItem(projectMatch[1] ?? '');
      const frameworkId = typeof body['frameworkId'] === 'string' ? body['frameworkId'] : null;
      const accountId = typeof body['accountId'] === 'string' ? body['accountId'] : null;
      const project = await ctx.engine.projects.create({
        title: hotspot.title.slice(0, 60),
        ...(accountId === null ? {} : { accountId }),
        goal: `热点借势：${hotspot.sourceName}`,
      });
      const attached =
        frameworkId === null
          ? project
          : await ctx.engine.projects.attachFramework(project.id, {
              frameworkId,
              factInputs: {},
            });
      sendOk(res, attached, 201);
      return true;
    }
    if (pathname === '/api/hotspots/config' && req.method === 'GET') {
      sendOk(res, ctx.engine.hotspot.config());
      return true;
    }
    if (pathname === '/api/hotspots/config' && req.method === 'PUT') {
      const body = await readJsonBody(req);
      const interval = body['intervalMinutes'];
      if (typeof interval !== 'number') {
        throw new MediaDeskError('ERR_INVALID_ARGUMENT', 'intervalMinutes 必须是数字。');
      }
      const keywordsRaw = body['keywords'];
      if (!Array.isArray(keywordsRaw) || keywordsRaw.some((item) => typeof item !== 'string')) {
        throw new MediaDeskError('ERR_INVALID_ARGUMENT', 'keywords 必须是字符串数组。');
      }
      sendOk(
        res,
        ctx.engine.hotspot.saveConfig({
          intervalMinutes: interval as HotspotConfig['intervalMinutes'],
          keywords: keywordsRaw as string[],
        }),
      );
      return true;
    }
    return false;
  } catch (error) {
    sendError(res, error);
    return true;
  }
}
