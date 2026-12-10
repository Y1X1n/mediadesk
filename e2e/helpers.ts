import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { APIRequestContext, BrowserContext } from '@playwright/test';

const HOME = join(process.cwd(), 'e2e', '.tmp-home');

export async function webToken(): Promise<string> {
  const raw = await readFile(join(HOME, 'server-secret.json'), 'utf8');
  const parsed = JSON.parse(raw) as { webToken: string };
  return parsed.webToken;
}

export async function apiGet<T>(request: APIRequestContext, path: string): Promise<T> {
  const token = await webToken();
  const response = await request.get(path, {
    headers: { 'X-MediaDesk-Token': token },
  });
  const body = (await response.json()) as { ok: boolean; data: T; error?: { message: string } };
  if (!body.ok) {
    throw new Error(`${path} 失败：${body.error?.message ?? '未知错误'}`);
  }
  return body.data;
}

export async function apiPost<T>(
  request: APIRequestContext,
  path: string,
  data: unknown = {},
): Promise<T> {
  const token = await webToken();
  const response = await request.post(path, {
    headers: { 'X-MediaDesk-Token': token },
    data,
  });
  const body = (await response.json()) as { ok: boolean; data: T; error?: { message: string } };
  if (!body.ok) {
    throw new Error(`${path} 失败：${body.error?.message ?? '未知错误'}`);
  }
  return body.data;
}

export async function authenticate(context: BrowserContext): Promise<void> {
  const token = await webToken();
  await context.addCookies([
    {
      name: 'md_session',
      value: token,
      url: 'http://127.0.0.1:8891',
      httpOnly: true,
      sameSite: 'Lax',
    },
  ]);
}
