import { expect, test } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { deepReportFixture } from '../packages/server/test/fixtures/deep-report.fixture';
import { authenticate, apiPost } from './helpers';

test('SearXNG 真实搜索聚合与结果筛选', async ({ page, context, request }) => {
  await apiPost(request, '/api/settings/saveResearchConfig', {
    searxngBaseUrl: 'http://127.0.0.1:8892',
    order: ['searxng'],
    chromiumEngine: 'bing',
  });
  await authenticate(context);
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.getByTestId('nav-research').click();
  await expect(page.getByTestId('page-research')).toBeVisible();
  await page.getByTestId('research-query').fill('门店引流');
  await page.getByTestId('research-search').click();
  await expect(page.locator('.research-result')).toHaveCount(3);
  await expect(page.locator('.research-results')).toContainText('门店引流成本账本');
  await expect(page.locator('.research-results')).toContainText('后端：searxng');
  await page.locator('.research-result').first().click();
  await expect(page.getByTestId('research-save')).toBeEnabled();
  await page.screenshot({
    path: 'docs/evidence/v6.0/05-research-1440x900.png',
    fullPage: false,
  });
});

test('8 章拆解报告一键沉淀为文案框架', async ({ page, context }) => {
  const suffix = Date.now().toString(36);
  const referenceId = `e2e-breakdown-${suffix}`;
  const db = new DatabaseSync(join(process.cwd(), 'e2e', '.tmp-workspace', 'mediadesk.db'));
  const now = new Date().toISOString();
  try {
    db.prepare(
      `INSERT INTO references_items
        (id, source, title, author, observed_at, content_text, platform, deep_breakdown_json,
         created_at, updated_at)
       VALUES (?, 'manual', ?, 'E2E 测试作者', ?, '冬天门店没客流，问题不在天气。', 'douyin', ?, ?, ?)`,
    ).run(
      referenceId,
      `E2E 拆解沉淀 ${suffix}`,
      now,
      JSON.stringify(deepReportFixture()),
      now,
      now,
    );
  } finally {
    db.close();
  }

  await authenticate(context);
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.getByTestId('nav-breakdown').click();
  await expect(page.getByTestId('page-breakdown')).toBeVisible();
  await page.getByText(`E2E 拆解沉淀 ${suffix}`).click();
  await expect(page.getByTestId('breakdown-stages')).toBeVisible();
  await page.screenshot({
    path: 'docs/evidence/v6.0/06-breakdown-1440x900.png',
    fullPage: false,
  });
  await page.getByTestId('sediment-framework').click();
  await expect(page.getByTestId('page-frameworks')).toBeVisible();
  await expect(page.locator('.framework-grid')).toContainText('门店引流模板（拆解沉淀）');
  await expect(page.locator('.framework-grid')).toContainText('拆解沉淀');
});
