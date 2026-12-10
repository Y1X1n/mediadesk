import type { IncomingMessage, ServerResponse } from 'node:http';
import { exportDeckPng } from '../browser/card-renderer.js';
import type { AppContext } from './context.js';
import { sendError, sendOk } from './http-utils.js';

/** 3:4 贴图真 PNG：POST /api/cards/:id/export-png → 专用 Chromium Page.captureScreenshot。 */
export async function handleCardsRoutes(
  ctx: AppContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<boolean> {
  const match = /^\/api\/cards\/([^/]+)\/export-png$/.exec(url.pathname);
  if (match === null || req.method !== 'POST') {
    return false;
  }
  try {
    sendOk(res, await exportDeckPng(ctx.engine, ctx.cdp, match[1] ?? ''));
  } catch (error) {
    sendError(res, error);
  }
  return true;
}
