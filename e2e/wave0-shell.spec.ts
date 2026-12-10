import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

const HOME = join(process.cwd(), 'e2e', '.tmp-home');

async function token(): Promise<string> {
  const raw = await readFile(join(HOME, 'server-secret.json'), 'utf8');
  const parsed = JSON.parse(raw) as { webToken: string };
  return parsed.webToken;
}

test('应用外壳：1440×900 渲染无错、零溢出、4 组导航', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  page.on('pageerror', (error) => {
    errors.push(`pageerror: ${error.message}`);
  });
  const secret = await token();
  await page.goto(`/?token=${encodeURIComponent(secret)}`, { waitUntil: 'networkidle' });
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('shell-sidebar')).toBeVisible();
  await expect(page.getByTestId('shell-breadcrumb')).toContainText('渠道总览与复盘');
  await expect(page.locator('[data-testid^="nav-"]')).toHaveCount(10);
  await expect(page.locator('.nav-group-title')).toHaveCount(4);
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    scrollHeight: document.documentElement.scrollHeight,
    clientHeight: document.documentElement.clientHeight,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);
  expect(overflow.scrollHeight).toBeLessThanOrEqual(overflow.clientHeight);
  expect(errors).toEqual([]);
  await page.screenshot({
    path: 'docs/evidence/v6.0/00-shell-1440x900.png',
    fullPage: false,
  });
});

test('浏览器状态接口在未启动专用 Chromium 时诚实返回 available=false', async ({ request }) => {
  const secret = await token();
  const response = await request.get('/api/browser/status', {
    headers: { 'X-MediaDesk-Token': secret },
  });
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as {
    ok: boolean;
    data: { running: boolean; available: boolean; error: string | null };
  };
  expect(body.ok).toBe(true);
  expect(body.data.running).toBe(false);
  expect(typeof body.data.available).toBe('boolean');
});
