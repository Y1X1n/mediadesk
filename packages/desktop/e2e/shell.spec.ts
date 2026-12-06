import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { createDesktopFixtures, type DesktopFixtures } from './fixtures.js';

const MAIN = fileURLToPath(new URL('../dist/main/index.js', import.meta.url));
const SHELL_EVIDENCE = fileURLToPath(new URL('../../../docs/evidence/v3.0/shell', import.meta.url));
const FIXTURE_ENV = {
  MEDESK_E2E_FIXTURE: '1',
  MEDIADESK_OFFLINE: '1',
  ANTHROPIC_API_KEY: 'test-value-not-secret-123',
};

let fixtures: DesktopFixtures;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  fixtures = await createDesktopFixtures();
  await mkdir(SHELL_EVIDENCE, { recursive: true });
});

test.afterAll(async () => {
  await rm(join(fileURLToPath(new URL('../../../', import.meta.url)), 'sandbox', 'e2e-desktop'), {
    recursive: true,
    force: true,
  });
});

async function launch(root: string): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    args: [MAIN, `--root=${root}`],
    env: {
      ...process.env,
      ...FIXTURE_ENV,
      MEDESK_E2E_APP_DIR: join(root, '.task-state'),
    },
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
}

async function resize(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const window = BrowserWindow.getAllWindows()[0];
      if (window === undefined) {
        throw new Error('没有可调整的窗口');
      }
      window.setContentSize(size.width, size.height);
    },
    { width, height },
  );
  await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
}

async function capture(page: Page, name: string): Promise<void> {
  const buffer = await page.screenshot({ fullPage: false, scale: 'css' });
  expect(buffer.readUInt32BE(16)).toBe(1440);
  expect(buffer.readUInt32BE(20)).toBe(900);
  await writeFile(join(SHELL_EVIDENCE, name), buffer);
}

test('外壳：四组导航、路由切换、面包屑、折叠与 1440×900 无横向滚动', async () => {
  const { app, page } = await launch(fixtures.populated);
  try {
    await resize(app, 1440, 900);

    // 四组导航与 7 个条目（含发布占位）。
    await expect(page.getByTestId('shell-sidebar')).toBeVisible();
    for (const group of ['数据中心', '拆解中心', '文案中心', '发布中心']) {
      await expect(page.getByTestId(`nav-group-${group}`)).toBeVisible();
      await expect(page.getByTestId(`nav-group-${group}`)).toContainText(group);
    }
    await expect(page.getByTestId('nav-board')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('breadcrumb-current')).toHaveText('数据总览');

    // 看板页：内容区不横向滚动。
    const overflow = await page.evaluate(() => {
      const main = document.querySelector('[data-testid="shell-content"]') as HTMLElement | null;
      return main === null ? null : { scrollWidth: main.scrollWidth, clientWidth: main.clientWidth };
    });
    expect(overflow).not.toBeNull();
    expect(overflow?.scrollWidth ?? 0).toBeLessThanOrEqual(overflow?.clientWidth ?? 0);
    await capture(page, 'shell-board-1440x900.png');

    // 超爆选题（populated 根无 radar 配置，仅断言页面与路由；数据态由 dashboard.spec 覆盖）。
    await page.getByTestId('nav-radar').click();
    await expect(page.getByTestId('radar-page')).toBeVisible();
    await expect(page.getByTestId('breadcrumb-group')).toHaveText('拆解中心');
    await expect(page.getByTestId('breadcrumb-current')).toHaveText('超爆选题');
    await expect(page.getByTestId('nav-radar')).toHaveAttribute('aria-current', 'page');
    await expect(page).toHaveURL(/#\/radar$/);
    await capture(page, 'shell-radar-1440x900.png');

    // 超棒视频拆解。
    await page.getByTestId('nav-deconstruct').click();
    await expect(page.getByTestId('deconstruct-page')).toBeVisible();
    await expect(page.getByTestId('breadcrumb-current')).toHaveText('超棒视频拆解');
    await expect(page).toHaveURL(/#\/deconstruct$/);

    // 短视频文案。
    await page.getByTestId('nav-rewrite').click();
    await expect(page.getByTestId('rewrite-page')).toBeVisible();
    await expect(page.getByTestId('breadcrumb-current')).toHaveText('短视频文案');
    await expect(page).toHaveURL(/#\/rewrite$/);

    // 发布占位。
    await page.getByTestId('nav-publish').click();
    await expect(page.getByTestId('publish-page')).toBeVisible();
    await expect(page.getByTestId('publish-page')).toContainText('导出包');
    await expect(page.getByTestId('breadcrumb-group')).toHaveText('发布中心');
    await expect(page.getByTestId('breadcrumb-current')).toHaveText('视频矩阵发布');
    await expect(page).toHaveURL(/#\/publish$/);
    await capture(page, 'shell-publish-1440x900.png');

    // 返回看板并验证 1440×900 六列完整。
    await page.getByTestId('nav-board').click();
    await expect(page.getByTestId('board')).toBeVisible();
    await expect(page.getByTestId('breadcrumb-current')).toHaveText('数据总览');
    const columns = page.locator('[data-testid^="column-"]');
    await expect(columns).toHaveCount(6);
    const viewportWidth = await page.evaluate(() => window.innerWidth);
    for (let index = 0; index < 6; index += 1) {
      const box = await columns.nth(index).boundingBox();
      expect(box).not.toBeNull();
      if (box !== null) {
        expect(Math.round(box.x + box.width)).toBeLessThanOrEqual(viewportWidth);
      }
    }

    // 折叠/展开侧栏：仍可导航。
    await page.getByTestId('sidebar-toggle').click();
    await expect(page.getByTestId('sidebar-toggle')).toHaveAttribute('aria-expanded', 'false');
    await page.getByTestId('nav-radar').click();
    await expect(page.getByTestId('radar-page')).toBeVisible();
    await page.getByTestId('sidebar-toggle').click();
    await expect(page.getByTestId('sidebar-toggle')).toHaveAttribute('aria-expanded', 'true');

    // 哈希直达（模拟外部深链）。
    await page.evaluate(() => {
      window.location.hash = '#/rewrite';
    });
    await expect(page.getByTestId('rewrite-page')).toBeVisible();
    await expect(page.getByTestId('breadcrumb-current')).toHaveText('短视频文案');
  } finally {
    await app.close();
  }
});
