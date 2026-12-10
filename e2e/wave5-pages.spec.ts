import { expect, test } from '@playwright/test';
import { authenticate } from './helpers';

const PAGES: Array<{
  nav: string;
  testId: string;
  label: string;
  screenshot?: string;
}> = [
  { nav: 'nav-frameworks', testId: 'page-frameworks', label: '文案框架库' },
  { nav: 'nav-benchmark', testId: 'page-creators', label: '对标账号分析' },
  { nav: 'nav-breakdown', testId: 'page-breakdown', label: '视频深度拆解' },
  { nav: 'nav-shortcopy', testId: 'page-shortcopy', label: '短视频创作台' },
  { nav: 'nav-hotspots', testId: 'page-hotspots', label: '全网自动热点' },
  { nav: 'nav-research', testId: 'page-research', label: '资料检索与素材' },
  { nav: 'nav-wechat', testId: 'page-wechat-cards', label: '公众号与贴图' },
  {
    nav: 'nav-media',
    testId: 'page-media',
    label: '剪辑与剪映',
    screenshot: '08-media-1440x900.png',
  },
  { nav: 'nav-channels', testId: 'page-channels', label: '渠道总览与复盘' },
  { nav: 'nav-platforms', testId: 'page-platforms', label: '平台登录与发布' },
  {
    nav: 'nav-accounts',
    testId: 'page-accounts',
    label: '账号人设',
    screenshot: '11-accounts-1440x900.png',
  },
  {
    nav: 'nav-settings',
    testId: 'page-settings',
    label: '设置',
    screenshot: '12-settings-1440x900.png',
  },
];

test('12 页全量路由渲染、1440×900 零横向溢出与截图', async ({ page, context }) => {
  await authenticate(context);
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  page.on('pageerror', (error) => {
    errors.push(`pageerror: ${error.message}`);
  });
  await page.goto('/', { waitUntil: 'networkidle' });
  for (const entry of PAGES) {
    await page.getByTestId(entry.nav).click();
    await expect(page.getByTestId(entry.testId), entry.label).toBeVisible();
    await page.waitForTimeout(250);
    const width = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    expect(width.scroll, `${entry.label} 横向溢出`).toBeLessThanOrEqual(width.client + 1);
    if (entry.screenshot !== undefined) {
      await page.screenshot({
        path: `docs/evidence/v6.0/${entry.screenshot}`,
        fullPage: false,
      });
    }
  }
  expect(errors).toEqual([]);
});

test('协作副驾 SSE 入口可打开且发送按钮存在', async ({ page, context }) => {
  await authenticate(context);
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.getByTestId('copilot-toggle').click();
  await expect(page.getByTestId('copilot-drawer')).toBeVisible();
  await expect(page.getByTestId('copilot-input')).toBeVisible();
  await expect(page.getByTestId('copilot-send')).toBeVisible();
});
