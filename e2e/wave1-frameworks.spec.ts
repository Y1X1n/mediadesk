import { expect, test } from '@playwright/test';
import { authenticate } from './helpers';

test('文案框架库：8 套内置框架 → 填真实事实 → 带入创作台', async ({ page, context }) => {
  await authenticate(context);
  await page.goto('/', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('page-frameworks')).toBeVisible();
  await expect(page.locator('.framework-card', { hasText: '内置' })).toHaveCount(8);
  await expect(page.getByTestId('framework-builtin-pain-reversal-v1')).toContainText(
    '反差痛点 + 单案例实操法',
  );
  await expect(
    page.getByTestId('framework-builtin-pain-reversal-v1').locator('.framework-structure-seg'),
  ).toHaveCount(5);
  await page.screenshot({
    path: 'docs/evidence/v6.0/01-frameworks-1440x900.png',
    fullPage: false,
  });

  await page.getByTestId('framework-use-builtin-pain-reversal-v1').click();
  await expect(page.getByTestId('framework-composer')).toBeVisible();
  const suffix = Date.now().toString(36);
  await page.getByTestId('framework-project-title').fill(`E2E 框架写稿 ${suffix}`);
  await page.getByTestId('fact-contrast').fill('同样 30 平，隔壁日流水 4000，我家上月亏 6000');
  await page.getByTestId('fact-case').fill('自家门店 7 天改灯箱与价目表，进店询问 11 人');
  await page.getByTestId('fact-numbers').fill('改造花了 380 元，3 天见效，11 个询问');
  await expect(page.getByTestId('framework-generate')).toBeEnabled();
  await page.getByRole('button', { name: '仅带入创作台' }).click();

  await expect(page.getByTestId('page-shortcopy')).toBeVisible();
  await expect(page.locator('.framework-context')).toContainText('框架：反差痛点 + 单案例实操法');
  await expect(page.locator('.framework-context')).toContainText('已填真实事实 3 项');
  await expect(page.getByTestId('shortcopy-framework')).toBeEnabled();
  await page.screenshot({
    path: 'docs/evidence/v6.0/04-shortcopy-framework-1440x900.png',
    fullPage: false,
  });
});
