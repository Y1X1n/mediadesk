import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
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
const EVIDENCE = join(REPO_ROOT, 'docs', 'evidence', 'v4.0', 'phase1');
const SANDBOX = join(REPO_ROOT, 'sandbox', 'e2e-phase1');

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

test('启动：node:sqlite 可用、三栏外壳与无控制台报错', async () => {
  await expect(page.getByTestId('shell-sidebar')).toBeVisible();
  await expect(page.getByTestId('page-home')).toBeVisible();
  await expect(page.getByTestId('copilot-drawer')).toHaveCount(0);
  await page.getByTestId('nav-workspace').click();
  await expect(page.getByTestId('page-workspace')).toBeVisible();
  await page.keyboard.press('Control+l');
  await expect(page.getByTestId('copilot-drawer')).toBeVisible();

  const info = await page.evaluate(async () => {
    const result = await window.mediadesk.settings.info();
    return result.ok ? result.data : null;
  });
  expect(info).not.toBeNull();
  expect(info?.engine.sqlite).toBe(true);
  expect(info?.engine.schemaVersion).toBeGreaterThanOrEqual(1);
  expect(info?.engine.workspaceRoot).toBe(workspaceRoot);
  expect(info?.encryption.available).toBe(true);

  await capture('01-workspace-empty.png');
});

test('账号：新建账号并同步 profile.md', async () => {
  await page.getByTestId('nav-accounts').click();
  await expect(page.getByTestId('page-accounts')).toBeVisible();
  await page.getByTestId('new-account').click();
  await page.getByTestId('account-name').fill('老王说餐饮');
  await page.locator('#account-role').fill('在二线城市经营三家火锅店，亲自出镜讲经营与选品');
  await page.getByTestId('save-account').click();
  await expect(page.locator('.account-item').first()).toBeVisible();

  const accounts = await page.evaluate(async () => {
    const result = await window.mediadesk.accounts.list();
    return result.ok ? result.data : [];
  });
  expect(accounts).toHaveLength(1);
  expect(accounts[0]?.name).toBe('老王说餐饮');
  const profilePath = join(workspaceRoot, 'accounts', accounts[0]?.slug ?? '', 'profile.md');
  const profile = await readFile(profilePath, 'utf8');
  expect(profile).toContain('# 账号：老王说餐饮');
  expect(profile).toContain('## 已学到的规律');
  await capture('03-accounts.png');
});

test('工作台：真实新建项目与阶段自由切换', async () => {
  await page.getByTestId('nav-workspace').click();
  await expect(page.getByTestId('page-workspace')).toBeVisible();
  await page.getByTestId('new-project').click();
  await page.getByTestId('create-project-title').fill('冬季门店引流口播');
  await page.getByTestId('create-project-submit').click();
  await expect(page.locator('.project-card').first()).toBeVisible();

  const projects = await page.evaluate(async () => {
    const result = await window.mediadesk.projects.list();
    return result.ok ? result.data : [];
  });
  expect(projects).toHaveLength(1);
  const project = projects[0];
  expect(project?.title).toBe('冬季门店引流口播');
  expect(project?.stage).toBe('idea');
  await page.getByTestId('view-list').click();
  const select = page.getByTestId(`stage-select-${project?.id ?? ''}`);
  await select.selectOption('drafting');
  await expect(select).toHaveValue('drafting');
  const after = await page.evaluate(async () => {
    const result = await window.mediadesk.projects.list();
    return result.ok ? result.data : [];
  });
  expect(after[0]?.stage).toBe('drafting');
  await page.getByTestId('view-board').click();
  await expect(page.getByTestId('board-column-drafting')).toContainText('冬季门店引流口播');
  await capture('02-workspace-board.png');
});

test('创作室：自动保存、版本快照与透明文件', async () => {
  await page.locator('.project-card').first().click();
  await expect(page.getByTestId('page-studio')).toBeVisible();
  const editor = page.getByTestId('script-editor');
  await editor.fill('# 冬季门店引流口播\n\n第一段：门店冬天没客流，问题不在天气。\n');
  await expect
    .poll(
      async () =>
        page.evaluate(async () => {
          const projectsResult = await window.mediadesk.projects.list();
          if (!projectsResult.ok) {
            return '';
          }
          const project = projectsResult.data[0];
          if (project === undefined) {
            return '';
          }
          const script = await window.mediadesk.script.read(project.id);
          return script.ok ? script.data.content : '';
        }),
      { timeout: 10_000 },
    )
    .toContain('问题不在天气');

  const projects = await page.evaluate(async () => {
    const result = await window.mediadesk.projects.list();
    return result.ok ? result.data : [];
  });
  const folder = projects[0]?.folderRelPath ?? '';
  const scriptOnDisk = await readFile(join(workspaceRoot, 'projects', folder, 'script.md'), 'utf8');
  expect(scriptOnDisk).toContain('问题不在天气');

  await expect(page.getByTestId('version-list').locator('.version-item').first()).toBeVisible();
  await capture('04-studio.png');
});

test('设置页：密钥加密保存、遮罩显示且不明文落盘', async () => {
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('page-settings')).toBeVisible();
  await expect(page.getByTestId('provider-card-deepseek')).toBeVisible();

  const dummyKey = 'sk-test-1234567890abcdef';
  await page.getByTestId('provider-key-deepseek').fill(dummyKey);
  await page.getByTestId('provider-save-key-deepseek').click();
  await expect(page.getByTestId('provider-card-deepseek')).toContainText('sk-****cdef');
  await expect(page.getByTestId('provider-card-deepseek')).toContainText('已连接');
  await expect(page.getByTestId('provider-card-deepseek')).not.toContainText(dummyKey);

  const secrets = await readFile(join(userDataDir, 'secrets.json'), 'utf8');
  expect(secrets).not.toContain(dummyKey);
  expect(secrets).toContain('"entries"');

  await page.getByTestId('provider-card-deepseek').locator('.icon-btn').click();
  await page.getByRole('button', { name: '确认删除' }).click();
  await expect(page.getByTestId('provider-card-deepseek')).toContainText('未配置');
  await capture('05-settings.png');
});

test('副驾：Ctrl+L 收起展开，未配置模型时返回明确错误并可直达设置', async () => {
  await page.getByTestId('nav-workspace').click();
  await page.keyboard.press('Control+l');
  await expect(page.getByTestId('copilot-drawer')).toHaveCount(0);
  await page.keyboard.press('Control+l');
  await expect(page.getByTestId('copilot-drawer')).toBeVisible();

  await page.getByTestId('copilot-input').fill('帮我看看现在有哪些项目');
  await page.getByTestId('copilot-send').click();
  await expect(page.locator('.copilot-msg.is-error')).toContainText('尚未配置', {
    timeout: 20_000,
  });
  await expect(
    page.locator('.copilot-msg.is-error').getByRole('button', { name: '前往设置' }),
  ).toBeVisible();
  await capture('06-copilot-no-provider.png');
});

test('收尾：全程无渲染层控制台错误', async () => {
  expect(consoleErrors).toEqual([]);
});
