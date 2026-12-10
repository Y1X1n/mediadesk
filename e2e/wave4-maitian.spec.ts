import { expect, test } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { authenticate } from './helpers';

function seed(): void {
  const suffix = Date.now().toString(36);
  const now = new Date().toISOString();
  const db = new DatabaseSync(join(process.cwd(), 'e2e', '.tmp-workspace', 'mediadesk.db'));
  try {
    db.prepare(
      `INSERT OR IGNORE INTO channel_accounts
        (id, platform, handle_name, followers, auth_mode, created_at, updated_at)
       VALUES (?, 'douyin', 'E2E 抖音账号', 52000, 'portal_manual', ?, ?)`,
    ).run(`ch-e2e-${suffix}`, now, now);
    const channelId = `ch-e2e-${suffix}`;
    for (let index = 6; index >= 0; index -= 1) {
      const date = new Date(Date.now() - index * 86_400_000).toISOString().slice(0, 10);
      db.prepare(
        `INSERT OR REPLACE INTO channel_daily_snapshots
          (id, channel_account_id, stat_date, followers, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(`snap-e2e-${suffix}-${index}`, channelId, date, 48000 + (6 - index) * 700, now);
    }
    const platformNames: Array<[string, string, string]> = [
      ['bilibili', 'logged_in', 'E2E B站账号'],
      ['douyin', 'logged_in', 'E2E 抖音账号'],
      ['xhs', 'logged_out', ''],
      ['channels', 'unknown', ''],
      ['wechat', 'logged_in', 'E2E 公众号'],
      ['youtube', 'logged_out', ''],
      ['x', 'unknown', ''],
    ];
    for (const [platform, status, nickname] of platformNames) {
      db.prepare(
        `UPDATE maitian_platform_states SET login_status = ?, account_nickname = ?,
          last_checked_at = ?, last_error = ?, updated_at = ? WHERE platform = ?`,
      ).run(status, nickname.length > 0 ? nickname : null, now, null, now, platform);
    }
    db.prepare(
      `INSERT INTO maitian_account_works
        (id, platform, platform_item_id, title, url, published_at, views, likes, collects,
         comments, shares, collected_at)
       VALUES (?, 'douyin', ?, ?, NULL, ?, 88000, 12000, 3000, 320, 88, ?)`,
    ).run(
      `work-e2e-${suffix}`,
      `item-e2e-${suffix}`,
      `E2E 门店引流作品 ${suffix}`,
      new Date(Date.now() - 2 * 86_400_000).toISOString(),
      now,
    );
    const summaryBase = {
      generatedAt: now,
      workCount: 2,
      totalViews: 1500,
      previousTotalViews: 1200,
      deltaPct: 25,
      platforms: [
        {
          platform: 'douyin',
          label: '抖音',
          views: 1000,
          sharePct: 66.7,
          engagementRate: 11.5,
          deltaPct: 20,
        },
        {
          platform: 'xhs',
          label: '小红书',
          views: 500,
          sharePct: 33.3,
          engagementRate: 11,
          deltaPct: -10,
        },
      ],
      topWorks: [{ platform: 'douyin', title: '门店引流作品', views: 1000 }],
    };
    const insight = {
      conclusion: '本期抖音作品在第 3 天同龄播放跑赢上一期 20%，但小红书回落 10%。',
      insights: ['抖音开头反差钩子有效', '小红书封面点击率偏低', '评论互动仍有提升空间'],
      actions: ['下一条继续使用反差钩子', '小红书换 3:4 强对比封面'],
    };
    for (const day of [1, 3, 7, 0]) {
      db.prepare(
        `INSERT INTO episode_reviews
          (id, project_id, milestone_day, summary_json, ai_insight_json, notified_feishu, created_at)
         VALUES (?, NULL, ?, ?, ?, 1, ?)`,
      ).run(
        `review-e2e-${suffix}-${day}`,
        day,
        JSON.stringify({ ...summaryBase, milestoneDay: day }),
        JSON.stringify(insight),
        now,
      );
    }
  } finally {
    db.close();
  }
}

test('渠道总览 Bento：全渠道粉丝、7/14/30 趋势、7 平台矩阵与同龄复盘', async ({
  page,
  context,
}) => {
  seed();
  await authenticate(context);
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.getByTestId('nav-channels').click();
  await expect(page.getByTestId('page-channels')).toBeVisible();
  await expect(page.locator('.channel-hero-label')).toContainText('全渠道粉丝');
  await expect(page.locator('.channel-hero-value')).not.toHaveText('—');
  await expect(page.locator('.channel-platform-cell')).toHaveCount(7);
  await expect(page.getByTestId('page-channels')).toContainText('第 3 天同龄复盘');
  await expect(page.getByTestId('page-channels')).toContainText('同龄对比 +25%');
  await expect(page.getByTestId('page-channels')).toContainText('已推送飞书');
  await expect(page.getByTestId('review-generate-1')).toBeEnabled();
  await page.screenshot({
    path: 'docs/evidence/v6.0/08-channels-1440x900.png',
    fullPage: false,
  });
});

test('平台登录与发布：7 平台状态、本人作品表与发布工程区', async ({ page, context }) => {
  await authenticate(context);
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.getByTestId('nav-platforms').click();
  await expect(page.getByTestId('page-platforms')).toBeVisible();
  await expect(page.locator('.maitian-card')).toHaveCount(7);
  await expect(page.getByTestId('maitian-platform-grid')).toContainText('已登录');
  await expect(page.getByTestId('maitian-platform-grid')).toContainText('未登录/掉线');
  await expect(page.getByTestId('maitian-works')).toContainText('E2E 门店引流作品');
  await expect(page.getByTestId('maitian-publish-export')).toContainText('导出 publish.json 工程');
  await expect(page.getByTestId('maitian-doctor')).toBeEnabled();
  await page.screenshot({
    path: 'docs/evidence/v6.0/09-platforms-1440x900.png',
    fullPage: false,
  });
});
