import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';

const MAIN = fileURLToPath(new URL('../dist/main/index.js', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const EVIDENCE = join(REPO_ROOT, 'docs', 'evidence', 'v5.0', 'wave1');
const SANDBOX = join(REPO_ROOT, 'sandbox', 'e2e-wave1');

test.describe.configure({ mode: 'serial' });

let workspaceRoot = '';
let userDataDir = '';
let app: ElectronApplication;
let page: Page;
const consoleErrors: string[] = [];

test.beforeAll(async () => {
  workspaceRoot = join(SANDBOX, `ws-${randomUUID().slice(0, 8)}`);
  userDataDir = join(SANDBOX, `ud-${randomUUID().slice(0, 8)}`);
  await mkdir(workspaceRoot, { recursive: true });
  await mkdir(userDataDir, { recursive: true });
  await mkdir(EVIDENCE, { recursive: true });
  app = await electron.launch({
    args: [MAIN],
    env: {
      ...process.env,
      MEDIADESK_WORKSPACE: workspaceRoot,
      MEDIADESK_USER_DATA: userDataDir,
    },
  });
  page = await app.firstWindow();
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => {
    consoleErrors.push(error.message);
  });
  await page.waitForLoadState('domcontentloaded');
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window === undefined) {
      throw new Error('未找到主窗口');
    }
    window.setContentSize(1440, 900);
  });
});

test.afterAll(async () => {
  await app.close();
  await rm(SANDBOX, { recursive: true, force: true });
});

async function capture(name: string): Promise<void> {
  const buffer = await page.screenshot({ fullPage: false, scale: 'css' });
  expect(buffer.readUInt32BE(16)).toBe(1440);
  expect(buffer.readUInt32BE(20)).toBe(900);
  await writeFile(join(EVIDENCE, name), buffer);
}

function dateToday(): string {
  const date = new Date();
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

test('v5 外壳：4 分组侧栏、面包屑、日历页头、默认收起副驾、零横向溢出', async () => {
  await expect(page.getByTestId('shell-sidebar')).toBeVisible();
  await expect(page.getByTestId('page-home')).toBeVisible();
  await expect(page.getByTestId('copilot-drawer')).toHaveCount(0);
  for (const group of ['数据中心', '拆解中心', '文案中心', '制作与发布']) {
    await expect(page.locator('.nav-group-title', { hasText: group })).toBeVisible();
  }
  await expect(page.getByTestId('shell-breadcrumb')).toContainText('工作空间');
  await expect(page.getByTestId('shell-breadcrumb')).toContainText('数据总览');
  await expect(page.locator('.cal-card')).toBeVisible();
  const noOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );
  expect(noOverflow).toBe(true);
  await capture('01-home-empty.png');

  await page.getByTestId('copilot-toggle').click();
  await expect(page.getByTestId('copilot-drawer')).toBeVisible();
  await page.keyboard.press('Control+l');
  await expect(page.getByTestId('copilot-drawer')).toHaveCount(0);
  await page.getByTestId('copilot-toggle').click();
  await capture('02-copilot-open.png');
  await page.keyboard.press('Control+l');
});

test('账号数据：添加渠道、快录、CSV 导入与真实 KPI/趋势', async () => {
  await page.getByTestId('nav-selfmedia').click();
  await expect(page.getByTestId('page-selfmedia')).toBeVisible();
  await expect(page.getByTestId('page-selfmedia')).toContainText('还没有渠道账号数据');
  await capture('03-selfmedia-empty.png');

  await page.getByTestId('selfmedia-add-channel').click();
  await page.getByTestId('channel-handle').fill('老王餐饮');
  await page.locator('.modal select').first().selectOption('douyin');
  await page.getByTestId('channel-save').click();
  await expect(page.locator('.channel-card').first()).toBeVisible();
  await expect(page.locator('.channel-card').first()).toContainText('老王餐饮');

  await page.getByTestId('selfmedia-quick-record').click();
  await page.getByTestId('snap-followers').fill('5200');
  await page.getByTestId('snap-newFollowers').fill('200');
  await page.getByTestId('snap-save').click();
  await expect(page.locator('.toast.is-success').last()).toContainText('今日数据已记录');

  const csvPath = join(SANDBOX, 'account-snapshots.csv');
  await writeFile(
    csvPath,
    [
      '平台,账号,日期,粉丝,新增粉丝,阅读,播放',
      `小红书,增长研究号,${dateToday()},3.7万,,1234,`,
    ].join('\n'),
    'utf8',
  );
  await app.evaluate(
    ({ dialog }, paths: string[]) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths });
    },
    [csvPath],
  );
  await page.getByTestId('selfmedia-import').click();
  await expect(page.locator('.toast.is-success').last()).toContainText('导入完成', {
    timeout: 20_000,
  });
  await expect(page.locator('.channel-card')).toHaveCount(2);
  await expect(page.locator('.kpi-card').first()).toContainText('42,200');

  const channels = await page.evaluate(async () => {
    const result = await window.mediadesk.analytics.listChannels();
    return result.ok ? result.data : [];
  });
  const growth = channels.find((channel) => channel.handleName === '增长研究号');
  expect(growth?.platform).toBe('xiaohongshu');
  expect(growth?.followers).toBe(37000);
  await page.waitForTimeout(4500);
  await capture('04-selfmedia-data.png');
});

test('数据总览：真实聚合趋势图与近期动态', async () => {
  await page.getByTestId('nav-home').click();
  await expect(page.getByTestId('page-home')).toBeVisible();
  await expect(page.locator('.hero-number')).toContainText('42,200');
  await expect(page.locator('.trend-svg')).toBeVisible();
  expect(await page.locator('.trend-svg circle').count()).toBeGreaterThan(0);
  await expect(page.locator('.platform-matrix')).toContainText('抖音');
  await expect(page.locator('.platform-matrix')).toContainText('小红书');
  expect(await page.locator('.platform-matrix .badge', { hasText: '1 个账号' }).count()).toBe(2);
  await page.getByRole('button', { name: '14 天' }).click();
  await expect(page.locator('.trend-svg')).toBeVisible();
  await capture('05-home-data.png');
});

test('设置页：解析服务、YouTube API、yt-dlp 探测全部可见', async () => {
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('page-settings')).toContainText('内容源与解析服务（可选）');
  await expect(page.getByTestId('page-settings')).toContainText('YouTube Data API（可选）');
  await expect(page.getByTestId('page-settings')).toContainText('yt-dlp（可选，本地兜底解析）');
  await page.getByTestId('resolver-save').click();
  await expect(page.locator('.toast.is-success').last()).toContainText('解析服务配置已保存');
  await page.waitForTimeout(4500);
  await capture('06-settings.png');
});

test('官方后台白名单：非法平台被拒绝，主窗口零注入', async () => {
  const illegal = await page.evaluate(async () => {
    const result = await window.mediadesk.portal.open('bogus-platform');
    return result.ok;
  });
  expect(illegal).toBe(false);
});

test('收尾：全程无渲染层控制台错误', async () => {
  expect(consoleErrors).toEqual([]);
});
