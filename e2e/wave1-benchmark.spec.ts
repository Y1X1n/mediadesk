import { expect, test } from '@playwright/test';
import type { CreatorDto } from '../packages/web/src/shared/types';
import { authenticate, apiPost } from './helpers';

test('多对标号勾选 → 确定性横向对比矩阵与最高值高亮', async ({ page, context, request }) => {
  const suffix = Date.now().toString(36);
  const creatorA = await apiPost<CreatorDto>(request, '/api/creators/addManual', {
    platform: 'douyin',
    name: `E2E 门店老板A ${suffix}`,
    followers: 12000,
  });
  const creatorB = await apiPost<CreatorDto>(request, '/api/creators/addManual', {
    platform: 'xiaohongshu',
    name: `E2E 门店老板B ${suffix}`,
    followers: 32000,
  });
  const now = Date.now();
  const works: Array<{ id: string; likes: number; comments: number; daysAgo: number }> = [
    { id: '1', likes: 100, comments: 8, daysAgo: 1 },
    { id: '2', likes: 200, comments: 16, daysAgo: 4 },
    { id: '3', likes: 1000, comments: 80, daysAgo: 8 },
    { id: '4', likes: 300, comments: 24, daysAgo: 40 },
  ];
  for (const creator of [creatorA, creatorB]) {
    for (const work of works) {
      await apiPost(request, `/api/creators/${creator.id}/works`, {
        platformItemId: `${suffix}-${work.id}`,
        title: `${creator.name} 作品 ${work.id}`,
        publishedAt: new Date(now - work.daysAgo * 86_400_000).toISOString(),
        likes: work.likes,
        comments: work.comments,
      });
    }
  }

  await authenticate(context);
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.getByTestId('nav-benchmark').click();
  await expect(page.getByTestId('page-creators')).toBeVisible();
  await page.getByTestId('benchmark-mode').click();
  await expect(page.getByTestId('benchmark-compare')).toBeVisible();
  await page.getByTestId(`compare-pick-${creatorA.id}`).click();
  await page.getByTestId(`compare-pick-${creatorB.id}`).click();
  await expect(page.getByTestId('benchmark-matrix')).toBeEnabled();
  await page.getByTestId('benchmark-matrix').click();

  await expect(page.getByTestId('compare-matrix')).toBeVisible();
  const rows = page.getByTestId('compare-matrix').locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(page.getByTestId('compare-matrix')).toContainText(creatorA.name);
  await expect(page.getByTestId('compare-matrix')).toContainText(creatorB.name);
  await expect(page.getByTestId('compare-matrix')).toContainText('250');
  await expect(page.locator('.compare-matrix td.is-best').first()).toBeVisible();
  await expect(page.locator('.compare-matrix')).toContainText('32,000');
  await page.screenshot({
    path: 'docs/evidence/v6.0/02-benchmark-1440x900.png',
    fullPage: false,
  });

  await page.getByTestId('benchmark-run').click();
  await expect(page.locator('.compare-error')).toContainText('AI 报告未生成');
});
