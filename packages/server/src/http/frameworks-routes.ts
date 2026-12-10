import type { IncomingMessage, ServerResponse } from 'node:http';
import { MediaDeskError } from '../infra/errors.js';
import type { AppContext } from './context.js';
import { readJsonBody, sendError, sendOk } from './http-utils.js';

/**
 * 编导文案框架库 REST 契约：
 * GET/POST /api/frameworks，PUT/DELETE /api/frameworks/:id，
 * POST /api/frameworks/from-breakdown/:refId，POST /api/frameworks/:id/generate-script。
 */
export async function handleFrameworkRoutes(
  ctx: AppContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<boolean> {
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/frameworks')) {
    return false;
  }
  const segments = pathname.split('/').filter((segment) => segment.length > 0);
  const tail = segments.slice(2);
  try {
    if (tail.length === 0) {
      if (req.method === 'GET') {
        sendOk(
          res,
          ctx.engine.frameworks.list({
            ...(url.searchParams.get('category') === null
              ? {}
              : { category: url.searchParams.get('category') ?? '' }),
            ...(url.searchParams.get('platform') === null
              ? {}
              : { platform: url.searchParams.get('platform') ?? '' }),
            ...(url.searchParams.get('keyword') === null
              ? {}
              : { keyword: url.searchParams.get('keyword') ?? '' }),
          }),
        );
        return true;
      }
      if (req.method === 'POST') {
        sendOk(res, ctx.engine.frameworks.create(await readJsonBody(req)), 201);
        return true;
      }
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '框架集合仅支持 GET / POST。');
    }
    if (tail[0] === 'from-breakdown' && tail.length === 2 && req.method === 'POST') {
      sendOk(res, ctx.engine.frameworks.fromBreakdown(tail[1] ?? ''), 201);
      return true;
    }
    const id = tail[0] ?? '';
    if (tail.length === 1) {
      if (req.method === 'GET') {
        sendOk(res, ctx.engine.frameworks.get(id));
        return true;
      }
      if (req.method === 'PUT') {
        sendOk(res, ctx.engine.frameworks.update(id, await readJsonBody(req)));
        return true;
      }
      if (req.method === 'DELETE') {
        ctx.engine.frameworks.delete(id);
        sendOk(res, { deleted: true });
        return true;
      }
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '单个框架仅支持 GET / PUT / DELETE。');
    }
    if (tail.length === 2 && tail[1] === 'duplicate' && req.method === 'POST') {
      sendOk(res, ctx.engine.frameworks.duplicate(id), 201);
      return true;
    }
    if (tail.length === 2 && tail[1] === 'generate-script' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const projectId = typeof body['projectId'] === 'string' ? body['projectId'] : '';
      const factsRaw = body['facts'];
      const facts: Record<string, string> = {};
      if (typeof factsRaw === 'object' && factsRaw !== null && !Array.isArray(factsRaw)) {
        for (const [key, value] of Object.entries(factsRaw as Record<string, unknown>)) {
          if (typeof value === 'string') {
            facts[key] = value;
          }
        }
      }
      const accountId = typeof body['accountId'] === 'string' ? body['accountId'] : null;
      sendOk(
        res,
        await ctx.engine.frameworks.generateFromFramework({
          projectId,
          frameworkId: id,
          facts,
          accountId,
        }),
      );
      return true;
    }
    throw new MediaDeskError('ERR_NOT_FOUND', `未找到框架接口：${req.method} ${pathname}`);
  } catch (error) {
    sendError(res, error);
    return true;
  }
}
