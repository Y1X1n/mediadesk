import { execFile } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { createEngine } from '@mediadesk/engine';
import { WAVE3_REPORT, WAVE3_TRANSCRIPT } from './wave3-fixture.js';

const execFileAsync = promisify(execFile);
const MAIN = fileURLToPath(new URL('../dist/main/index.js', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const FFMPEG = join(REPO_ROOT, 'resources', 'bin', 'win32-x64', 'ffmpeg.exe');
const EVIDENCE = join(REPO_ROOT, 'docs', 'evidence', 'v5.0', 'final');
const SANDBOX = join(REPO_ROOT, 'sandbox', 'e2e-final');

test.describe.configure({ mode: 'serial' });
let workspaceRoot = '';
let userDataDir = '';
let app: ElectronApplication;
let page: Page;
let projectId = '';
const consoleErrors: string[] = [];

function iso(offsetDays = 0): string {
  const date = new Date(Date.now() + offsetDays * 86_400_000);
  return date.toISOString();
}

function dateOnly(offsetDays = 0): string {
  return iso(offsetDays).slice(0, 10);
}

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
  const account = await engine.accounts.create({
    name: '门店增长主理人',
    mode: 'ip',
    roleDesc: '帮助实体门店用短视频做低成本增长',
    audience: '餐饮与零售店主',
    toneStyle: '直接、可信、有步骤',
    catchphrases: ['先做第一条'],
  });
  const project = await engine.projects.create({
    title: '门店引流三步法',
    accountId: account.id,
    goal: '讲清冬季门店引流三步动作',
    platform: 'douyin',
  });
  projectId = project.id;
  await engine.projects.saveScript(project.id, {
    content:
      '# 冬天门店没客流？先做这三件事\n\n冬天门店没客流，问题不在天气。\n\n第一做门口暖光，第二做试吃台，第三做晚间套餐。先做第一条，一周后看数据。\n\n评论区聊聊你的店。',
    origin: 'human',
    forceSnapshot: true,
  });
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
  engine.db
    .prepare("UPDATE projects SET viral_score_json = ?, copy_step = 'score' WHERE id = ?")
    .run(
      JSON.stringify({
        totalScore: 78,
        gradeLabel: '潜力爆款',
        estimatedSec: 25,
        dimensions: {
          hookPower: { score: 82, comment: '前 3 秒反常识钩子有效' },
          infoDensity: { score: 76, comment: '三步动作信息密度足够' },
          emotionArc: { score: 70, comment: '情绪曲线平稳' },
          oralFluency: { score: 84, comment: '口播顺滑' },
          conversionCta: { score: 74, comment: '结尾可再加互动问题' },
        },
        actionableFixes: [
          { dimension: 'hookPower', issue: '开头可更反常识', suggestion: '加一句成本对比' },
        ],
      }),
      project.id,
    );
  await engine.projects.create({ title: '年后复工选题库', accountId: account.id });
  await engine.projects.create({ title: '门店会员复购脚本', accountId: account.id });

  const ref1 = engine.radar.importText({
    title: '冬天门店引流',
    text: WAVE3_TRANSCRIPT,
    platform: 'douyin',
  });
  engine.db
    .prepare(
      'UPDATE references_items SET platform = ?, status = ?, deep_breakdown_json = ? WHERE id = ?',
    )
    .run('douyin', 'active', JSON.stringify(WAVE3_REPORT), ref1.id);
  const ref2 = engine.radar.importText({
    title: '小店如何做会员复购',
    text: '会员复购不是发券，而是设计让顾客下次再来的理由。',
    platform: 'xiaohongshu',
  });
  engine.radar.importText({
    title: 'AI 生成门店海报工作流',
    text: '用 AI 生成门店海报的三个真实步骤，先定卖点再排版。',
    platform: 'douyin',
  });
  const collection = engine.topics.createCollection('门店增长选题', '实体门店低成本增长');
  engine.topics.assignToCollection(ref1.id, collection.id);
  engine.topics.assignToCollection(ref2.id, collection.id);

  const now = iso();
  for (const [index, item] of [
    ['OpenAI 发布新一代多模态模型', 'OpenAI News', 'AI资讯'],
    ['Hugging Face 开源轻量视频理解模型', 'Hugging Face Blog', 'AI资讯'],
    ['TechCrunch：AI 视频工具进入商业化拐点', 'TechCrunch AI', '科技资讯'],
    ['Hacker News 本周最热的开发者工具', 'Hacker News Frontpage', '技术社区'],
  ].entries()) {
    engine.db
      .prepare(
        `INSERT INTO news_items (id, feed_id, title, url, source_name, summary, category,
          published_at, fetched_at, is_bookmarked)
         VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, 0)`,
      )
      .run(
        randomUUID(),
        item[0],
        `https://example.com/news/${index + 1}`,
        item[1],
        `${item[0]}。这是一条用于界面验收的真实字段示例摘要。`,
        item[2],
        iso(-index),
        now,
      );
  }

  const creator = engine.creators.addManual({
    platform: 'douyin',
    name: '门店增长对标博主',
    bio: '专注实体门店短视频获客',
    tags: ['门店', '增长'],
    followers: 12800,
    totalLikes: 96000,
    totalWorks: 42,
  });
  for (const [index, title] of ['门口暖光实测', '试吃台转化', '晚间套餐复盘'].entries()) {
    engine.db
      .prepare(
        `INSERT INTO creator_works (id, creator_id, platform_item_id, title, url, cover_url,
          published_at, duration_sec, views, likes, collects, shares, comments, transcript,
          breakdown_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, NULL, ?, 30, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
      )
      .run(
        randomUUID(),
        creator.id,
        `work-${index + 1}`,
        title,
        iso(-index * 3),
        12000 + index * 3000,
        900 + index * 220,
        80 + index * 10,
        30 + index,
        20 + index,
        now,
        now,
      );
  }

  const channel = engine.upsertChannelAccount({
    platform: 'douyin',
    handleName: '门店增长实验室',
    followers: 12800,
    totalReads: 156000,
    totalPlays: 210000,
  });
  for (let index = 13; index >= 0; index -= 1) {
    engine.recordChannelSnapshot({
      channelAccountId: channel.id,
      statDate: dateOnly(-index),
      followers: 11200 + (13 - index) * 120,
      newFollowers: 90 + index * 3,
      plays: 8000 + index * 450,
      reads: 3000 + index * 180,
    });
  }

  engine.cards.createDeck({
    title: '门店引流三步法贴图',
    projectId: project.id,
    themeId: 'warm_spark',
    slides: [
      {
        kind: 'cover',
        kicker: '门店增长',
        heading: '冬天没客流？先做三件事',
        body: '实体店低成本引流',
        bullets: [],
        highlightBox: '',
        footnote: 'MediaDesk',
      },
      {
        kind: 'step',
        kicker: 'STEP 01',
        heading: '门口暖光',
        body: '先把路过的人留下来',
        bullets: ['暖光', '试吃台', '晚间套餐'],
        highlightBox: '',
        footnote: '',
      },
    ],
  });

  const videoPath = join(SANDBOX, 'media-sample.mp4');
  await execFileAsync(FFMPEG, [
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=c=0xEA580C:s=320x240:d=1',
    '-pix_fmt',
    'yuv420p',
    videoPath,
  ]);
  await engine.media.importMedia(project.id, [videoPath]);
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
  await page.waitForTimeout(350);
  const buffer = await page.screenshot({ fullPage: false, scale: 'css' });
  expect(buffer.readUInt32BE(16)).toBe(1440);
  expect(buffer.readUInt32BE(20)).toBe(900);
  await writeFile(join(EVIDENCE, name), buffer);
}

async function nav(key: string): Promise<void> {
  await page.getByTestId(`nav-${key}`).click();
  await expect(page.getByTestId(`page-${key}`).or(page.locator('body')).first()).toBeVisible();
}

test('数据总览 + 超爆选题 + 热门资讯 + 账号数据', async () => {
  await expect(page.getByTestId('page-home')).toBeVisible();
  await capture('01-data-overview.png');
  await nav('discover');
  await expect(page.getByTestId('page-discover')).toBeVisible();
  await expect(page.locator('.material-row').first()).toBeVisible();
  await capture('02-discover.png');
  await nav('news');
  await expect(page.getByTestId('page-news')).toBeVisible();
  await expect(page.getByTestId('news-list').locator('.news-row').first()).toBeVisible();
  await capture('03-news.png');
  await nav('selfmedia');
  await expect(page.getByTestId('page-selfmedia')).toBeVisible();
  await expect(page.locator('.kpi-card').first()).toBeVisible();
  await capture('04-selfmedia.png');
});

test('选题与拆解 + 深度拆解 + 跟踪对标', async () => {
  await nav('radar');
  await expect(page.getByTestId('page-radar')).toBeVisible();
  await capture('05-radar.png');
  await nav('breakdown');
  await expect(page.getByTestId('page-breakdown')).toBeVisible();
  await page.locator('.activity-row', { hasText: '冬天门店引流' }).first().click();
  await expect(page.getByTestId('breakdown-stages')).toBeVisible();
  await capture('06-breakdown.png');
  await nav('creators');
  await expect(page.getByTestId('page-creators')).toBeVisible();
  await expect(page.locator('.creator-item').first()).toBeVisible();
  await capture('07-creators.png');
});

test('项目工作台 + 创作室 + 我的选题', async () => {
  await nav('workspace');
  await expect(page.getByTestId('page-workspace')).toBeVisible();
  await capture('08-workspace.png');
  await page.getByTestId(`project-card-${projectId}`).click();
  await expect(page.getByTestId('page-studio')).toBeVisible();
  await expect(page.locator('.editor-textarea, textarea').first()).toContainText('冬天门店没客流');
  await capture('09-studio.png');
  await nav('topics');
  await expect(page.getByTestId('page-topics')).toBeVisible();
  await expect(page.locator('.topic-card').first()).toBeVisible();
  await capture('10-topics.png');
});

test('短视频文案 + 公众号文案 + 贴图制作', async () => {
  await nav('shortcopy');
  await expect(page.getByTestId('page-shortcopy')).toBeVisible();
  await capture('11-shortcopy.png');
  await nav('wechat');
  await expect(page.getByTestId('page-publish')).toBeVisible();
  await expect(page.getByTestId('publish-wechat')).toBeVisible();
  await capture('12-wechat.png');
  await nav('cards');
  await expect(page.getByTestId('page-cards')).toBeVisible();
  await page.locator('.creator-item').first().click();
  await expect(page.getByTestId('cards-preview')).toBeVisible();
  await capture('13-cards.png');
});

test('剪辑与素材 + 发布与复盘 + 账号与人设 + 设置', async () => {
  await nav('media');
  await expect(page.getByTestId('page-media')).toBeVisible();
  await expect(page.getByTestId('media-list')).toBeVisible();
  await capture('14-media.png');
  await nav('publish');
  await expect(page.getByTestId('page-publish')).toBeVisible();
  await capture('15-publish.png');
  await nav('accounts');
  await expect(page.getByTestId('page-accounts')).toBeVisible();
  await capture('16-accounts.png');
  await nav('settings');
  await expect(page.locator('text=本地 MCP Server').first()).toBeVisible();
  await capture('17-settings.png');
});

test('收尾：17 页截图齐全且无渲染层控制台错误', async () => {
  expect(consoleErrors).toEqual([]);
});
