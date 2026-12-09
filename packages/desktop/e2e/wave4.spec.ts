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
import { createEngine } from '@mediadesk/engine';

const MAIN = fileURLToPath(new URL('../dist/main/index.js', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const EVIDENCE = join(REPO_ROOT, 'docs', 'evidence', 'v5.0', 'wave4');
const SANDBOX = join(REPO_ROOT, 'sandbox', 'e2e-wave4');

test.describe.configure({ mode: 'serial' });
let workspaceRoot = '';
let userDataDir = '';
let app: ElectronApplication;
let page: Page;
const consoleErrors: string[] = [];

const SCRIPT =
  '全网最低，加微信领取，绝对好用，躺赚。\n\n冬天门店没客流，问题不在天气。第一做门口暖光，第二做试吃台，第三做晚间套餐。先做第一条，一周后看数据。';

const VIRAL = {
  totalScore: 72,
  gradeLabel: '潜力爆款',
  estimatedSec: 25,
  dimensions: {
    hookPower: { score: 70, comment: '钩子尚可' },
    infoDensity: { score: 68, comment: '密度一般' },
    emotionArc: { score: 75, comment: '有起伏' },
    oralFluency: { score: 80, comment: '口语顺' },
    conversionCta: { score: 65, comment: '转化偏弱' },
  },
  actionableFixes: [
    { dimension: 'hookPower', issue: '开头偏平', suggestion: '加反常识问题' },
    { dimension: 'conversionCta', issue: '缺少互动', suggestion: '结尾加提问' },
  ],
};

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
  const project = await engine.projects.create({ title: '5步文案测试' });
  await engine.projects.saveScript(project.id, {
    content: SCRIPT,
    origin: 'human',
    forceSnapshot: true,
  });
  engine.db
    .prepare('UPDATE projects SET viral_score_json = ?, copy_step = ? WHERE id = ?')
    .run(JSON.stringify(VIRAL), 'score', project.id);
  await engine.projects.writeProjectFile(
    project.id,
    'teleprompter.md',
    '冬天门店没客流。\n\n[停顿 0.5s]\n\n先做门口暖光。',
  );
  await engine.projects.writeProjectFile(
    project.id,
    'shot_list.md',
    '| 镜号 | 景别 | 画面 | 台词 | 道具 | 时长 |\n| --- | --- | --- | --- | --- | --- |\n| 1 | 中景 | 正面口播 | 冬天门店没客流 | 店内 | 5s |',
  );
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

test('短视频 5 步：合规高亮修复、5 维雷达、镜像提词器', async () => {
  await page.getByTestId('nav-shortcopy').click();
  await expect(page.getByTestId('page-shortcopy')).toBeVisible();
  await page.getByRole('button', { name: '3 合规' }).click();
  await expect(page.getByTestId('compliance-preview')).toBeVisible();
  await expect(page.locator('.compliance-high').first()).toBeVisible();
  const highlighted = await page.locator('.compliance-high, .compliance-medium').count();
  expect(highlighted).toBeGreaterThanOrEqual(2);

  await page.getByRole('button', { name: '全部安全修复' }).click();
  await expect(page.locator('.toast.is-success').last()).toContainText('已安全修复', {
    timeout: 20_000,
  });
  await expect(page.getByTestId('compliance-preview')).not.toContainText('全网最低');

  await page.getByRole('button', { name: '4 打分' }).click();
  await expect(page.getByTestId('viral-radar')).toBeVisible();
  await expect(page.locator('.kpi-card').first()).toContainText('潜力爆款');

  await page.getByRole('button', { name: '5 定稿' }).click();
  await page.getByRole('button', { name: '全屏提词器' }).click();
  await expect(page.getByTestId('teleprompter')).toBeVisible();
  await page.locator('.prompter-toolbar input[type="checkbox"]').check();
  await expect(page.getByTestId('teleprompter-body')).toHaveAttribute('style', /scaleX\(-1\)/);
  await page.keyboard.press('Space');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('teleprompter')).toHaveCount(0);
  await capture('01-shortcopy.png');
});

test('贴图制作：真实导出 1080×1440 PNG 并校验签名与尺寸', async () => {
  await page.getByTestId('nav-cards').click();
  await expect(page.getByTestId('page-cards')).toBeVisible();
  await page.getByRole('button', { name: '新建贴图' }).first().click();
  await page.locator('.modal input').first().fill('贴图测试');
  await page.locator('.modal select').selectOption('1');
  await page.locator('.modal').getByRole('button', { name: '创建' }).click();
  await expect(page.getByTestId('cards-preview')).toBeVisible();
  const heading = page.locator('.cards-fields textarea').first();
  await heading.fill('贴图测试封面');
  await page.getByRole('button', { name: '保存贴图' }).click();
  await expect(page.locator('.toast.is-success').last()).toContainText('贴图已保存');

  await page.getByTestId('cards-export').click();
  await expect(page.locator('.toast.is-success').last()).toContainText('已导出', {
    timeout: 60_000,
  });
  const cardsDir = join(workspaceRoot, 'cards');
  const folders = await readdir(cardsDir);
  const folder = folders[0];
  expect(folder).toBeTruthy();
  const png = await readFile(join(cardsDir, folder ?? '', 'P01.png'));
  expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(png.readUInt32BE(16)).toBe(1080);
  expect(png.readUInt32BE(20)).toBe(1440);
  await capture('02-cards.png');
});

test('公众号文案：安全预览真实渲染主稿', async () => {
  await page.getByTestId('nav-wechat').click();
  await expect(page.getByTestId('page-publish')).toBeVisible();
  if (
    !(await page
      .getByTestId('publish-wechat')
      .isVisible()
      .catch(() => false))
  ) {
    await page.getByTestId('page-publish').getByRole('button', { name: '5步文案测试' }).click();
  }
  await expect(page.getByTestId('publish-wechat')).toBeVisible();
  const frame = page.frameLocator('[data-testid="wechat-preview"]');
  await expect(frame.locator('body')).toContainText('冬天门店没客流');
  await expect(page.getByTestId('wechat-appid')).toBeVisible();
  await capture('03-wechat-copy.png');
});

test('收尾：全程无渲染层控制台错误', async () => {
  expect(consoleErrors).toEqual([]);
});
