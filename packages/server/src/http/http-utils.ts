import type { IncomingMessage, ServerResponse } from 'node:http';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { MediaDeskError, toErrorEnvelope, type ErrorEnvelope } from '../infra/errors.js';
import { logger } from '../infra/logger.js';
import { safeTokenEqual } from '../infra/secret-vault.js';

export const COOKIE_NAME = 'md_session';
export const TOKEN_HEADER = 'x-mediadesk-token';
const JSON_LIMIT = 5 * 1024 * 1024;

export interface RouteContext {
  webToken: string;
  port: number;
  uploadsDir: string;
}

export function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.headersSent) {
    return;
  }
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

export function sendOk<T>(res: ServerResponse, data: T, status = 200): void {
  sendJson(res, status, { ok: true, data });
}

export function sendError(res: ServerResponse, error: unknown): void {
  const envelope = toErrorEnvelope(error);
  sendJson(res, statusOf(envelope), { ok: false, error: envelope });
}

function statusOf(envelope: ErrorEnvelope): number {
  switch (envelope.code) {
    case 'ERR_INVALID_ARGUMENT':
      return 400;
    case 'ERR_UNAUTHORIZED':
      return 401;
    case 'ERR_NOT_FOUND':
      return 404;
    case 'ERR_CONFLICT':
      return 409;
    case 'ERR_FILE_TOO_LARGE':
      return 413;
    case 'ERR_UNSUPPORTED':
      return 422;
    case 'ERR_SSRF_BLOCKED':
    case 'ERR_PATH_TRAVERSAL':
    case 'ERR_PATH_OUTSIDE_WORKSPACE':
      return 403;
    default:
      return 500;
  }
}

export function parseCookies(header: string | undefined): Record<string, string> {
  if (header === undefined || header.length === 0) {
    return {};
  }
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) {
      continue;
    }
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key.length > 0) {
      result[key] = decodeURIComponent(value);
    }
  }
  return result;
}

export function isAuthorized(req: IncomingMessage, webToken: string): boolean {
  const header = req.headers[TOKEN_HEADER];
  const token = Array.isArray(header) ? header[0] : header;
  if (typeof token === 'string' && token.length > 0 && safeTokenEqual(token, webToken)) {
    return true;
  }
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[COOKIE_NAME];
  return (
    cookieToken !== undefined && cookieToken.length > 0 && safeTokenEqual(cookieToken, webToken)
  );
}

export function sessionCookie(webToken: string): string {
  return `${COOKIE_NAME}=${encodeURIComponent(webToken)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000`;
}

export async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const buffer = await readBody(req, JSON_LIMIT);
  if (buffer.length === 0) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(buffer.toString('utf8'));
  } catch {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', '请求体不是合法 JSON。');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', '请求体必须是 JSON 对象。');
  }
  return parsed as Record<string, unknown>;
}

export async function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > limit) {
      throw new MediaDeskError('ERR_FILE_TOO_LARGE', `请求体超过限制（${limit} 字节）。`);
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

export async function readFormData(req: IncomingMessage): Promise<FormData> {
  const buffer = await readBody(req, 200 * 1024 * 1024);
  if (buffer.length === 0) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', '上传请求为空。');
  }
  const contentType = req.headers['content-type'] ?? '';
  const request = new Request('http://127.0.0.1/upload', {
    method: 'POST',
    headers: { 'content-type': contentType },
    body: buffer,
  });
  try {
    return await request.formData();
  } catch {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', '上传内容不是合法的 multipart/form-data。');
  }
}

export async function saveUploadedFiles(
  form: FormData,
  uploadsDir: string,
): Promise<Array<{ name: string; path: string; size: number }>> {
  const folder = join(uploadsDir, randomUUID());
  await mkdir(folder, { recursive: true });
  const saved: Array<{ name: string; path: string; size: number }> = [];
  for (const [field, value] of form.entries()) {
    if (typeof value !== 'object' || value === null || typeof value.name !== 'string') {
      continue;
    }
    const file = value as File;
    const safeName = sanitizeUploadName(file.name);
    const target = join(folder, `${String(saved.length).padStart(2, '0')}_${safeName}`);
    const bytes = Buffer.from(await file.arrayBuffer());
    await writeFile(target, bytes);
    saved.push({ name: file.name, path: target, size: bytes.length });
    void field;
  }
  if (saved.length === 0) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', '上传请求中没有文件字段。');
  }
  return saved;
}

function sanitizeUploadName(name: string): string {
  const cleaned = name
    .normalize('NFKC')
    .split('')
    .filter((char) => char.charCodeAt(0) >= 32)
    .join('')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/^[.]+/, '')
    .slice(0, 120);
  return cleaned.length > 0 ? cleaned : 'upload.bin';
}

export function openPathInOs(targetPath: string): void {
  const absolute = resolve(targetPath);
  if (process.platform === 'win32') {
    const child = spawn('explorer.exe', [absolute], { detached: true, stdio: 'ignore' });
    child.unref();
    return;
  }
  const command = process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(command, [absolute], { detached: true, stdio: 'ignore' });
  child.unref();
}

export function openExternalUrl(rawUrl: string): void {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', '外部链接不是合法 URL。');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', '仅允许打开 http/https 外部链接。');
  }
  if (process.platform === 'win32') {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process', url.toString()],
      {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      },
    );
    child.unref();
    return;
  }
  const command = process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(command, [url.toString()], { detached: true, stdio: 'ignore' });
  child.unref();
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.srt': 'text/plain; charset=utf-8',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-src 'self' blob:",
].join('; ');

export async function serveStatic(
  res: ServerResponse,
  webDistDir: string,
  rawPath: string,
): Promise<boolean> {
  const dist = resolve(webDistDir);
  const pathname = decodeURIComponent(rawPath.split('?')[0] ?? '/');
  const relative = normalize(pathname.replace(/^\/+/, ''));
  const target = resolve(dist, relative.length === 0 ? 'index.html' : relative);
  if (target !== dist && !target.startsWith(`${dist}${sep}`)) {
    return false;
  }
  const file = await fileInfo(target);
  if (file !== null) {
    const body = await readFile(target);
    res.writeHead(200, {
      'Content-Type': MIME[extname(target).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': body.length,
      'Cache-Control': target.endsWith('index.html')
        ? 'no-cache'
        : pathname.startsWith('/assets/')
          ? 'public, max-age=31536000, immutable'
          : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': CSP,
    });
    res.end(body);
    return true;
  }
  if (extname(pathname).length > 0) {
    return false;
  }
  const indexPath = join(dist, 'index.html');
  const index = await fileInfo(indexPath);
  if (index === null) {
    return false;
  }
  const body = await readFile(indexPath);
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': CSP,
  });
  res.end(body);
  return true;
}

async function fileInfo(path: string): Promise<{ size: number; isFile: boolean } | null> {
  try {
    const info = await stat(path);
    return info.isFile() ? { size: info.size, isFile: true } : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    logger.warn('静态文件读取失败。', {
      path,
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

export class SseWriter {
  private closed = false;

  constructor(private readonly res: ServerResponse) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff',
    });
    res.write(': connected\n\n');
    res.on('close', () => {
      this.closed = true;
    });
  }

  send(event: unknown): void {
    if (this.closed) {
      return;
    }
    try {
      this.res.write(`data: ${JSON.stringify(event)}\n\n`);
    } catch {
      this.closed = true;
    }
  }

  comment(text: string): void {
    if (this.closed) {
      return;
    }
    this.res.write(`: ${text.replace(/\n/g, ' ')}\n\n`);
  }

  end(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.res.end();
  }
}

export function methodNotAllowed(res: ServerResponse): void {
  sendError(res, new MediaDeskError('ERR_INVALID_ARGUMENT', '不支持的请求方法。'));
}
