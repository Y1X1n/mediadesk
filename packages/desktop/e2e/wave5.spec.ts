import { execFile } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { createEngine } from '@mediadesk/engine';

const execFileAsync = promisify(execFile);
const MAIN = fileURLToPath(new URL('../dist/main/index.js', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const FFMPEG = join(REPO_ROOT, 'resources', 'bin', 'win32-x64', 'ffmpeg.exe');
const EVIDENCE = join(REPO_ROOT, 'docs', 'evidence', 'v5.0', 'wave5');
const SANDBOX = join(REPO_ROOT, 'sandbox', 'e2e-wave5');

test.describe.configure({ mode: 'serial' });
let workspaceRoot = '';
let userDataDir = '';
let videoPath = '';
let app: ElectronApplication;
let page: Page;
const consoleErrors: string[] = [];
const mcpPort = 24000 + Math.floor(Math.random() * 5000);

test.beforeAll(async () => {
  workspaceRoot = join(SANDBOX, `ws-${randomUUID().slice(0, 8)}`);
  userDataDir = join(SANDBOX, `ud-${randomUUID().slice(0, 8)}`);
  videoPath = join(SANDBOX, 'wave5-sample.mp4');
  await mkdir(workspaceRoot, { recursive: true });
  await mkdir(userDataDir, { recursive: true });
  await mkdir(EVIDENCE, { recursive: true });
  await execFileAsync(FFMPEG, [
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=c=0xEA580C:s=320x240:d=1',
    '-pix_fmt',
    'yuv420p',
    videoPath,
  ]);
  const engine = createEngine({
    workspaceRoot,
    credentialPersistence: { load: async () => null, save: async () => undefined },
  });
  await engine.init();
  const project = await engine.projects.create({ title: 'Wave5 发布测试' });
  await engine.projects.saveScript(project.id, {
    content: '这是一段用于发布台测试的文案。',
    origin: 'human',
    forceSnapshot: true,
  });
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
  await page
    .getByTestId('nav-settings')
    .click()
    .catch(() => undefined);
  const enabled = page.getByTestId('mcp-enabled');
  if (await enabled.isChecked().catch(() => false)) {
    await enabled.uncheck();
    await page.getByTestId('mcp-save').click();
    await expect(page.locator('.toast.is-success').last()).toContainText('已关闭', {
      timeout: 20_000,
    });
  }
  await app.close();
  await rm(SANDBOX, { recursive: true, force: true });
});

async function capture(name: string): Promise<void> {
  const buffer = await page.screenshot({ fullPage: false, scale: 'css' });
  expect(buffer.readUInt32BE(16)).toBe(1440);
  expect(buffer.readUInt32BE(20)).toBe(900);
  await writeFile(join(EVIDENCE, name), buffer);
}

test('本地 MCP：启用、复制含真实 Token 的客户端 JSON、重置 Token', async () => {
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('mcp-enabled')).toBeVisible();
  await page.getByTestId('mcp-enabled').check();
  await page.getByTestId('mcp-port').fill(String(mcpPort));
  await page.getByTestId('mcp-save').click();
  await expect(page.locator('.toast.is-success').last()).toContainText('MCP Server 已启动', {
    timeout: 20_000,
  });
  await expect(page.locator('.badge.is-success').filter({ hasText: '运行中' })).toBeVisible();

  await page.getByTestId('mcp-copy').click();
  await expect(page.locator('.toast.is-success').last()).toContainText('已复制', {
    timeout: 10_000,
  });
  const clipboard = await app.evaluate(({ clipboard: electronClipboard }) =>
    electronClipboard.readText(),
  );
  expect(clipboard).toContain(`http://127.0.0.1:${mcpPort}/mcp`);
  expect(clipboard).toMatch(/Bearer [a-f0-9]{48}/);

  await page.getByTestId('mcp-rotate').click();
  await expect(page.locator('.toast.is-success').last()).toContainText('MCP Token 已重置', {
    timeout: 10_000,
  });
  await page.waitForTimeout(3200);
  await capture('01-mcp-settings.png');
});

test('视频发布台：对话框导入视频，ffprobe 预检并显示首帧双封面', async () => {
  await page.getByTestId('nav-publish').click();
  await expect(page.getByTestId('page-publish')).toBeVisible();
  if (
    !(await page
      .getByTestId('publish-platform')
      .isVisible()
      .catch(() => false))
  ) {
    await page.getByTestId('page-publish').getByRole('button', { name: 'Wave5 发布测试' }).click();
  }
  await page.getByRole('button', { name: '多平台导出' }).click();
  await expect(page.getByTestId('publish-platform')).toBeVisible();
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
  }, videoPath);
  await page.getByTestId('publish-prepare-video').click();
  await expect(page.getByTestId('publish-video-status')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('publish-video-status')).toContainText('ffprobe 已探测');
  await expect(page.getByTestId('publish-video-status')).toContainText('竖版 1080×1920');
  await expect(page.getByTestId('publish-video-status')).toContainText('横版 1280×720');
  expect(await page.getByTestId('publish-video-status').locator('img').count()).toBe(2);
  await page.waitForTimeout(3200);
  await capture('02-publish-video.png');
});

test('收尾：全程无渲染层控制台错误', async () => {
  expect(consoleErrors).toEqual([]);
});
