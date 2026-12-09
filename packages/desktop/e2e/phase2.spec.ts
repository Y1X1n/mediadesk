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
const EVIDENCE = join(REPO_ROOT, 'docs', 'evidence', 'v4.0', 'phase2');
const SANDBOX = join(REPO_ROOT, 'sandbox', 'e2e-phase2');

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

test('准备：新建项目并写入含 AI 套话的主稿', async () => {
  await page.getByTestId('nav-workspace').click();
  await page.getByTestId('new-project').click();
  await page.getByTestId('create-project-title').fill('冬季门店引流口播');
  await page.getByTestId('create-project-submit').click();
  await page.locator('.project-card').first().click();
  await expect(page.getByTestId('page-studio')).toBeVisible();
  await page
    .getByTestId('script-editor')
    .fill(
      '综上所述，我们不仅要赋能门店，更是要打造闭环。在这个快速变化的时代，让我们一起来看看。首先看选址，其次看产品，最后看服务。',
    );
  await expect
    .poll(
      async () =>
        page.evaluate(async () => {
          const result = await window.mediadesk.projects.list();
          if (!result.ok) {
            return '';
          }
          const project = result.data[0];
          if (project === undefined) {
            return '';
          }
          const script = await window.mediadesk.script.read(project.id);
          return script.ok ? script.data.content : '';
        }),
      { timeout: 10_000 },
    )
    .toContain('综上所述');
});

test('选题与拆解：粘贴参考入库、抽屉与真实错误路径', async () => {
  await page.getByTestId('nav-radar').click();
  await expect(page.getByTestId('page-radar')).toBeVisible();
  await expect(page.getByTestId('radar-import-csv')).toBeVisible();
  await capture('01-radar-empty.png');

  await page.getByTestId('radar-import-text').click();
  await page
    .locator('.modal textarea')
    .fill('开头三秒：冬天门店没客流，问题不在天气。中段讲三个动作，结尾引导到店。');
  await page.getByRole('button', { name: '入库' }).click();
  await expect(page.locator('.radar-row').first()).toBeVisible();
  await expect(page.getByTestId('radar-drawer')).toBeVisible();
  await expect(page.locator('.radar-row').first()).toContainText('播放 未知');
  await expect(page.getByTestId('radar-drawer')).toContainText('问题不在天气');
  await capture('02-radar-drawer.png');

  await page.getByTestId('radar-deconstruct').click();
  await expect(page.locator('.toast.is-error').last()).toContainText('尚未配置', {
    timeout: 20_000,
  });
});

test('创作室：去 AI 味本地扫描、重写与三版生成在无模型时给出明确错误', async () => {
  await page.getByTestId('nav-studio').click();
  await page.getByTestId('studio-deai').click();
  await expect(page.getByTestId('deai-modal')).toBeVisible();
  await expect(page.getByTestId('deai-modal')).toContainText('命中');
  await expect(page.getByTestId('deai-modal')).toContainText('套话词');
  await capture('03-studio-deai-scan.png');

  await page.getByTestId('deai-rewrite').click();
  await expect(page.locator('.toast.is-error').last()).toContainText('尚未配置', {
    timeout: 20_000,
  });
  await page.getByRole('button', { name: '关闭' }).last().click();

  await page.getByTestId('studio-generate-variants').click();
  await expect(page.getByTestId('variants-modal')).toBeVisible();
  await expect(page.getByTestId('variants-modal')).toContainText('尚未配置', {
    timeout: 20_000,
  });
  await capture('04-studio-variants-error.png');
  await page.getByTestId('variants-modal').getByRole('button', { name: '关闭' }).last().click();

  await page.getByTestId('studio-prep').click();
  await expect(page.getByTestId('prep-modal')).toBeVisible();
  await expect(page.getByTestId('prep-modal')).toContainText('还没有提词稿');
  await page.getByRole('button', { name: '立即生成' }).click();
  await expect(page.locator('.toast.is-error').last()).toContainText('尚未配置', {
    timeout: 20_000,
  });
  await page.getByTestId('prep-modal').getByRole('button', { name: '关闭' }).last().click();
});

test('设置页：DeepSeek 工具能力可真实保存', async () => {
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('page-settings')).toContainText('DeepSeek 工具能力');
  await page.locator('#deepseek-base-url').fill('https://api.deepseek.com');
  await page.getByRole('button', { name: '保存工具配置' }).click();
  await expect(page.locator('.toast.is-success').last()).toContainText('DeepSeek 工具配置已保存');
  await capture('05-settings-tools.png');
});

test('收尾：全程无渲染层控制台错误', async () => {
  expect(consoleErrors).toEqual([]);
});
