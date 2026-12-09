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
const EVIDENCE = join(REPO_ROOT, 'docs', 'evidence', 'v4.0', 'phase3');
const SANDBOX = join(REPO_ROOT, 'sandbox', 'e2e-phase3');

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

test('准备：新建项目并导入视频与图片素材', async () => {
  await page.getByTestId('nav-workspace').click();
  await page.getByTestId('new-project').click();
  await page.getByTestId('create-project-title').fill('剪辑素材测试项目');
  await page.getByTestId('create-project-submit').click();
  await expect(page.locator('.project-card').first()).toBeVisible();
  await page.locator('.project-card').first().click();
  await expect(page.getByTestId('page-studio')).toBeVisible();

  const videoPath = join(SANDBOX, 'dummy.mp4');
  const imagePath = join(SANDBOX, 'cover.png');
  await writeFile(videoPath, Buffer.from('fake-mp4-payload'));
  await writeFile(imagePath, Buffer.from(PNG_1X1, 'base64'));
  await app.evaluate(
    ({ dialog }, paths: string[]) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths });
    },
    [videoPath, imagePath],
  );

  await page.getByTestId('nav-media').click();
  await expect(page.getByTestId('page-media')).toBeVisible();
  await expect(page.getByTestId('media-import')).toBeVisible();
  await capture('01-media-empty.png');

  await page.getByTestId('media-import').click();
  await expect(page.locator('.media-item')).toHaveCount(2);
  await page.locator('.media-item', { hasText: 'dummy.mp4' }).click();
  await expect(page.locator('.media-detail-title')).toContainText('dummy.mp4');
  await capture('02-media-assets.png');
});

test('字幕：手动添加片段、保存并写入 .srt', async () => {
  await page.getByTestId('subtitle-add').click();
  const row = page.locator('.cue-table tbody tr').first();
  await row.locator('.cue-input').first().fill('00:00.000');
  await row.locator('.cue-input').nth(1).fill('00:00.020');
  await row.locator('.cue-text').fill('测试口播第一句');
  await page.getByTestId('subtitle-add').click();
  const second = page.locator('.cue-table tbody tr').nth(1);
  await second.locator('.cue-input').first().fill('00:00.020');
  await second.locator('.cue-input').nth(1).fill('00:02.000');
  await second.locator('.cue-text').fill('测试口播第二句');

  await page.getByTestId('subtitle-save').click();
  await expect(page.locator('.toast.is-success').last()).toContainText('字幕已保存', {
    timeout: 20_000,
  });

  const projects = await page.evaluate(async () => {
    const result = await window.mediadesk.projects.list();
    return result.ok ? result.data : [];
  });
  const folder = projects[0]?.folderRelPath ?? '';
  const srt = await readFile(join(workspaceRoot, 'projects', folder, 'media', 'dummy.srt'), 'utf8');
  expect(srt).toContain('测试口播第一句');
  expect(srt).toContain('00:00:00,020 --> 00:00:02,000');
  await capture('03-subtitle-editor.png');
});

test('封面：无生图模型时生成给出明确错误', async () => {
  await page.getByRole('button', { name: '封面与配图' }).click();
  await expect(page.getByTestId('cover-panel')).toBeVisible();
  await page
    .locator('.cover-panel textarea')
    .fill('冬日傍晚的火锅店门口，暖色灯光，老板第一人称讲述');
  await page.getByTestId('cover-generate').click();
  await expect(page.locator('.toast.is-error').last()).toContainText('尚未配置', {
    timeout: 20_000,
  });
  await capture('04-cover-panel.png');
});

test('剪辑导演：无模型时明确报错；纯 JSON 剪映草稿可离线导出', async () => {
  await page.getByRole('button', { name: '剪辑导演与导出' }).click();
  await expect(page.getByTestId('edit-panel')).toBeVisible();
  await page.getByTestId('edit-plan').click();
  await expect(page.locator('.toast.is-error').last()).toContainText('尚未配置', {
    timeout: 20_000,
  });

  await page.getByTestId('jianying-export').click();
  await page.waitForTimeout(2500);
  const exportVisible = await page
    .getByTestId('export-result')
    .isVisible()
    .catch(() => false);
  if (!exportVisible) {
    const toastText = await page
      .locator('.toast')
      .last()
      .textContent()
      .catch(() => '无提示');
    throw new Error(`导出失败提示：${toastText ?? ''}`);
  }
  await expect(page.getByTestId('export-result')).toContainText('已导出', {
    timeout: 30_000,
  });
  await capture('05-jianying-export.png');

  const projects = await page.evaluate(async () => {
    const result = await window.mediadesk.projects.list();
    return result.ok ? result.data : [];
  });
  const folder = projects[0]?.folderRelPath ?? '';
  const exportsDir = join(workspaceRoot, 'projects', folder, 'exports');
  const dirs = await readdir(exportsDir);
  const draftDir = dirs.find((name) => name.startsWith('jianying_'));
  expect(draftDir).toBeTruthy();
  const draftDirPath = join(exportsDir, draftDir ?? '');
  const content = JSON.parse(await readFile(join(draftDirPath, 'draft_content.json'), 'utf8')) as {
    materials: {
      videos: Array<{ id: string; path: string }>;
      audios: Array<{ id: string; path: string }>;
      texts: Array<{ id: string }>;
    };
    tracks: Array<{
      type: string;
      segments: Array<{
        material_id: string;
        target_timerange: { start: number; duration: number };
      }>;
    }>;
  };
  const materialIds = new Set(
    [...content.materials.videos, ...content.materials.audios, ...content.materials.texts].map(
      (material) => material.id,
    ),
  );
  expect(content.tracks.some((track) => track.type === 'video')).toBe(true);
  expect(content.tracks.some((track) => track.type === 'text')).toBe(true);
  for (const track of content.tracks) {
    for (const segment of track.segments) {
      expect(materialIds.has(segment.material_id)).toBe(true);
      expect(segment.target_timerange.start).toBeGreaterThanOrEqual(0);
      expect(segment.target_timerange.duration).toBeGreaterThanOrEqual(0);
    }
  }
  const videoMaterial = content.materials.videos[0];
  expect(videoMaterial).toBeTruthy();
  const materialBytes = await readFile(videoMaterial?.path ?? '');
  expect(materialBytes.byteLength).toBeGreaterThan(0);
  const meta = JSON.parse(await readFile(join(draftDirPath, 'draft_meta_info.json'), 'utf8')) as {
    draft_name: string;
  };
  expect(meta.draft_name).toBe(draftDir);
});

test('设置页：ASR 与本地媒体工具状态真实展示', async () => {
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('page-settings')).toContainText('语音转写（ASR，可选）');
  await expect(page.getByTestId('page-settings')).toContainText('本地媒体工具（可选）');
  await capture('06-settings-media.png');
});

test('收尾：全程无渲染层控制台错误', async () => {
  expect(consoleErrors).toEqual([]);
});
