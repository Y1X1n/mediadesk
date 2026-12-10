import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { MediaDeskServer } from '../src/server.js';

let root: string;
let server: MediaDeskServer;
let baseUrl: string;
let token: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mediadesk-http-'));
  const webDir = join(root, 'web');
  await mkdir(webDir, { recursive: true });
  await writeFile(
    join(webDir, 'index.html'),
    '<!doctype html><html><body><div id="root">MediaDesk test shell</div></body></html>',
    'utf8',
  );
  server = await MediaDeskServer.create({
    homeDir: join(root, 'home'),
    workspaceRoot: join(root, 'workspace'),
    webDistDir: webDir,
    port: 0,
  });
  const address = await server.start(0);
  baseUrl = address.url;
  token = address.webToken;
});

afterAll(async () => {
  if (server !== undefined) {
    await server.stop();
  }
  await rm(root, { recursive: true, force: true });
});

describe('本地 HTTP 服务鉴权', () => {
  test('health 无需鉴权且不泄露口令', async () => {
    const response = await fetch(`${baseUrl}/api/health`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; data: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(body.data['status']).toBe('ok');
    expect(JSON.stringify(body)).not.toContain(token);
  });

  test('未携带口令的 /api/* 一律 401', async () => {
    for (const path of ['/api/accounts/list', '/api/info', '/api/settings/catalog']) {
      const response = await fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      expect(response.status, path).toBe(401);
      const body = (await response.json()) as { ok: boolean; error: { code: string } };
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe('ERR_UNAUTHORIZED');
    }
  });

  test('错误口令被拒绝，正确口令可访问', async () => {
    const denied = await fetch(`${baseUrl}/api/info`, {
      headers: { 'X-MediaDesk-Token': 'wrong-token' },
    });
    expect(denied.status).toBe(401);
    const allowed = await fetch(`${baseUrl}/api/info`, {
      headers: { 'X-MediaDesk-Token': token },
    });
    expect(allowed.status).toBe(200);
    const body = (await allowed.json()) as { ok: boolean; data: { engine: { version: string } } };
    expect(body.ok).toBe(true);
    expect(body.data.engine.version).toBe('6.0.0');
  });

  test('口令可换取 HttpOnly SameSite=Lax Cookie 并访问 API', async () => {
    const exchange = await fetch(`${baseUrl}/api/auth/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    expect(exchange.status).toBe(200);
    const cookie = exchange.headers.get('set-cookie') ?? '';
    expect(cookie).toContain('md_session=');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    const sessionCookie = cookie.split(';')[0] ?? '';
    const accounts = await fetch(`${baseUrl}/api/accounts/list`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: '{}',
    });
    expect(accounts.status).toBe(200);
    const body = (await accounts.json()) as { ok: boolean; data: unknown[] };
    expect(body.ok).toBe(true);
    expect(body.data).toEqual([]);
  });

  test('静态应用外壳可访问，且带安全响应头', async () => {
    const response = await fetch(`${baseUrl}/`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('MediaDesk test shell');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-security-policy')).toContain("default-src 'self'");
  });

  test('token 查询参数自动种 Cookie 并 302 到干净地址', async () => {
    const response = await fetch(`${baseUrl}/?token=${encodeURIComponent(token)}`, {
      redirect: 'manual',
    });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/');
    expect(response.headers.get('set-cookie')).toContain('HttpOnly');
  });
});
