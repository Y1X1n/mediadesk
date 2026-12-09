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
import { createEngine } from '@mediadesk/engine';
import { WAVE3_REPORT, WAVE3_TRANSCRIPT } from './wave3-fixture.js';

const MAIN = fileURLToPath(new URL('../dist/main/index.js', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const EVIDENCE = join(REPO_ROOT, 'docs', 'evidence', 'v5.0', 'wave3');
const SANDBOX = join(REPO_ROOT, 'sandbox', 'e2e-wave3');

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
  const engine = createEngine({
    workspaceRoot,
    credentialPersistence: { load: async () => null, save: async () => undefined },
  });
  await engine.init();
  const reference = engine.radar.importText({ title: '冬天门店引流', text: WAVE3_TRANSCRIPT });
  engine.db
    .prepare(
      'UPDATE references_items SET platform = ?, status = ?, deep_breakdown_json = ? WHERE id = ?',
    )
    .run('douyin', 'active', JSON.stringify(WAVE3_REPORT), reference.id);
  engine.close();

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

test('8 章节报告：比例尺点击定位、钩子筛选、结构链联动新逐字稿', async () => {
  await page.getByTestId('nav-breakdown').click();
  await expect(page.getByTestId('page-breakdown')).toBeVisible();
  await page.locator('.activity-row', { hasText: '冬天门店引流' }).first().click();
  await expect(page.getByTestId('breakdown-stages')).toBeVisible();
  await expect(page.getByTestId('stage-scale')).toBeVisible();
  expect(await page.getByTestId('stage-scale').locator('.stage-segment').count()).toBe(3);

  await page.getByTestId('stage-scale').locator('.stage-segment').nth(1).click();
  const stageCards = page.getByTestId('breakdown-stages').locator('.stage-card');
  await expect(stageCards.nth(1)).toHaveClass(/is-highlighted/);

  await page.getByRole('button', { name: '钩子', exact: true }).click();
  await expect(stageCards).toHaveCount(1);

  await page.getByTestId('structure-chain').getByRole('button').first().click();
  await expect(page.getByTestId('ready-segments').locator('.stage-card').first()).toHaveClass(
    /is-highlighted/,
  );
  await capture('01-breakdown-report.png');
});

test('评论区 AI 分析：无模型时明确错误并可回报告', async () => {
  await page.getByRole('button', { name: '评论区 AI 分析' }).click();
  await page.locator('.report-section textarea').fill('太贵了\n太远了\n能不能外卖');
  await page.getByRole('button', { name: 'AI 分析评论' }).click();
  await expect(page.locator('.toast.is-error').last()).toContainText('尚未配置', {
    timeout: 20_000,
  });
  await capture('02-breakdown-comments.png');
});

test('我的选题：分组增删、双维筛选与加入分组', async () => {
  await page.getByTestId('nav-topics').click();
  await expect(page.getByTestId('page-topics')).toBeVisible();
  await expect(page.locator('.topic-card').first()).toContainText('冬天门店引流');
  await expect(page.locator('.topic-card').first()).toContainText('深度拆解 ✓');

  await page.locator('input[placeholder="新分组名称"]').fill('烘焙选题');
  await page.getByRole('button', { name: '新建', exact: true }).click();
  await expect(page.locator('.creator-item', { hasText: '烘焙选题' })).toBeVisible();
  await expect(page.locator('.topic-card')).toHaveCount(0);

  await page.locator('.creator-item', { hasText: '全部选题' }).click();
  await expect(page.locator('.topic-card').first()).toBeVisible();
  await page.locator('.topic-card').first().locator('select').selectOption({ label: '烘焙选题' });
  await expect(page.locator('.toast.is-success').last()).toContainText('已加入分组');
  await page.locator('.creator-item', { hasText: '烘焙选题' }).click();
  await expect(page.locator('.topic-card').first()).toContainText('烘焙选题');

  await page.locator('.radar-toolbar select').selectOption('breakdown');
  await expect(page.locator('.topic-card').first()).toBeVisible();
  await capture('03-topics.png');
});

test('收尾：全程无渲染层控制台错误', async () => {
  expect(consoleErrors).toEqual([]);
});
