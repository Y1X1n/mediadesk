import { mkdir, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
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
const EVIDENCE = fileURLToPath(new URL('../../../docs/evidence/sprint1', import.meta.url));
const WORKFLOW_EVIDENCE = fileURLToPath(
  new URL('../../../docs/evidence/v2.1/desktop-step1-3', import.meta.url),
);
const RADAR_EVIDENCE = fileURLToPath(
  new URL('../../../docs/evidence/v2.2/radar-ui', import.meta.url),
);
const REWRITE_EVIDENCE = fileURLToPath(
  new URL('../../../docs/evidence/v2.2/rewrite-ui', import.meta.url),
);
const DECONSTRUCT_EVIDENCE = fileURLToPath(
  new URL('../../../docs/evidence/v2.2/deconstruct-ui', import.meta.url),
);
const VIDEO_DISABLED_EVIDENCE = fileURLToPath(
  new URL('../../../docs/evidence/v3.0/disable-video', import.meta.url),
);
const FIXTURE_ENV = {
  MEDESK_E2E_FIXTURE: '1',
  MEDIADESK_OFFLINE: '1',
  ANTHROPIC_API_KEY: 'test-value-not-secret-123',
};

let fixtures: DesktopFixtures;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  fixtures = await createDesktopFixtures();
  await mkdir(EVIDENCE, { recursive: true });
  await mkdir(WORKFLOW_EVIDENCE, { recursive: true });
  await mkdir(RADAR_EVIDENCE, { recursive: true });
  await mkdir(REWRITE_EVIDENCE, { recursive: true });
  await mkdir(DECONSTRUCT_EVIDENCE, { recursive: true });
  await mkdir(VIDEO_DISABLED_EVIDENCE, { recursive: true });
});

test.afterAll(async () => {
  await rm(join(fileURLToPath(new URL('../../../', import.meta.url)), 'sandbox', 'e2e-desktop'), {
    recursive: true,
    force: true,
  });
});

interface Launched {
  app: ElectronApplication;
  page: Page;
}

async function launch(root: string, env: NodeJS.ProcessEnv = {}): Promise<Launched> {
  const app = await electron.launch({
    args: [MAIN, `--root=${root}`],
    env: {
      ...process.env,
      ...FIXTURE_ENV,
      MEDESK_E2E: '1',
      MEDESK_E2E_APP_DIR: join(root, '.task-state'),
      ...env,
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

async function assertWorkflowViewport(app: ElectronApplication, page: Page): Promise<number> {
  await resize(app, 1440, 900);
  await page.waitForFunction(
    () => window.innerWidth === 1440 && window.innerHeight === 900,
    undefined,
    { timeout: 10_000 },
  );
  const viewport = await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
    dpr: window.devicePixelRatio,
  }));
  expect(viewport.width).toBe(1440);
  expect(viewport.height).toBe(900);
  expect(viewport.dpr).toBeGreaterThanOrEqual(1);
  return viewport.dpr;
}

async function captureCssScreenshot(page: Page, path: string): Promise<void> {
  const buffer = await page.screenshot({ fullPage: false, scale: 'css' });
  expect(buffer.readUInt32BE(16)).toBe(1440);
  expect(buffer.readUInt32BE(20)).toBe(900);
  await writeFile(path, buffer);
}

async function expectSixColumnsFullyVisible(page: Page): Promise<void> {
  const viewportWidth = await page.evaluate(() => window.innerWidth);
  const headers = page.locator('[data-testid^="column-"] .column-header');
  await expect(headers).toHaveCount(6);
  for (let index = 0; index < 6; index += 1) {
    const box = await headers.nth(index).boundingBox();
    expect(box).not.toBeNull();
    if (box === null) {
      throw new Error(`第 ${index + 1} 列列头不可见`);
    }
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(Math.round(box.x + box.width)).toBeLessThanOrEqual(viewportWidth);
  }
  const widths = await page.locator('[data-testid^="column-"]').evaluateAll((elements) =>
    elements.map((element) => Number.parseFloat(getComputedStyle(element).width)),
  );
  expect(widths).toHaveLength(6);
  for (const width of widths) {
    expect(width).toBeGreaterThanOrEqual(130);
  }
  const board = await page.getByTestId('board').evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
  }));
  expect(board.scrollWidth).toBeLessThanOrEqual(board.clientWidth);
}

test('空账号与加载骨架可用，离线徽标与夹具标识可见', async () => {
  const { app, page } = await launch(fixtures.empty, { MEDESK_E2E_DELAY_MS: '2500' });
  try {
    await expect(page.getByTestId('loading-skeleton')).toBeVisible();
    await expect(page.getByTestId('empty-accounts')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('empty-accounts')).toContainText('尚未初始化账号');
    await expect(page.getByTestId('empty-accounts')).toContainText('mdesk account init');
    await expect(page.locator('.version')).toHaveText('v0.1.0');
    await expect(page.getByTestId('offline-badge')).toHaveText('离线');
    await expect(page.getByTestId('fixture-badge')).toHaveText('验收夹具，非真实业务数据');
    await expect(page.getByTestId('new-sheet-button')).toBeDisabled();
    await resize(app, 1280, 800);
    await page.screenshot({
      path: join(EVIDENCE, 'desktop-empty-1280x800.png'),
      fullPage: false,
    });
  } finally {
    await app.close();
  }
});

test('两个账号切换、6 列看板、详情、非法卡与截图', async () => {
  const { app, page } = await launch(fixtures.populated);
  try {
    await expect(page.getByTestId('account-item')).toHaveCount(2);
    await expect(
      page.locator('[data-testid="account-item"][data-account-id="acc_alpha"]'),
    ).toHaveAttribute('aria-pressed', 'true');

    const columns = page.locator('[data-testid^="column-"]');
    await expect(columns).toHaveCount(6);
    for (const [index, label] of ['立项', '写稿', '筹备', '实拍', '剪辑', '复盘'].entries()) {
      await expect(columns.nth(index)).toContainText(`${index + 1} ${label}`);
    }

    await expect(page.getByTestId('sheet-card')).toHaveCount(3);
    await expect(page.getByTestId('waiting-badge').first()).toBeVisible();
    await expect(page.getByTestId('stepper')).toBeVisible();
    await expect(page.getByTestId('step-item')).toHaveCount(6);
    // v3.0：视频能力默认禁用，入口不可见、仅显示禁用说明。
    await expect(page.getByTestId('video-capability-disabled')).toBeVisible();
    await expect(page.getByTestId('video-capability-disabled')).toContainText('不生成视频');
    await expect(page.getByTestId('video-disabled-step4-5')).toBeVisible();
    await expect(page.getByRole('button', { name: /渲染|剪映|成片/ })).toHaveCount(0);
    await expect(page.getByTestId('agent-placeholder')).toContainText('Agent 未接入（Sprint 2）');
    await expect(page.getByTestId('agent-placeholder').locator('textarea')).toBeDisabled();

    await resize(app, 1440, 900);
    await expectSixColumnsFullyVisible(page);
    await page.screenshot({
      path: join(EVIDENCE, 'desktop-populated-1440x900.png'),
      fullPage: false,
    });
    // 视频禁用说明可见即证据（入口不存在已在上面断言）。
    await page.getByTestId('video-capability-disabled').scrollIntoViewIfNeeded();
    await page.screenshot({
      path: join(VIDEO_DISABLED_EVIDENCE, 'desktop-video-disabled-1440x900.png'),
      fullPage: false,
    });

    await page.locator('[data-testid="account-item"][data-account-id="acc_beta"]').click();
    await expect(
      page.locator('[data-testid="account-item"][data-account-id="acc_beta"]'),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('sheet-card')).toHaveCount(3);
    await expect(page.getByTestId('invalid-card')).toHaveCount(1);
    await expect(page.getByTestId('invalid-section')).toContainText('非法 sheet.json');

    await page.locator('[data-testid="sheet-card"][data-status="5_edited"]').click();
    await expect(page.getByTestId('stepper')).toBeVisible();
    await expect(page.getByTestId('step-item')).toHaveCount(6);
    await expect(page.getByTestId('step-item').last()).toContainText('复盘');
    await expect(page.getByTestId('issue-list')).toContainText('SUBTITLE_TOO_LONG');

    await page.getByTestId('invalid-card').click();
    await expect(page.getByTestId('detail-error-panel')).toBeVisible();
    await expect(page.getByTestId('detail-error-panel')).toContainText('MD_SCHEMA_INVALID');
    await expectSixColumnsFullyVisible(page);
    await page.screenshot({
      path: join(EVIDENCE, 'desktop-error-1440x900.png'),
      fullPage: false,
    });
  } finally {
    await app.close();
  }
});

test('空制片单状态与六列骨架', async () => {
  const { app, page } = await launch(fixtures.emptySheets);
  try {
    await expect(page.getByTestId('empty-sheets')).toBeVisible();
    await expect(page.getByTestId('empty-sheets')).toContainText('mdesk sheet new');
    await expect(page.locator('[data-testid^="column-"]')).toHaveCount(6);
    await expect(page.getByTestId('new-sheet-button')).toBeEnabled();
  } finally {
    await app.close();
  }
});

test('非 fixture 模式不向渲染泄漏绝对 root 与账号错误路径', async () => {
  const securityRoot = join(
    fileURLToPath(new URL('../../../', import.meta.url)),
    'sandbox',
    'e2e-desktop',
    'security-root',
  );
  await rm(securityRoot, { recursive: true, force: true });
  await mkdir(join(securityRoot, 'workspaces', 'acc_broken'), { recursive: true });
  const { app, page } = await launch(securityRoot, { MEDESK_E2E_FIXTURE: '0' });
  try {
    await expect(page.getByTestId('account-item')).toHaveCount(1);
    await expect(page.getByTestId('sheets-error-panel')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('fixture-badge')).toHaveCount(0);

    const info = await page.evaluate(() => window.mdesk.app.info());
    expect(info.ok).toBe(true);
    if (!info.ok) {
      throw new Error(`app.info 失败：${info.error.code}`);
    }
    expect(info.data.root).toBe('security-root');
    expect(info.data.root).not.toContain(securityRoot);
    expect(info.data.root).not.toContain(homedir());
    expect(info.data.root).not.toMatch(/^[A-Za-z]:[\\/]/);

    const accounts = await page.evaluate(() => window.mdesk.accounts.list());
    expect(accounts.ok).toBe(true);
    if (!accounts.ok) {
      throw new Error(`accounts.list 失败：${accounts.error.code}`);
    }
    expect(accounts.data.accounts).toHaveLength(1);
    const errors = accounts.data.accounts[0]?.errors ?? [];
    expect(errors).toEqual(['MD_ACC_HANDBOOK_INVALID']);
    expect(errors.join(' ')).not.toContain(securityRoot);
    expect(errors.join(' ')).not.toContain(homedir());
    expect(errors.join(' ')).not.toMatch(/[A-Za-z]:[\\/]/);

    const bodyText = await page.evaluate(() => document.body.innerText);
    expect(bodyText).not.toContain(securityRoot);
    expect(bodyText).not.toContain(homedir());
    expect(bodyText).not.toMatch(/[A-Za-z]:[\\/]/);
  } finally {
    await app.close();
    await rm(securityRoot, { recursive: true, force: true });
  }
});

test('安全边界、非法 IPC 入参与键盘可达', async () => {
  const { app, page } = await launch(fixtures.populated);
  try {
    await expect(page.getByTestId('account-item')).toHaveCount(2);

    const security = await page.evaluate(() => {
      const globalWindow = window as unknown as Record<string, unknown>;
      const api = globalWindow['mdesk'] as Record<string, unknown>;
      const csp =
        document
          .querySelector('meta[http-equiv="Content-Security-Policy"]')
          ?.getAttribute('content') ?? '';
      return {
        requireType: typeof globalWindow['require'],
        processType: typeof globalWindow['process'],
        moduleType: typeof globalWindow['module'],
        fsType: typeof globalWindow['fs'],
        apiKeys: Object.keys(api).sort(),
        appKeys: Object.keys(api['app'] as Record<string, unknown>).sort(),
        hasRawInvoke: Object.values(api).some(
          (value) =>
            typeof value === 'object' &&
            value !== null &&
            Object.keys(value as Record<string, unknown>).includes('invoke'),
        ),
        csp,
        html: document.documentElement.outerHTML,
        bodyText: document.body.innerText,
      };
    });
    expect(security.requireType).toBe('undefined');
    expect(security.processType).toBe('undefined');
    expect(security.moduleType).toBe('undefined');
    expect(security.fsType).toBe('undefined');
    expect(security.apiKeys).toEqual([
      'about',
      'accounts',
      'agent',
      'app',
      'clipboard',
      'connectors',
      'deconstruct',
      'radar',
      'rewrite',
      'diagnostics',
      'director',
      'files',
      'onboarding',
      'radar',
      'rewrite',
      'secure',
      'sheet',
      'sheets',
      'tasks',
    ]);
    expect(security.appKeys).toEqual(['info']);
    expect(security.hasRawInvoke).toBe(false);
    expect(security.csp).toContain("default-src 'self'");
    expect(security.csp).toContain("script-src 'self'");
    expect(security.csp).not.toContain('unsafe-inline');
    expect(security.html).not.toContain('test-value-not-secret');
    expect(security.bodyText).not.toContain('test-value-not-secret');

    const invalidAccount = await page.evaluate(() =>
      window.mdesk.sheets.list({ accountId: '../acc_beta' }),
    );
    expect(invalidAccount.ok).toBe(false);
    if (!invalidAccount.ok) {
      expect(invalidAccount.error.code).toBe('MD_SCHEMA_INVALID');
    }
    const invalidSheet = await page.evaluate(() =>
      window.mdesk.sheet.read({ accountId: 'acc_alpha', sheetId: '../bad' }),
    );
    expect(invalidSheet.ok).toBe(false);
    const extraField = await page.evaluate(() =>
      (window.mdesk.sheets.list as unknown as (input: unknown) => Promise<unknown>)({
        accountId: 'acc_alpha',
        admin: true,
      }),
    );
    expect(extraField).toMatchObject({ ok: false });

    const ipcState = await app.evaluate(({ ipcMain }) => ({
      evil: ipcMain.listenerCount('mdesk:evil'),
    }));
    expect(ipcState.evil).toBe(0);

    const webPreferences = await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      if (window === undefined) {
        throw new Error('没有窗口');
      }
      return (
        window.webContents as unknown as {
          getLastWebPreferences(): {
            contextIsolation?: boolean;
            nodeIntegration?: boolean;
            sandbox?: boolean;
            webSecurity?: boolean;
          };
        }
      ).getLastWebPreferences();
    });
    expect(webPreferences.contextIsolation).toBe(true);
    expect(webPreferences.nodeIntegration).toBe(false);
    expect(webPreferences.sandbox).toBe(true);
    expect(webPreferences.webSecurity).not.toBe(false);

    const firstCard = page.getByTestId('sheet-card').first();
    await firstCard.focus();
    const before = await page.evaluate(() =>
      document.activeElement?.getAttribute('data-sheet-id'),
    );
    await page.keyboard.press('ArrowRight');
    const after = await page.evaluate(() =>
      document.activeElement?.getAttribute('data-sheet-id'),
    );
    expect(after).not.toBe(before);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('stepper')).toBeVisible();
    await page.keyboard.press('3');
    await expect(page.getByTestId('step-item').nth(2)).toBeFocused();
    await page.keyboard.press('Control+r');
    await expect(page.getByTestId('account-item')).toHaveCount(2);
    await expect(page.getByTestId('sheet-card').first()).toBeVisible();
  } finally {
    await app.close();
  }
});

test('Step 1–3 可执行：新建确认、3 版脚本、人工选择、筹备产物预览', async () => {
  const { app, page } = await launch(fixtures.emptySheets);
  try {
    await expect(page.getByTestId('account-item')).toHaveCount(1);
    const dpr = await assertWorkflowViewport(app, page);
    expect(dpr).toBe(await page.evaluate(() => window.devicePixelRatio));
    console.log(`[e2e] workflow viewport 1440x900 CSS, DPR=${dpr}`);
    await expect(page.getByTestId('new-sheet-button')).toBeEnabled();
    await page.getByTestId('new-sheet-button').click();
    await expect(page.getByTestId('new-sheet-modal')).toBeVisible();
    await expect(page.getByTestId('step1-goal')).toHaveJSProperty('required', true);
    await page.getByTestId('step1-idea').fill('早上七点开门备料，老客带新客的真实一天。');
    // 受控 checkbox：click + 断言 checked，避免 .check() 在重渲染竞争下误判。
    await page.getByTestId('step1-confirm').click();
    await expect(page.getByTestId('step1-confirm')).toBeChecked();
    await page.getByTestId('step1-submit').click();
    await expect(page.getByTestId('new-sheet-modal')).toBeVisible();
    await expect(page.getByTestId('sheet-card')).toHaveCount(0);
    await page.getByTestId('step1-goal').selectOption('traffic');
    await captureCssScreenshot(page, join(WORKFLOW_EVIDENCE, 'step1-form-1440x900.png'));
    await page.getByTestId('step1-submit').click();
    await expect(page.getByTestId('sheet-card')).toHaveCount(1, { timeout: 20_000 });
    await expect(page.getByTestId('new-sheet-modal')).toHaveCount(0, { timeout: 20_000 });

    await page.getByTestId('sheet-card').click();
    await expect(page.getByTestId('workflow-panel')).toBeVisible();
    await expect(page.getByTestId('agent-panel')).toContainText('gpt-4.1');
    await expect(page.getByTestId('agent-panel')).toContainText('compat_api');
    await page.getByTestId('script-generate-button').click();
    await expect(page.getByTestId('variants-list')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('variant-card')).toHaveCount(3);
    await expect(page.getByTestId('variant-card').first()).toContainText('去 AI 味通过');
    await page.getByTestId('variants-list').scrollIntoViewIfNeeded();
    await captureCssScreenshot(page, join(WORKFLOW_EVIDENCE, 'step2-variants-1440x900.png'));
    await page.getByTestId('variant-select').first().click();
    await expect(page.getByTestId('prep-generate-button')).toBeEnabled({ timeout: 20_000 });
    await page.getByTestId('prep-generate-button').click();
    await expect(page.getByTestId('artifact-item').filter({ hasText: '提词器' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('generated-images')).toBeVisible();
    const generatedImage = page.getByTestId('generated-image-preview-img_cover');
    await expect(generatedImage).toBeVisible({ timeout: 20_000 });
    expect(await generatedImage.getAttribute('src')).toContain('data:image/svg+xml;base64,');
    await page.getByTestId('artifact-item').filter({ hasText: '配图 img_cover' }).getByRole('button').click();
    await expect(page.getByTestId('artifact-preview').locator('img')).toBeVisible();
    await page.getByTestId('artifact-preview').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('task-item')).not.toHaveCount(0);
    await expect(page.getByTestId('task-panel')).toContainText('任务与日志');
    await captureCssScreenshot(page, join(WORKFLOW_EVIDENCE, 'step3-preview-1440x900.png'));
  } finally {
    await app.close();
  }
});


test('雷达工作台：筛选/排序/分页/今日新增/选题/CSV/空态', async () => {
  const { app, page } = await launch(fixtures.radar);
  try {
    await expect(page.getByTestId('account-item')).toHaveCount(1);
    await resize(app, 1440, 900);
    await page.getByTestId('nav-radar').click();
    await expect(page.getByTestId('radar-page')).toBeVisible();
    await expect(page.getByTestId('radar-today-count')).toHaveText('4');
    await expect(page.getByTestId('radar-lowfan-threshold')).toHaveText('5000');
    await expect(page.getByTestId('radar-source')).toHaveCount(3);
    await expect(page.getByTestId('radar-source').filter({ hasText: 'commercial_api_example' })).toContainText('商业 API');
    await expect(page.getByTestId('radar-row')).toHaveCount(4);
    await expect(page.getByTestId('radar-table')).toContainText('无粉丝案例');
    await expect(
      page.locator('[data-testid="radar-row"][data-radar-id="r_dddddddd"] [data-testid="radar-ratio"]'),
    ).toHaveText('N/A');
    await expect(
      page.locator('[data-testid="radar-row"][data-radar-id="r_aaaaaaaa"] [data-testid="radar-ratio"]'),
    ).toHaveText('10.0%');

    await page.getByTestId('radar-lowfan').check();
    await page.getByTestId('radar-search').click();
    await expect(page.getByTestId('radar-row')).toHaveCount(2);
    await expect(page.getByTestId('radar-table')).not.toContainText('高粉案例');
    await page.getByTestId('radar-lowfan').uncheck();
    await page.getByTestId('radar-search').click();

    await page.getByTestId('radar-sort').selectOption('likes_desc');
    await expect(page.getByTestId('radar-row').first()).toContainText('高粉案例');

    await page.getByTestId('radar-keyword').fill('无粉丝');
    await page.getByTestId('radar-search').click();
    await expect(page.getByTestId('radar-row')).toHaveCount(1);
    await page.getByTestId('radar-keyword').fill('');
    await page.getByTestId('radar-search').click();

    await page.getByTestId('radar-keyword').fill('不存在的条目');
    await page.getByTestId('radar-search').click();
    await expect(page.getByTestId('radar-empty')).toContainText('没有符合筛选');
    await page.getByTestId('radar-keyword').fill('');
    await page.getByTestId('radar-search').click();
    await expect(page.getByTestId('radar-row')).toHaveCount(4);

    await page.getByTestId('radar-add-topic').first().click();
    await page.getByTestId('radar-note-input').fill('选题备注 A');
    await page.getByTestId('radar-note-save').click();
    await expect(page.getByTestId('radar-topic')).toHaveCount(1);
    await expect(page.getByTestId('radar-topic')).toContainText('选题备注 A');
    await expect(page.getByTestId('radar-message')).toContainText('已加入选题');

    await expect(page.getByTestId('radar-prev')).toBeDisabled();
    await expect(page.getByTestId('radar-page-label')).toContainText('共 4 条');

    await page.getByTestId('radar-topic-remove').click();
    await expect(page.getByTestId('radar-topic')).toHaveCount(0);
    await expect(page.getByTestId('radar-topics-empty')).toBeVisible();

    const csv = await page.evaluate(() =>
      window.mdesk.radar.exportCsv({ page: 1, pageSize: 100 }),
    );
    expect(csv.ok).toBe(true);
    if (!csv.ok) {
      throw new Error(`CSV 导出失败：${csv.error.code}`);
    }
    expect(csv.data.content.charCodeAt(0)).toBe(0xfeff);
    const header = csv.data.content.replace(String.fromCharCode(0xfeff), '').split(String.fromCharCode(10))[0];
    expect(header).toBe(
      'radar_item_id,source,source_kind,form,url,author,title,followers,likes,saves,plays,like_fan_ratio,published_at,imported_at,license',
    );
    expect(csv.data.content).toContain('"N/A"');
    expect(csv.data.content).not.toContain('正文');
    expect(csv.data.truncated).toBe(false);
    expect(csv.data.rows).toBe(csv.data.total);

    const board = await page.evaluate(() => {
      const element = document.querySelector('[data-testid="radar-page"]');
      return element === null
        ? null
        : { scrollWidth: element.scrollWidth, clientWidth: element.clientWidth };
    });
    expect(board).not.toBeNull();
    expect((board?.scrollWidth ?? 0)).toBeLessThanOrEqual(1440);
    await captureCssScreenshot(page, join(RADAR_EVIDENCE, 'radar-workspace-1440x900.png'));

    await page.getByTestId('nav-board').click();
    await expect(page.getByTestId('board')).toBeVisible();
  } finally {
    await app.close();
  }
});

test('雷达空库与关闭提示', async () => {
  const { app, page } = await launch(fixtures.radarEmpty);
  try {
    await resize(app, 1440, 900);
    await page.getByTestId('nav-radar').click();
    await expect(page.getByTestId('radar-config-error')).toContainText('MD_RADAR_CONFIG');
    await expect(page.getByTestId('radar-empty')).toContainText('尚未导入');
    await captureCssScreenshot(page, join(RADAR_EVIDENCE, 'radar-empty-1440x900.png'));
  } finally {
    await app.close();
  }
});

test('文案改写：六点/3 版/过检/评分/标题 → 定稿写入 script_final 并推进；1440×900 不回退', async () => {
  const { app, page } = await launch(fixtures.rewrite);
  try {
    const dpr = await assertWorkflowViewport(app, page);
    await page.getByTestId('nav-rewrite').click();
    await expect(page.getByTestId('rewrite-page')).toBeVisible();
    await expect(page.getByTestId('rewrite-sheet')).toHaveValue('20260104_090000_ab12');

    await page.getByTestId('rewrite-run').click();
    await expect(page.getByTestId('rewrite-report')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('rewrite-point')).toHaveCount(6);
    await expect(page.getByTestId('rewrite-variant')).toHaveCount(3);
    await expect(page.getByTestId('rewrite-score-item')).toHaveCount(4);
    await expect(page.getByTestId('rewrite-score-total')).toContainText('/100');
    await expect(page.getByTestId('rewrite-review-disclaimer')).toContainText('不替代平台审核');
    await expect(page.getByTestId('rewrite-score-disclaimer')).toContainText('不代表平台流量');
    await expect(page.getByTestId('rewrite-title-option')).toHaveCount(3);
    await expect(page.getByTestId('rewrite-topic').first()).toBeVisible();
    await expect(page.getByTestId('rewrite-credit-entry').first()).toBeVisible();

    // 二次运行命中缓存免扣
    await page.getByTestId('rewrite-run').click();
    await expect(page.getByTestId('rewrite-message')).toContainText('缓存命中');
    await expect(page.getByTestId('rewrite-credits-balance')).toContainText('缓存命中免扣');

    // 选择干货版 + 第 2 个标题后定稿
    await page.getByTestId('rewrite-variant').filter({ hasText: '干货' }).click();
    await page.getByTestId('rewrite-title-option').nth(1).check();
    await page.getByTestId('rewrite-finalize').click();
    await expect(page.getByTestId('rewrite-message')).toContainText('已定稿');

    const sheet = await page.evaluate(() =>
      window.mdesk.sheet.read({ accountId: 'acc_rw', sheetId: '20260104_090000_ab12' }),
    );
    expect(sheet.ok).toBe(true);
    if (!sheet.ok) {
      throw new Error(`读取 sheet 失败：${sheet.error.code}`);
    }
    expect(sheet.data.sheet.status).toBe('2_scripted');

    const layout = await page.evaluate(() => {
      const element = document.querySelector('[data-testid="rewrite-page"]');
      return element === null
        ? null
        : { scrollWidth: element.scrollWidth, clientWidth: element.clientWidth };
    });
    expect(layout).not.toBeNull();
    expect(layout?.scrollWidth ?? 0).toBeLessThanOrEqual(1440);
    expect(dpr).toBeGreaterThanOrEqual(1);
    await page.evaluate(() => {
      const target = document.querySelector('[data-testid="rewrite-page"]');
      let node: HTMLElement | null = target as HTMLElement | null;
      while (node !== null) {
        node.scrollTop = 0;
        node = node.parentElement;
      }
      window.scrollTo(0, 0);
    });
    await captureCssScreenshot(page, join(REWRITE_EVIDENCE, 'rewrite-workspace-1440x900.png'));

    await page.getByTestId('nav-board').click();
    await expect(page.getByTestId('board')).toBeVisible();
  } finally {
    await app.close();
  }
});

test('视频拆解：报告 → 3 版 → 评分 → 复制 → 加入选题；1440×900 不回退', async () => {
  const { app, page } = await launch(fixtures.deconstruct);
  try {
    const dpr = await assertWorkflowViewport(app, page);
    await page.getByTestId('nav-deconstruct').click();
    await expect(page.getByTestId('deconstruct-page')).toBeVisible();
    await expect(page.getByTestId('deconstruct-sheet')).toHaveValue('20260103_090000_dddd');

    await page.getByTestId('deconstruct-run').click();
    await expect(page.getByTestId('deconstruct-report')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('deconstruct-hook')).toContainText('三小时卖出三十份');
    await expect(page.getByTestId('deconstruct-structure-node')).toHaveCount(3);
    await expect(page.getByTestId('deconstruct-variant')).toHaveCount(3);
    await expect(page.getByTestId('deconstruct-variant').filter({ hasText: '口语' })).toContainText(
      '三小时卖出三十份',
    );
    await expect(page.getByTestId('deconstruct-score-total')).toContainText('/100');
    await expect(page.getByTestId('deconstruct-score-item')).toHaveCount(4);
    await expect(page.getByTestId('deconstruct-score-disclaimer')).toContainText('不代表平台官方');
    await expect(page.getByTestId('deconstruct-no-pain-points')).toContainText('不编造');

    // 二次运行命中缓存免扣
    await page.getByTestId('deconstruct-run').click();
    await expect(page.getByTestId('deconstruct-message')).toContainText('缓存命中');

    // 复制（Electron 下剪贴板可用）
    await page.getByTestId('deconstruct-copy').first().click();
    await expect(page.getByTestId('deconstruct-copy').first()).toContainText('已复制');

    // 加入选题：新建 1_brief 制片单
    await page.getByTestId('deconstruct-add-to-sheet').click();
    await expect(page.getByTestId('deconstruct-message')).toContainText('已加入选题');

    const layout = await page.evaluate(() => {
      const element = document.querySelector('[data-testid="deconstruct-page"]');
      return element === null
        ? null
        : { scrollWidth: element.scrollWidth, clientWidth: element.clientWidth };
    });
    expect(layout).not.toBeNull();
    expect(layout?.scrollWidth ?? 0).toBeLessThanOrEqual(1440);
    expect(dpr).toBeGreaterThanOrEqual(1);
    // 截图前回到顶部（滚动容器可能是 main），证据展示完整页头与报告。
    await page.evaluate(() => {
      const target = document.querySelector('[data-testid="deconstruct-page"]');
      let node: HTMLElement | null = target as HTMLElement | null;
      while (node !== null) {
        node.scrollTop = 0;
        node = node.parentElement;
      }
      window.scrollTo(0, 0);
    });
    await captureCssScreenshot(page, join(DECONSTRUCT_EVIDENCE, 'deconstruct-workspace-1440x900.png'));

    await page.getByTestId('nav-board').click();
    await expect(page.getByTestId('board')).toBeVisible();
  } finally {
    await app.close();
  }
});

test('首启向导：根目录/账号/ASR/同意/合规；未勾选合规不可完成；可跳过；诊断导出', async () => {
  const root = join(fileURLToPath(new URL('../../../', import.meta.url)), 'sandbox', 'e2e-onboarding');
  await rm(root, { recursive: true, force: true });
  const { app, page } = await launch(root, { MEDESK_E2E_ONBOARDING: '1' });
  try {
    await expect(page.getByTestId('onboarding-modal')).toBeVisible();
    await expect(page.getByTestId('onboarding-step')).toHaveCount(6);
    await expect(page.getByTestId('onboarding-finish')).toBeDisabled();

    await page.getByTestId('onboarding-root').fill(root);
    await page.getByTestId('onboarding-save-root').click();
    await expect(page.getByTestId('onboarding-step').filter({ hasText: '工作区根目录' })).toContainText('');

    await page.getByTestId('onboarding-account').fill('acc_onboard');
    await page.getByTestId('onboarding-save-account').click();
    await page.getByTestId('onboarding-asr').selectOption('local');

    // 受控 checkbox 异步回写：用 click + 等待 checked，避免 check() 的即时状态断言。
    await page.getByTestId('onboarding-compliance').click();
    await expect(page.getByTestId('onboarding-compliance')).toBeChecked();
    await expect(page.getByTestId('onboarding-finish')).toBeEnabled();
    await page.getByTestId('onboarding-finish').click();
    await expect(page.getByTestId('onboarding-modal')).toHaveCount(0);

    const view = await page.evaluate(() => window.mdesk.onboarding.get());
    expect(view.ok).toBe(true);
    if (!view.ok) {
      throw new Error(`onboarding 读取失败：${view.error.code}`);
    }
    expect(view.data.complete).toBe(true);
    expect(view.data.state.complianceAccepted).toBe(true);
    expect(view.data.state.root).toBe(root);

    const secure = await page.evaluate(() => window.mdesk.secure.status());
    expect(secure.ok).toBe(true);
    if (secure.ok) {
      expect(typeof secure.data.available).toBe('boolean');
    }

    const diagnostics = await page.evaluate(() => window.mdesk.diagnostics.export());
    expect(diagnostics.ok).toBe(true);

    // 可重入：从顶栏再次打开，不自动关闭
    await page.getByTestId('onboarding-button').click();
    await expect(page.getByTestId('onboarding-modal')).toBeVisible();
    await page.getByTestId('onboarding-skip').click();
    await expect(page.getByTestId('onboarding-modal')).toHaveCount(0);
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
