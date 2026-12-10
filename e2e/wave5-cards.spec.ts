import { expect, test } from '@playwright/test';
import { chromium } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { authenticate, apiPost } from './helpers';

test('专用 Chromium CDP 导出 3:4 真 1080×1440 PNG', async ({ context, page, request }) => {
  test.setTimeout(150_000);
  const profile = join(process.cwd(), 'e2e', '.tmp-chrome-profile');
  await rm(profile, { recursive: true, force: true });
  await mkdir(profile, { recursive: true });
  const executable = chromium.executablePath();
  let browser: ChildProcess | null = null;
  try {
    browser = spawn(
      executable,
      [
        '--headless=new',
        '--remote-debugging-port=9333',
        '--remote-debugging-address=127.0.0.1',
        `--user-data-dir=${profile}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-gpu',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
      ],
      { stdio: 'ignore', windowsHide: true },
    );
    const deadline = Date.now() + 30_000;
    let ready = false;
    while (Date.now() < deadline) {
      try {
        const response = await request.get('http://127.0.0.1:9333/json/version');
        if (response.ok()) {
          ready = true;
          break;
        }
      } catch {
        // 继续等待。
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    expect(ready).toBe(true);

    const deck = await apiPost<{ id: string; title: string }>(request, '/api/cards/create', {
      title: `E2E CDP 贴图 ${Date.now().toString(36)}`,
      slideCount: 2,
      themeId: 'warm_spark',
    });
    const result = await apiPost<{
      dirRelPath: string;
      absoluteDir: string;
      files: string[];
      pngBytes: number[];
      widths: number[];
      heights: number[];
    }>(request, `/api/cards/${deck.id}/export-png`, {});
    expect(result.widths).toEqual([1080, 1080]);
    expect(result.heights).toEqual([1440, 1440]);
    expect(result.pngBytes.every((bytes) => bytes > 1000)).toBe(true);
    const png = await readFile(join(result.absoluteDir, 'P01.png'));
    expect(png.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    expect(png.readUInt32BE(16)).toBe(1080);
    expect(png.readUInt32BE(20)).toBe(1440);

    await authenticate(context);
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.getByTestId('nav-wechat').click();
    await expect(page.getByTestId('page-wechat-cards')).toBeVisible();
    await page.getByTestId('wechat-cards-tab').click();
    await expect(page.getByText('贴图制作')).toBeVisible();
    await page.screenshot({
      path: 'docs/evidence/v6.0/07-wechat-cards-1440x900.png',
      fullPage: false,
    });
  } finally {
    browser?.kill();
    await rm(profile, { recursive: true, force: true }).catch(() => undefined);
  }
});
