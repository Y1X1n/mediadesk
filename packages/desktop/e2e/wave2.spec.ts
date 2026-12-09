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
const EVIDENCE = join(REPO_ROOT, 'docs', 'evidence', 'v5.0', 'wave2');
const SANDBOX = join(REPO_ROOT, 'sandbox', 'e2e-wave2');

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
    env: { ...process.env, MEDIADESK_WORKSPACE: workspaceRoot, MEDIADESK_USER_DATA: userDataDir },
  });
  page = await app.firstWindow();
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(error.message));
  await page.waitForLoadState('domcontentloaded');
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window === undefined) throw new Error('未找到主窗口');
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

test('超爆选题：8 栏目、口令 partial 确认弹窗与基础信息入库', async () => {
  await page.getByTestId('nav-discover').click();
  await expect(page.getByTestId('page-discover')).toBeVisible();
  for (const label of [
    '抖音爆款',
    '小红书爆款',
    'GitHub 项目',
    'YouTube',
    '清单类视频',
    'AIGC',
    '知识大赏',
    '低粉高赞',
  ]) {
    await expect(page.locator('.discover-tabs .chip', { hasText: label })).toBeVisible();
  }
  await page.getByTestId('discover-share-input').fill('抖音 今天教你一个AI神技');
  await page.getByTestId('discover-parse').click();
  await expect(page.getByTestId('resolve-confirm-modal')).toBeVisible();
  await expect(page.getByTestId('resolve-confirm-modal')).toContainText('诚实降级');
  await page.locator('.modal textarea').fill('这是补录的测试口播文案。');
  await page.getByRole('button', { name: '保存基础信息入库' }).click();
  await expect(page.locator('.material-row').first()).toBeVisible();
  await expect(page.locator('.material-row').first()).toContainText('今天教你一个AI神技');
  await capture('01-discover.png');
});

test('热门资讯：5 路默认 RSS 订阅源真实可见', async () => {
  await page.getByTestId('nav-news').click();
  await expect(page.getByTestId('page-news')).toBeVisible();
  await page.getByRole('button', { name: 'RSS 管理' }).click();
  const modal = page.getByTestId('page-news').locator('.modal');
  for (const name of [
    'OpenAI News',
    'Hugging Face Blog',
    'TechCrunch AI',
    'The Decoder',
    'Hacker News Frontpage',
  ]) {
    await expect(modal).toContainText(name);
  }
  await capture('02-news.png');
  await modal.getByRole('button', { name: '关闭' }).last().click();
});

test('跟踪对标博主：CSV 导入、中位数与 2× 爆款柱图', async () => {
  await page.getByTestId('nav-creators').click();
  await expect(page.getByTestId('page-creators')).toBeVisible();
  await page.getByRole('button', { name: '手动添加' }).click();
  await page.locator('.modal input').first().fill('对标测试博主');
  await page.locator('.modal input').nth(1).fill('10000');
  await page.locator('.modal').getByRole('button', { name: '添加' }).click();
  await expect(page.locator('.creator-item').first()).toBeVisible();

  const csvPath = join(SANDBOX, 'creator-works.csv');
  await writeFile(
    csvPath,
    [
      '标题,播放,点赞,收藏,评论',
      '作品A,1000,100,10,10',
      '作品B,2000,200,20,20',
      '作品C,3000,300,30,30',
      '作品D,10000,500,50,100',
    ].join('\n'),
    'utf8',
  );
  await app.evaluate(
    ({ dialog }, paths: string[]) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths });
    },
    [csvPath],
  );
  await page.getByRole('button', { name: '导入作品 CSV' }).click();
  await expect(page.locator('.toast.is-success').last()).toContainText('导入 4 行');
  await expect(page.locator('.creator-table-row')).toHaveCount(4);

  await page.getByRole('button', { name: '数据概览' }).click();
  await expect(page.locator('.kpi-card', { hasText: '2× 爆款阈值' })).toContainText('5,000');
  await expect(page.locator('.kpi-card', { hasText: '爆款 / 评赞比' })).toContainText('1 / 14.5%');
  await capture('03-creators.png');
});

test('收尾：全程无渲染层控制台错误', async () => {
  expect(consoleErrors).toEqual([]);
});
