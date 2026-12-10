import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import type { AuthEvent, AuthInteraction, AuthPrompt } from '@earendil-works/pi-ai';
import { MediaDeskError, toErrorEnvelope } from '../infra/errors.js';
import { logger } from '../infra/logger.js';
import { safeTokenEqual } from '../infra/secret-vault.js';
import { detectLocalTools } from '../infra/tool-detect.js';
import type { AppContext } from './context.js';
import { appInfo } from './handlers/settings.js';
import { createLegacyHandlers, type LegacyHandler } from './handlers/index.js';
import { abortVariant, generateVariantsStream } from './handlers/creation.js';
import { handleFrameworkRoutes } from './frameworks-routes.js';
import { handleBenchmarkRoutes } from './benchmark-routes.js';
import { handleResearchRoutes } from './research-routes.js';
import { handleHotspotRoutes } from './hotspot-routes.js';
import { handleMaitianRoutes } from './maitian-routes.js';
import { handleCardsRoutes } from './cards-routes.js';
import {
  isAuthorized,
  readFormData,
  readJsonBody,
  saveUploadedFiles,
  sendError,
  sendJson,
  sendOk,
  serveStatic,
  sessionCookie,
  SseWriter,
} from './http-utils.js';

interface PendingPrompt {
  resolve: (value: string) => void;
  reject: (error: Error) => void;
}

interface Runtime {
  handlers: Map<string, LegacyHandler>;
  pendingPrompts: Map<string, PendingPrompt>;
  webDistDir: string;
}

function promptEventOf(requestId: string, promptId: string, prompt: AuthPrompt): unknown {
  const placeholder =
    'placeholder' in prompt && typeof prompt.placeholder === 'string'
      ? prompt.placeholder
      : undefined;
  return {
    requestId,
    event: {
      type: 'prompt',
      promptId,
      promptType: prompt.type,
      promptMessage: prompt.message,
      ...(placeholder === undefined ? {} : { placeholder }),
      ...(prompt.type === 'select'
        ? { options: prompt.options.map((option) => ({ ...option })) }
        : {}),
    },
  };
}

function oauthEventOf(requestId: string, event: AuthEvent): unknown {
  return {
    requestId,
    event: {
      type: event.type,
      ...(event.type === 'auth_url'
        ? { url: event.url, instructions: event.instructions ?? '' }
        : event.type === 'device_code'
          ? {
              userCode: event.userCode,
              verificationUri: event.verificationUri,
              message: `请在浏览器输入设备码 ${event.userCode}`,
            }
          : { message: event.message }),
    },
  };
}

function isInside(root: string, target: string): boolean {
  const normalizedRoot = resolve(root)
    .replace(/[\\/]+$/, '')
    .toLowerCase();
  const normalizedTarget = resolve(target).toLowerCase();
  return (
    normalizedTarget === normalizedRoot ||
    normalizedTarget.startsWith(`${normalizedRoot}\\`) ||
    normalizedTarget.startsWith(`${normalizedRoot}/`)
  );
}

export function createMediaDeskHttpServer(ctx: AppContext): Server {
  const runtime: Runtime = {
    handlers: createLegacyHandlers(ctx),
    pendingPrompts: new Map(),
    webDistDir: ctx.webDistDir,
  };

  return createServer((req, res) => {
    void handleRequest(ctx, runtime, req, res).catch((error: unknown) => {
      logger.error('HTTP 请求处理失败', {
        message: error instanceof Error ? error.message : String(error),
      });
      if (!res.headersSent) {
        sendError(res, error);
      } else {
        res.end();
      }
    });
  });
}

async function handleRequest(
  ctx: AppContext,
  runtime: Runtime,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${ctx.port}`);
  const pathname = url.pathname;

  if (pathname === '/api/health') {
    sendOk(res, {
      status: 'ok',
      version: ctx.engine.describe().version,
      schemaVersion: ctx.engine.describe().schemaVersion,
      port: ctx.port,
      startedAt: ctx.startedAt,
    });
    return;
  }

  if (pathname === '/api/auth/session') {
    if (req.method !== 'POST') {
      sendError(res, new MediaDeskError('ERR_INVALID_ARGUMENT', '请使用 POST 换取会话。'));
      return;
    }
    const body = await readJsonBody(req);
    const token = typeof body['token'] === 'string' ? body['token'] : '';
    if (!safeTokenEqual(token, ctx.webToken)) {
      sendError(res, new MediaDeskError('ERR_UNAUTHORIZED', '本地访问口令不正确。'));
      return;
    }
    res.setHeader('Set-Cookie', sessionCookie(ctx.webToken));
    sendOk(res, { authenticated: true });
    return;
  }

  if (pathname.startsWith('/api/') || pathname === '/mcp') {
    if (!isAuthorized(req, ctx.webToken)) {
      sendJson(res, 401, {
        ok: false,
        error: {
          code: 'ERR_UNAUTHORIZED',
          message: '未授权：请通过启动器打开，或携带本地访问口令。',
        },
      });
      return;
    }
  }

  if (pathname === '/api/info' && req.method === 'GET') {
    sendOk(res, appInfo(ctx));
    return;
  }

  if (pathname === '/api/system/upload' && req.method === 'POST') {
    const form = await readFormData(req);
    sendOk(res, { files: await saveUploadedFiles(form, ctx.uploadsDir) });
    return;
  }

  if (pathname === '/api/system/open-folder' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const target = typeof body['path'] === 'string' ? body['path'] : '';
    const workspaceRoot = ctx.engine.workspace.root;
    if (!isInside(workspaceRoot, target) && !isInside(ctx.uploadsDir, target)) {
      sendError(
        res,
        new MediaDeskError('ERR_PATH_OUTSIDE_WORKSPACE', '只能打开工作区或上传目录中的路径。'),
      );
      return;
    }
    const { openPathInOs } = await import('./http-utils.js');
    openPathInOs(target);
    sendOk(res, { opened: true, path: target });
    return;
  }

  if (pathname === '/api/system/workspace' && req.method === 'GET') {
    sendOk(res, {
      workspaceRoot: ctx.engine.workspace.root,
      dbPath: ctx.engine.workspace.dbPath,
      uploadsDir: ctx.uploadsDir,
      userDataDir: ctx.userDataDir,
    });
    return;
  }

  if (pathname === '/api/system/detect-tools' && req.method === 'POST') {
    const detected = await detectLocalTools();
    ctx.engine.setDetectedTools(detected);
    sendOk(res, {
      tools: await ctx.engine.mediaToolsInfo(),
      asr: await ctx.engine.asrInfo(),
    });
    return;
  }

  if (pathname === '/api/browser/status' && req.method === 'GET') {
    sendOk(res, await ctx.cdp.status());
    return;
  }

  if (pathname === '/api/browser/detect' && req.method === 'POST') {
    sendOk(res, {
      candidates: ctx.cdp.candidateList(),
      configuredPath: ctx.cdp.browserPath,
      port: ctx.cdp.port,
      profileDir: ctx.cdp.profileDir,
    });
    return;
  }

  if (pathname === '/api/browser/launch' && req.method === 'POST') {
    const body = await readJsonBody(req);
    sendOk(res, await ctx.cdp.ensureBrowser({ foreground: body['foreground'] === true }));
    return;
  }

  if (pathname === '/api/browser/open-tab' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const urlValue = typeof body['url'] === 'string' ? body['url'] : '';
    sendOk(res, await ctx.cdp.openVisibleTab(urlValue));
    return;
  }

  if (await handleCardsRoutes(ctx, req, res, url)) {
    return;
  }

  if (await handleMaitianRoutes(ctx, req, res, url)) {
    return;
  }

  if (await handleHotspotRoutes(ctx, req, res, url)) {
    return;
  }

  if (await handleResearchRoutes(ctx, req, res, url)) {
    return;
  }

  if (await handleBenchmarkRoutes(ctx, req, res, url)) {
    return;
  }

  if (await handleFrameworkRoutes(ctx, req, res, url)) {
    return;
  }

  if (pathname === '/api/copilot/send' && req.method === 'POST') {
    await handleCopilotSend(ctx, req, res);
    return;
  }

  if (pathname === '/api/settings/oauth/start' && req.method === 'POST') {
    await handleOAuthStart(ctx, runtime, req, res);
    return;
  }

  if (pathname === '/api/writing/variants' && req.method === 'POST') {
    await handleWritingVariants(ctx, req, res);
    return;
  }

  if (pathname === '/api/settings/oauth/input' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const promptId = typeof body['promptId'] === 'string' ? body['promptId'] : '';
    const value = typeof body['value'] === 'string' ? body['value'] : '';
    const pending = runtime.pendingPrompts.get(promptId);
    if (pending === undefined) {
      sendError(res, new MediaDeskError('ERR_NOT_FOUND', 'OAuth 输入请求已结束或不存在。'));
      return;
    }
    runtime.pendingPrompts.delete(promptId);
    pending.resolve(value);
    sendOk(res, { accepted: true });
    return;
  }

  const legacy = /^\/api\/([a-zA-Z0-9_-]+)\/([a-zA-Z0-9_-]+)$/.exec(pathname);
  if (legacy !== null) {
    if (req.method !== 'POST') {
      sendError(res, new MediaDeskError('ERR_INVALID_ARGUMENT', '领域接口请使用 POST。'));
      return;
    }
    const domain = legacy[1] ?? '';
    const action = legacy[2] ?? '';
    const handler = runtime.handlers.get(`${domain}.${action}`);
    if (handler === undefined) {
      sendError(res, new MediaDeskError('ERR_NOT_FOUND', `接口尚未实现：${domain}.${action}`));
      return;
    }
    const payload = await readJsonBody(req);
    sendOk(res, await handler(payload));
    return;
  }

  if (pathname.startsWith('/api/') || pathname === '/mcp') {
    sendError(res, new MediaDeskError('ERR_NOT_FOUND', `未找到接口：${req.method} ${pathname}`));
    return;
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    const token = url.searchParams.get('token');
    if (token !== null && safeTokenEqual(token, ctx.webToken)) {
      res.setHeader('Set-Cookie', sessionCookie(ctx.webToken));
      url.searchParams.delete('token');
      const location = `${url.pathname}${url.search}`;
      res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    const served = await serveStatic(res, runtime.webDistDir, pathname);
    if (!served) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
    }
    return;
  }

  sendError(res, new MediaDeskError('ERR_NOT_FOUND', `未找到接口：${req.method} ${pathname}`));
}

async function handleCopilotSend(
  ctx: AppContext,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = await readJsonBody(req);
  const sessionId = typeof body['sessionId'] === 'string' ? body['sessionId'] : '';
  const text = typeof body['text'] === 'string' ? body['text'] : '';
  const pageContextRaw = body['pageContext'];
  if (sessionId.length === 0 || text.trim().length === 0) {
    sendError(res, new MediaDeskError('ERR_INVALID_ARGUMENT', '会话 ID 与消息不能为空。'));
    return;
  }
  if (
    typeof pageContextRaw !== 'object' ||
    pageContextRaw === null ||
    typeof (pageContextRaw as Record<string, unknown>)['page'] !== 'string'
  ) {
    sendError(res, new MediaDeskError('ERR_INVALID_ARGUMENT', '页面上下文缺失。'));
    return;
  }
  const pageContext = {
    page: (pageContextRaw as Record<string, unknown>)['page'] as string,
    projectId:
      typeof (pageContextRaw as Record<string, unknown>)['projectId'] === 'string'
        ? ((pageContextRaw as Record<string, unknown>)['projectId'] as string)
        : null,
    accountId:
      typeof (pageContextRaw as Record<string, unknown>)['accountId'] === 'string'
        ? ((pageContextRaw as Record<string, unknown>)['accountId'] as string)
        : null,
  };
  if (!ctx.engine.copilot.listSessions().some((session) => session.id === sessionId)) {
    sendError(res, new MediaDeskError('ERR_NOT_FOUND', `会话不存在：${sessionId}`));
    return;
  }
  const sse = new SseWriter(res);
  let finished = false;
  res.on('close', () => {
    if (!finished) {
      ctx.engine.copilot.abort(sessionId);
    }
  });
  try {
    await ctx.engine.copilot.send({ sessionId, text, pageContext }, (event) => {
      sse.send(event);
      if (event.type === 'done' || event.type === 'error') {
        finished = true;
      }
    });
  } catch (error) {
    sse.send({
      type: 'error',
      sessionId,
      code: toErrorEnvelope(error).code,
      message: toErrorEnvelope(error).message,
    });
  } finally {
    finished = true;
    sse.end();
  }
}

async function handleWritingVariants(
  ctx: AppContext,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = await readJsonBody(req);
  const projectId = typeof body['projectId'] === 'string' ? body['projectId'] : '';
  const requestId = typeof body['requestId'] === 'string' ? body['requestId'] : '';
  if (projectId.length === 0 || requestId.length === 0) {
    sendError(res, new MediaDeskError('ERR_INVALID_ARGUMENT', 'projectId 与 requestId 不能为空。'));
    return;
  }
  const sse = new SseWriter(res);
  let finished = false;
  res.on('close', () => {
    if (!finished) {
      abortVariant(requestId);
    }
  });
  try {
    await generateVariantsStream(ctx, { projectId, requestId }, (event) => {
      sse.send(event);
    });
  } catch (error) {
    const envelope = toErrorEnvelope(error);
    sse.send({
      type: 'variants_error',
      requestId,
      projectId,
      message: envelope.message,
    });
  } finally {
    finished = true;
    sse.end();
  }
}

async function handleOAuthStart(
  ctx: AppContext,
  runtime: Runtime,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = await readJsonBody(req);
  const providerId = typeof body['providerId'] === 'string' ? body['providerId'] : '';
  if (providerId.length === 0) {
    sendError(res, new MediaDeskError('ERR_INVALID_ARGUMENT', '缺少 providerId。'));
    return;
  }
  const requestId = randomUUID();
  const sse = new SseWriter(res);
  const prompts = new Map<string, PendingPrompt>();
  const interaction: AuthInteraction = {
    prompt: (prompt) =>
      new Promise<string>((resolvePromise, rejectPromise) => {
        const promptId = randomUUID();
        const pending: PendingPrompt = {
          resolve: (value) => {
            prompts.delete(promptId);
            resolvePromise(value);
          },
          reject: (error) => {
            prompts.delete(promptId);
            rejectPromise(error);
          },
        };
        prompts.set(promptId, pending);
        runtime.pendingPrompts.set(promptId, pending);
        prompt.signal?.addEventListener(
          'abort',
          () => {
            runtime.pendingPrompts.delete(promptId);
            pending.reject(new MediaDeskError('ERR_PROVIDER_AUTH', 'OAuth 登录已取消。'));
          },
          { once: true },
        );
        sse.send(promptEventOf(requestId, promptId, prompt));
      }),
    notify: (event) => {
      if (event.type === 'auth_url') {
        void import('./http-utils.js').then(({ openExternalUrl }) => openExternalUrl(event.url));
      }
      if (event.type === 'device_code') {
        void import('./http-utils.js').then(({ openExternalUrl }) =>
          openExternalUrl(event.verificationUri),
        );
      }
      sse.send(oauthEventOf(requestId, event));
    },
  };
  res.on('close', () => {
    for (const pending of prompts.values()) {
      pending.reject(new MediaDeskError('ERR_PROVIDER_AUTH', 'OAuth 登录连接已关闭。'));
    }
    prompts.clear();
  });
  try {
    const result = await ctx.engine.startProviderOAuth(providerId, interaction);
    sse.send({ requestId, event: { type: 'done', authType: result.authType } });
  } catch (error) {
    const envelope = toErrorEnvelope(error);
    sse.send({
      requestId,
      event: { type: 'error', message: envelope.message, code: envelope.code },
    });
  } finally {
    sse.end();
  }
}
