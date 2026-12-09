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

const MAIN = fileURLToPath(new URL('../dist/main/index.js', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const EVIDENCE = join(REPO_ROOT, 'docs', 'evidence', 'v5.1');
const SANDBOX = join(REPO_ROOT, 'sandbox', 'e2e-v51');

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
  const account = await engine.accounts.create({
    name: '门店增长主理人',
    roleDesc: '实体门店增长顾问',
    toneStyle: '直接可信',
  });
  await engine.projects.create({ title: '渠道联调项目', goal: '验证首页入口' });
  const playChannel = engine.upsertChannelAccount({
    platform: 'youtube',
    accountId: account.id,
    handleName: '播放量测试频道',
    followers: 1200,
    totalReads: 777,
    totalPlays: 9999,
  });
  engine.recordChannelSnapshot({ channelAccountId: playChannel.id, followers: 1200 });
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
  await page.waitForTimeout(500);
  const buffer = await page.screenshot({ fullPage: false, scale: 'css' });
  expect(buffer.readUInt32BE(16)).toBe(1440);
  expect(buffer.readUInt32BE(20)).toBe(900);
  await writeFile(join(EVIDENCE, name), buffer);
}

test('首页 7 渠道矩阵：去添加直接弹对应平台弹窗，不离开首页', async () => {
  await expect(page.getByTestId('page-home')).toBeVisible();
  await expect(page.getByTestId('platform-connect-douyin')).toBeVisible();
  await page.waitForTimeout(600);
  await page.getByTestId('platform-connect-douyin').click();
  await expect(page.getByTestId('page-home')).toBeVisible();
  await expect(page.getByTestId('channel-connect-modal')).toBeVisible();
  await expect(page.getByTestId('channel-connect-modal')).toHaveAttribute(
    'data-platform',
    'douyin',
  );
  await page.getByTestId('channel-tab-manual').click();
  await expect(page.getByTestId('channel-connect-persona')).toBeVisible();
  await capture('02-channel-connect-modal.png');
  await page.getByTestId('channel-connect-persona').selectOption({ label: '门店增长主理人' });
  await page.getByTestId('channel-connect-handle').fill('抖音门店号');
  await page.getByTestId('channel-connect-followers').fill('3210');
  await page.getByTestId('channel-connect-save').click();
  await expect(page.locator('.toast.is-success').last()).toContainText('渠道账号已保存', {
    timeout: 20_000,
  });
  await expect(page.getByTestId('platform-card-douyin')).toContainText('已绑定');
  await expect(page.getByTestId('platform-card-douyin')).toContainText('3,210');
  await capture('01-home-channels.png');
});

test('已有渠道可编辑，首页卡片实时更新', async () => {
  await page.getByTestId('platform-connect-douyin').click();
  await expect(page.getByTestId('channel-connect-modal')).toBeVisible();
  await expect(page.getByTestId('channel-connect-handle')).toHaveValue('抖音门店号');
  await page.getByTestId('channel-connect-handle').fill('抖音门店号（编辑后）');
  await page.getByTestId('channel-connect-followers').fill('4321');
  await page.getByTestId('channel-connect-save').click();
  await expect(page.getByTestId('platform-card-douyin')).toContainText('抖音门店号（编辑后）');
  await expect(page.getByTestId('platform-card-douyin')).toContainText('4,321');
});

test('账号数据：totalReads / totalPlays 回退渲染、编辑入口与趋势刷新', async () => {
  await page.getByTestId('nav-selfmedia').click();
  await expect(page.getByTestId('page-selfmedia')).toBeVisible();
  const card = page.locator('.channel-card', { hasText: '播放量测试频道' });
  await expect(card).toContainText('777');
  await expect(card).toContainText('9,999');
  await expect(card.getByRole('button', { name: '编辑' })).toBeVisible();
  await card.getByRole('button', { name: '编辑' }).click();
  await expect(page.getByTestId('channel-connect-modal')).toBeVisible();
  await expect(page.getByTestId('channel-connect-handle')).toHaveValue('播放量测试频道');
  await page.getByRole('button', { name: '取消' }).click();
  await expect(page.getByTestId('account-channels')).toHaveCount(0);
  await page.getByTestId('nav-accounts').click();
  await expect(page.getByTestId('account-channels')).toBeVisible();
  await expect(page.getByTestId('account-channels')).toContainText('播放量测试频道');
  await capture('03-account-channels.png');
});

test('设置页展示 pi-ai 原生 OAuth 订阅登录入口', async () => {
  await page.getByTestId('nav-settings').click();
  const codexCard = page.getByTestId('provider-card-openai-codex');
  await expect(codexCard).toBeVisible();
  await expect(codexCard.getByRole('button', { name: 'OAuth 订阅登录' })).toBeVisible();
  await capture('04-settings-oauth.png');
});

test('首页全部项目跳转 shortcopy，portal sessionStatus 仅返回布尔值', async () => {
  await page.getByTestId('nav-home').click();
  await page.getByRole('button', { name: '全部项目' }).click();
  await expect(page.getByTestId('page-shortcopy')).toBeVisible();
  const status = await page.evaluate(async () => window.mediadesk.portal.sessionStatus());
  expect(status.ok).toBe(true);
  if (status.ok) {
    expect(Object.values(status.data).every((value) => typeof value === 'boolean')).toBe(true);
    expect(JSON.stringify(status.data)).not.toMatch(/cookie|token|session=/i);
  }
});

test('官方后台会话状态只返回布尔值，并驱动待建档徽章', async () => {
  await app.evaluate(async ({ session }) => {
    await session.fromPartition('persist:creator-portals').cookies.set({
      url: 'https://mp.weixin.qq.com/',
      name: 'e2e_session_probe',
      value: '1',
    });
  });
  await page.reload();
  await expect(page.getByTestId('page-home')).toBeVisible();
  await expect(page.getByTestId('platform-card-wechat')).toContainText('后台已登录 · 待建档');
  const status = await page.evaluate(async () => window.mediadesk.portal.sessionStatus());
  expect(status.ok).toBe(true);
  if (status.ok) {
    expect(status.data['wechat']).toBe(true);
    expect(JSON.stringify(status.data)).not.toMatch(/cookie|token|session=/i);
  }
  await capture('05-portal-session-status.png');
  await app.evaluate(async ({ session }) => {
    await session
      .fromPartition('persist:creator-portals')
      .cookies.remove('https://mp.weixin.qq.com/', 'e2e_session_probe');
  });
});

test('收尾：全程无渲染层控制台错误', async () => {
  expect(consoleErrors).toEqual([]);
});
