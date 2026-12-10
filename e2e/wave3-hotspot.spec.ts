import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { authenticate } from './helpers';

function titleHash(title: string): string {
  return createHash('sha256')
    .update(
      title
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ''),
    )
    .digest('hex');
}

test('12 源热点页：源切换、赛道高匹配筛选、收藏与一键开写', async ({ page, context }) => {
  const suffix = Date.now().toString(36);
  const id = `hot-e2e-${suffix}`;
  const irrelevantId = `hot-e2e-${suffix}-irrelevant`;
  const title = `AI 门店引流真实账本 ${suffix}`;
  const now = new Date().toISOString();
  const db = new DatabaseSync(join(process.cwd(), 'e2e', '.tmp-workspace', 'mediadesk.db'));
  try {
    const insert = db.prepare(
      `INSERT INTO hotspot_items
        (id, source_id, title, title_hash, url, hot_score_text, hot_score_num, rank_now, rank_delta,
         summary, relevance_score, matched_keywords_json, first_seen_at, last_seen_at, is_bookmarked)
       VALUES (?, 'src-douyin', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    );
    insert.run(
      id,
      title,
      titleHash(title),
      'https://example.com/hot',
      '1200 万',
      12000000,
      1,
      2,
      '同城门店真实成本账本与 AI 剪辑流程',
      70,
      JSON.stringify(['AI', '门店']),
      now,
      now,
    );
    insert.run(
      irrelevantId,
      `完全无关的旧闻 ${suffix}`,
      titleHash(`完全无关的旧闻 ${suffix}`),
      'https://example.com/irrelevant',
      '100',
      100,
      5,
      null,
      '与赛道无关',
      0,
      '[]',
      now,
      now,
    );
  } finally {
    db.close();
  }

  await authenticate(context);
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.getByTestId('nav-hotspots').click();
  await expect(page.getByTestId('page-hotspots')).toBeVisible();
  await expect(page.locator('.hotspot-source-bar')).toContainText('抖音热榜');
  await expect(page.locator('.hotspot-source-bar')).toContainText('B站热门');
  await expect(page.locator('.hotspot-source-bar')).toContainText('Hacker News');
  await expect(page.getByTestId('hotspot-list')).toContainText(title);
  await expect(page.getByTestId('hotspot-list')).toContainText('高匹配 70');

  await page.getByTestId('hotspot-keywords').fill('AI, 门店');
  await page.getByTestId('hotspot-save-config').click();
  await expect(page.locator('.hotspot-config-card')).toContainText('关键词 2 个');

  await page.locator('.hotspot-filterbar .checkbox-row').first().click();
  await expect(page.getByTestId('hotspot-list')).toContainText(title);
  await expect(page.getByTestId('hotspot-list')).not.toContainText('完全无关的旧闻');
  await page.locator('.hotspot-filterbar .checkbox-row').first().click();

  await page.getByTestId(`hotspot-bookmark-${id}`).click();
  await expect(page.getByTestId(`hotspot-bookmark-${id}`)).toContainText('取消收藏');

  await page.screenshot({
    path: 'docs/evidence/v6.0/06-hotspots-1440x900.png',
    fullPage: false,
  });

  await page.getByTestId(`hotspot-project-${id}`).click();
  await expect(page.getByTestId('page-shortcopy')).toBeVisible();
});
