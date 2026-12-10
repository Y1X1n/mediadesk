import type { IncomingMessage, ServerResponse } from 'node:http';
import { MediaDeskError } from '../infra/errors.js';
import type { AppContext } from './context.js';
import { readJsonBody, sendError, sendOk } from './http-utils.js';
import type { MaitianSchedule } from '../maitian/types.js';

function platformsOf(body: Record<string, unknown>): string[] | undefined {
  const raw = body['platforms'];
  if (raw === undefined) {
    return undefined;
  }
  if (!Array.isArray(raw) || raw.some((item) => typeof item !== 'string')) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', 'platforms 必须是字符串数组。');
  }
  return raw as string[];
}

/**
 * 需求 3/5 REST：7 平台免 OAuth 体检、本人粉丝/作品采集、1/3/7 同龄复盘、
 * 飞书通知与麦田兼容 publish.json 工程导出（含 faststart 检查）。
 */
export async function handleMaitianRoutes(
  ctx: AppContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<boolean> {
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/maitian')) {
    return false;
  }
  try {
    if (pathname === '/api/maitian/platforms' && req.method === 'GET') {
      sendOk(res, ctx.engine.maitian.listPlatforms());
      return true;
    }
    const platformMatch = /^\/api\/maitian\/platforms\/([^/]+)$/.exec(pathname);
    if (platformMatch !== null && req.method === 'PUT') {
      const body = await readJsonBody(req);
      sendOk(res, ctx.engine.maitian.setEnabled(platformMatch[1] ?? '', body['enabled'] === true));
      return true;
    }
    const loginMatch = /^\/api\/maitian\/login\/([^/]+)$/.exec(pathname);
    if (loginMatch !== null && req.method === 'POST') {
      sendOk(res, await ctx.engine.maitian.openLogin(loginMatch[1] ?? ''));
      return true;
    }
    const loginPollMatch = /^\/api\/maitian\/login-poll\/([^/]+)$/.exec(pathname);
    if (loginPollMatch !== null && req.method === 'GET') {
      sendOk(res, await ctx.engine.maitian.loginPoll(loginPollMatch[1] ?? ''));
      return true;
    }
    const syncMatch = /^\/api\/maitian\/sync\/([^/]+)$/.exec(pathname);
    if (syncMatch !== null && req.method === 'POST') {
      sendOk(res, await ctx.engine.maitian.syncPlatform(syncMatch[1] ?? ''));
      return true;
    }
    if (pathname === '/api/maitian/sync-all' && req.method === 'POST') {
      sendOk(res, await ctx.engine.maitian.syncAll());
      return true;
    }
    if (pathname === '/api/maitian/doctor' && req.method === 'POST') {
      const body = await readJsonBody(req);
      sendOk(res, await ctx.engine.maitian.runDoctor(platformsOf(body)));
      return true;
    }
    if (pathname === '/api/maitian/collect/followers' && req.method === 'POST') {
      const body = await readJsonBody(req);
      sendOk(res, await ctx.engine.maitian.collectFollowers(platformsOf(body)));
      return true;
    }
    if (pathname === '/api/maitian/collect/works' && req.method === 'POST') {
      const body = await readJsonBody(req);
      sendOk(res, await ctx.engine.maitian.collectWorks(platformsOf(body)));
      return true;
    }
    if (pathname === '/api/maitian/works' && req.method === 'GET') {
      sendOk(res, ctx.engine.maitian.listWorks());
      return true;
    }
    if (pathname === '/api/maitian/follower-history' && req.method === 'GET') {
      sendOk(res, ctx.engine.maitian.listFollowerHistory());
      return true;
    }
    if (pathname === '/api/maitian/review/generate' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const milestoneRaw = body['milestoneDay'];
      if (typeof milestoneRaw !== 'number') {
        throw new MediaDeskError('ERR_INVALID_ARGUMENT', 'milestoneDay 必须是数字。');
      }
      sendOk(
        res,
        await ctx.engine.maitian.generateReview({
          milestoneDay: milestoneRaw,
          projectId: typeof body['projectId'] === 'string' ? body['projectId'] : null,
          notify: body['notify'] !== false,
        }),
        201,
      );
      return true;
    }
    if (pathname === '/api/maitian/reviews' && req.method === 'GET') {
      const projectId = url.searchParams.get('projectId');
      sendOk(
        res,
        ctx.engine.maitian.listReviews(
          projectId !== null && projectId.length > 0 ? projectId : null,
        ),
      );
      return true;
    }
    if (pathname === '/api/maitian/export-publish-project' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const projectId = typeof body['projectId'] === 'string' ? body['projectId'] : '';
      sendOk(
        res,
        await ctx.engine.maitian.exportPublishProject(projectId, {
          ...(typeof body['videoAssetId'] === 'string'
            ? { videoAssetId: body['videoAssetId'] }
            : {}),
          ...(typeof body['schedule'] === 'string' ? { schedule: body['schedule'] } : {}),
        }),
        201,
      );
      return true;
    }
    if (pathname === '/api/maitian/faststart/fix' && req.method === 'POST') {
      const body = await readJsonBody(req);
      sendOk(
        res,
        await ctx.engine.maitian.fixFaststart(
          typeof body['projectId'] === 'string' ? body['projectId'] : '',
          typeof body['relPath'] === 'string' ? body['relPath'] : '',
        ),
      );
      return true;
    }
    if (pathname === '/api/maitian/feishu' && req.method === 'GET') {
      sendOk(res, await ctx.engine.maitian.feishuInfo());
      return true;
    }
    if (pathname === '/api/maitian/feishu' && req.method === 'PUT') {
      const body = await readJsonBody(req);
      sendOk(
        res,
        await ctx.engine.maitian.saveFeishu(
          typeof body['webhook'] === 'string' ? body['webhook'] : '',
        ),
      );
      return true;
    }
    if (pathname === '/api/maitian/feishu/test' && req.method === 'POST') {
      sendOk(res, await ctx.engine.maitian.testFeishu());
      return true;
    }
    if (pathname === '/api/maitian/schedule' && req.method === 'GET') {
      sendOk(res, ctx.engine.maitian.schedule());
      return true;
    }
    if (pathname === '/api/maitian/schedule' && req.method === 'PUT') {
      const body = await readJsonBody(req);
      const time = typeof body['time'] === 'string' ? body['time'] : '10:00';
      const schedule: MaitianSchedule = {
        dailyCollect: body['dailyCollect'] === true,
        time,
        autoReview: body['autoReview'] !== false,
      };
      sendOk(res, ctx.engine.maitian.saveSchedule(schedule));
      return true;
    }
    return false;
  } catch (error) {
    sendError(res, error);
    return true;
  }
}
