import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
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
const EVIDENCE = join(REPO_ROOT, 'docs', 'evidence', 'v4.0', 'phase4');
const FINAL = join(REPO_ROOT, 'docs', 'evidence', 'v4.0', 'final');
const SANDBOX = join(REPO_ROOT, 'sandbox', 'e2e-phase4');

const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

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
  await mkdir(FINAL, { recursive: true });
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

async function capture(name: string, dir = EVIDENCE): Promise<void> {
  const buffer = await page.screenshot({ fullPage: false, scale: 'css' });
  expect(buffer.readUInt32BE(16)).toBe(1440);
  expect(buffer.readUInt32BE(20)).toBe(900);
  await writeFile(join(dir, name), buffer);
}

async function projectFolder(): Promise<string> {
  const projects = await page.evaluate(async () => {
    const result = await window.mediadesk.projects.list();
    return result.ok ? result.data : [];
  });
  return projects[0]?.folderRelPath ?? '';
}

test('准备：创建项目与主稿并渲染公众号排版', async () => {
  await page.getByTestId('nav-workspace').click();
  await page.getByTestId('new-project').click();
  await page.getByTestId('create-project-title').fill('公众号发布测试');
  await page.getByTestId('create-project-submit').click();
  await page.locator('.project-card').first().click();
  await expect(page.getByTestId('page-studio')).toBeVisible();
  await page
    .getByTestId('script-editor')
    .fill(
      '# 冬季门店引流\n\n冬天门店没客流，问题不在天气。\n\n## 三个动作\n\n1. 门口暖光\n2. 试吃台\n3. 晚间套餐\n\n**先做第一条**，一周后看数据。',
    );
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
    .toContain('三个动作');

  await page.getByTestId('nav-publish').click();
  await expect(page.getByTestId('page-publish')).toBeVisible();
  await expect(page.getByTestId('publish-wechat')).toBeVisible();
  const frame = page.frameLocator('[data-testid="wechat-preview"]');
  await expect(frame.locator('body')).toContainText('冬天门店没客流');
  await expect(frame.locator('body')).toContainText('三个动作');
  await capture('01-wechat-preview.png');

  await page.getByRole('button', { name: '极简杂志' }).click();
  await expect(frame.locator('body')).toContainText('冬天门店没客流');

  await page.getByTestId('publish-export-html').click();
  await expect(page.locator('.toast.is-success').last()).toContainText('已导出', {
    timeout: 20_000,
  });
  const folder = await projectFolder();
  const exportsPath = join(workspaceRoot, 'projects', folder, 'exports');
  const dirs = await readdir(exportsPath);
  const wechatDir = dirs.find((name) => name.startsWith('wechat_') && !name.endsWith('.zip'));
  expect(wechatDir).toBeTruthy();
  const html = await readFile(join(exportsPath, wechatDir ?? '', 'article.html'), 'utf8');
  expect(html).toContain('三个动作');
  expect(html).toContain('style=');
  const zipName = dirs.find((name) => name.startsWith('wechat_') && name.endsWith('.zip'));
  expect(zipName).toBeTruthy();
  const zipBytes = await readFile(join(exportsPath, zipName ?? ''));
  expect(zipBytes.subarray(0, 2).toString('utf8')).toBe('PK');

  const appId = 'wx1234567890abcdef';
  const appSecret = 'secret-abcdef-123456';
  await page.getByTestId('wechat-appid').fill(appId);
  await page.getByTestId('wechat-secret').fill(appSecret);
  await page.getByTestId('wechat-save-config').click();
  await expect(page.locator('.toast.is-success').last()).toContainText('公众号凭据已加密保存');
  await page.getByTestId('wechat-appid').waitFor();
  const placeholder = await page.getByTestId('wechat-appid').getAttribute('placeholder');
  expect(placeholder).toContain('已配置');
  const secrets = await readFile(join(userDataDir, 'secrets.json'), 'utf8');
  expect(secrets).not.toContain(appSecret);
  expect(secrets).not.toContain('wx1234567890abcdef');
  await expect(page.getByTestId('publish-push')).toBeVisible();
});

test('多平台导出：无模型时明确报错，页面与平台列表真实可用', async () => {
  await page.getByRole('button', { name: '多平台导出' }).click();
  await expect(page.getByTestId('publish-platform')).toBeVisible();
  await expect(page.getByTestId('platform-generate')).toBeVisible();
  await page.getByTestId('platform-generate').click();
  await expect(page.locator('.toast.is-error').last()).toContainText('尚未配置', {
    timeout: 20_000,
  });
  await capture('02-platform-export.png');
});

test('数据复盘：手动发布记录、录入真实指标、AI 复盘错误路径', async () => {
  await page.getByRole('button', { name: '数据复盘' }).click();
  await expect(page.getByTestId('publish-review')).toBeVisible();
  await page.getByRole('button', { name: '添加记录' }).click();
  const modal = page.getByTestId('page-publish').locator('.modal');
  await modal.getByRole('button', { name: '添加' }).click();
  await expect(page.locator('.review-item').first()).toBeVisible();
  await expect(page.locator('.review-item').first()).toContainText('douyin');

  const metrics = page.getByTestId('publish-review').locator('.metrics-grid input');
  await metrics.nth(0).fill('12000');
  await metrics.nth(1).fill('800');
  await metrics.nth(3).fill('65');
  await page.getByTestId('publish-review').getByRole('button', { name: '保存数据' }).click();
  await expect(page.locator('.toast.is-success').last()).toContainText('已保存', {
    timeout: 20_000,
  });

  const records = await page.evaluate(async () => {
    const result = await window.mediadesk.publish.records();
    return result.ok ? result.data : [];
  });
  expect(records[0]?.metrics.views).toBe(12000);
  expect(records[0]?.metrics.likes).toBe(800);

  await page.getByTestId('review-analyze').click();
  await expect(page.locator('.toast.is-error').last()).toContainText('尚未配置', {
    timeout: 20_000,
  });
  await capture('03-publish-review.png');
});

test('补齐素材与参考库，用于最终 7 页截图', async () => {
  await page.getByTestId('nav-radar').click();
  await page.getByTestId('radar-import-text').click();
  await page.locator('.modal textarea').fill('冬天门店没客流，问题不在天气，三个动作讲清楚。');
  await page.getByRole('button', { name: '入库' }).click();
  await expect(page.locator('.radar-row').first()).toBeVisible();
  await capture('04-radar.png');

  const imagePath = join(SANDBOX, 'final-cover.png');
  await writeFile(imagePath, Buffer.from(PNG_1X1, 'base64'));
  await app.evaluate(
    ({ dialog }, paths: string[]) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths });
    },
    [imagePath],
  );
  await page.getByTestId('nav-media').click();
  await page.getByTestId('media-import').click();
  await expect(page.locator('.media-item').first()).toBeVisible();
  await capture('05-media.png');

  await page.getByTestId('nav-accounts').click();
  await page.getByTestId('new-account').click();
  await page.getByTestId('account-name').fill('老王说餐饮');
  await page.getByTestId('save-account').click();
  await expect(page.locator('.account-item').first()).toBeVisible();
  await capture('06-accounts.png');
});

test('最终 7 页 1440×900 截图', async () => {
  // 等待操作提示 Toast 自然消失，保证交付截图干净。
  await page.waitForTimeout(5000);
  const pages: Array<{ nav: string; file: string; expect: string }> = [
    { nav: 'nav-workspace', file: '01-workspace.png', expect: 'page-workspace' },
    { nav: 'nav-studio', file: '02-studio.png', expect: 'page-studio' },
    { nav: 'nav-radar', file: '03-radar.png', expect: 'page-radar' },
    { nav: 'nav-media', file: '04-media.png', expect: 'page-media' },
    { nav: 'nav-publish', file: '05-publish.png', expect: 'page-publish' },
    { nav: 'nav-accounts', file: '06-accounts.png', expect: 'page-accounts' },
    { nav: 'nav-settings', file: '07-settings.png', expect: 'page-settings' },
  ];
  for (const entry of pages) {
    await page.getByTestId(entry.nav).click();
    await expect(page.getByTestId(entry.expect)).toBeVisible();
    await capture(entry.file, FINAL);
  }
});

test('收尾：全程无渲染层控制台错误', async () => {
  expect(consoleErrors).toEqual([]);
});
