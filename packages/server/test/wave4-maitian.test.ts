import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { analyzeMp4Atoms, checkFaststart } from '../src/maitian/faststart.js';
import {
  buildPublishJson,
  buildPublishMarkdown,
  MaitianPublishJsonSchema,
  normalizeSchedule,
} from '../src/maitian/publish-format.js';
import { buildReviewSummary } from '../src/maitian/review.js';
import { MaitianReviewService } from '../src/maitian/review.js';
import { FeishuNotifier, buildFeishuCard, maskWebhook } from '../src/maitian/feishu.js';
import { parseFollowerCount, parseWorkRows } from '../src/maitian/collectors.js';
import { LoginDoctorService } from '../src/maitian/login-doctor.js';
import type { ModelRegistry } from '../src/pi/models.js';
import { openDatabase, runMigrations, type Db } from '../src/storage/db.js';
import { nowIso } from '../src/infra/errors.js';
import { Workspace } from '../src/storage/workspace.js';
import { ProjectsService } from '../src/projects/service.js';
import type { MediaAsset, MediaService } from '../src/media/service.js';
import { PublishProjectService } from '../src/maitian/publish-export.js';

let root: string;
let db: Db;
let workspace: Workspace;
let projects: ProjectsService;

function fakeModels(report: unknown): ModelRegistry {
  const message = {
    role: 'assistant',
    content: [{ type: 'text', text: JSON.stringify(report) }],
    api: 'test',
    provider: 'test',
    model: 'test',
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'stop',
    timestamp: Date.now(),
  };
  return {
    resolveWithFallback: async () => ({ provider: 'test', id: 'test' }),
    models: { completeSimple: async () => message },
  } as unknown as ModelRegistry;
}

function box(type: string, payloadBytes = 8): Buffer {
  const buffer = Buffer.alloc(8 + payloadBytes);
  buffer.writeUInt32BE(buffer.length, 0);
  buffer.write(type, 4, 'ascii');
  return buffer;
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mediadesk-maitian-'));
  workspace = new Workspace(root);
  await workspace.ensureLayout();
  projects = new ProjectsService((db = openDatabase(join(root, 'mediadesk.db'))), workspace);
  runMigrations(db);
});

afterAll(async () => {
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe('麦田 publish.json v1 兼容与 faststart', () => {
  test('字段名/六平台对象/封面优先级与 Zod Schema 完全兼容', () => {
    const json = buildPublishJson({
      id: '20261210_120000_门店引流',
      name: '冬天门店引流',
      script: '冬天门店没客流，问题不在天气。第一做门口暖光，第二做试吃台。',
      tags: ['门店引流', '#同城'],
      video: '成片.mp4',
      durationSec: 65,
      subtitle: '字幕.srt',
      schedule: normalizeSchedule('2026-12-10 18:00'),
      covers: {
        '3x4': '封面/cover-3x4.png',
        '4x3': '封面/cover-4x3.png',
        '16x9': '封面/cover-16x9.jpg',
      },
    });
    expect(MaitianPublishJsonSchema.safeParse(json).success).toBe(true);
    expect(json.version).toBe(1);
    expect(json.schedule).toBe('2026-12-10T18:00:00+08:00');
    expect(json.video).toBe('成片.mp4');
    expect(json.requiredTags).toEqual(['门店引流', '同城']);
    expect(Object.keys(json.platforms).sort()).toEqual([
      'bilibili',
      'channels',
      'douyin',
      'x',
      'xhs',
      'youtube',
    ]);
    const platforms = json.platforms as Record<string, Record<string, unknown>>;
    expect(platforms['bilibili']?.['covers']).toEqual(['封面/cover-16x9.jpg']);
    expect(platforms['xhs']?.['covers']).toEqual(['封面/cover-3x4.png']);
    expect(platforms['douyin']?.['covers']).toEqual(['封面/cover-4x3.png', '封面/cover-3x4.png']);
    expect(platforms['channels']?.['shortTitle']).toBe('冬天门店引流');
    expect(platforms['youtube']?.['tags']).toEqual(['门店引流', '同城']);
  });

  test('发布素材.md 含三到八章节，没有多余公众号章节', () => {
    const markdown = buildPublishMarkdown({
      id: 'p1',
      name: '门店引流',
      script: '真实口播正文。',
      tags: ['门店'],
      video: '成片.mp4',
      durationSec: 60,
      subtitle: null,
      schedule: null,
      covers: { '3x4': null, '4x3': null, '16x9': null },
    });
    for (const section of [
      '## 三、B站',
      '## 四、小红书',
      '## 五、抖音',
      '## 六、视频号',
      '## 七、YouTube',
      '## 八、X',
    ]) {
      expect(markdown).toContain(section);
    }
    expect(markdown).not.toContain('## 九、');
  });

  test('真实导出目录：成片/字幕/发布素材/publish.json 与 faststart 结果', async () => {
    const project = await projects.create({ title: 'E2E 发布导出项目', tags: [] });
    await projects.saveScript(project.id, {
      content: '冬天门店没客流，问题不在天气。第一做门口暖光，第二做试吃台。',
      origin: 'human',
    });
    const projectDir = workspace.resolveProjectPath(project.folderRelPath);
    await mkdir(join(projectDir, 'media'), { recursive: true });
    await writeFile(
      join(projectDir, 'media', 'audio-copy.mp4'),
      Buffer.concat([box('ftyp'), box('moov'), box('mdat')]),
    );
    const videoAsset: MediaAsset = {
      id: 'fake-video',
      projectId: project.id,
      kind: 'video',
      filename: 'video.mp4',
      relPath: 'media/audio-copy.mp4',
      durationMs: 65000,
      width: 1080,
      height: 1920,
      asr: [{ startMs: 0, endMs: 1000, text: '真实字幕第一条' }],
      meta: {},
      createdAt: nowIso(),
    };
    const fakeMedia = {
      listAssets: () => [videoAsset],
      getAsset: () => videoAsset,
      assetAbsolutePath: (asset: MediaAsset) => join(projectDir, asset.relPath),
      readSrtContent: async () => '1\n00:00:00,000 --> 00:00:01,000\n真实字幕第一条\n',
    } as unknown as MediaService;
    const service = new PublishProjectService(workspace, projects, fakeMedia, () => null);
    const result = await service.exportProject(project.id, {
      schedule: '2026-12-10 18:00',
    });
    expect(result.files).toContain('成片.mp4');
    expect(result.files).toContain('字幕.srt');
    expect(result.files).toContain('发布素材.md');
    expect(result.files).toContain('publish.json');
    expect(result.faststart?.isFaststart).toBe(true);
    expect(result.videoPath).toContain('成片.mp4');
    const jsonText = await readFile(join(result.absoluteDir, 'publish.json'), 'utf8');
    const parsed = MaitianPublishJsonSchema.safeParse(JSON.parse(jsonText));
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.video).toBe('成片.mp4');
      expect(parsed.data.subtitle).toBe('字幕.srt');
      expect(parsed.data.schedule).toBe('2026-12-10T18:00:00+08:00');
      expect(parsed.data.durationSec).toBe(65);
    }
    const markdown = await readFile(join(result.absoluteDir, '发布素材.md'), 'utf8');
    expect(markdown).toContain('## 三、B站');
    expect(markdown).toContain('## 八、X');
  });

  test('MP4 atom 顺序 moov 在 mdat 前为 faststart', async () => {
    const fast = Buffer.concat([box('ftyp'), box('moov'), box('mdat')]);
    const slow = Buffer.concat([box('ftyp'), box('mdat'), box('moov')]);
    expect(analyzeMp4Atoms(fast).moovBeforeMdat).toBe(true);
    expect(analyzeMp4Atoms(slow).moovBeforeMdat).toBe(false);
    const fastPath = join(root, 'fast.mp4');
    const slowPath = join(root, 'slow.mp4');
    await writeFile(fastPath, fast);
    await writeFile(slowPath, slow);
    expect((await checkFaststart(fastPath)).isFaststart).toBe(true);
    expect((await checkFaststart(slowPath)).isFaststart).toBe(false);
    expect((await checkFaststart(slowPath)).atomOrder).toEqual(['ftyp', 'mdat', 'moov']);
  });
});

describe('1/3/7 天同龄复盘', () => {
  test('确定性汇总播放占比/互动率/同龄涨跌幅/Top 作品', () => {
    const summary = buildReviewSummary({
      milestoneDay: 3,
      current: [
        {
          platform: 'douyin',
          platformItemId: 'a',
          title: '抖音作品',
          publishedAt: '2026-12-08T00:00:00Z',
          views: 1000,
          likes: 100,
          collects: 10,
          comments: 10,
          shares: 5,
        },
        {
          platform: 'xiaohongshu',
          platformItemId: 'b',
          title: '小红书作品',
          publishedAt: '2026-12-08T00:00:00Z',
          views: 500,
          likes: 50,
          collects: 5,
          comments: 5,
          shares: 0,
        },
      ],
      previous: [
        {
          platform: 'douyin',
          platformItemId: 'old-a',
          title: '上一期抖音',
          publishedAt: '2026-11-20T00:00:00Z',
          views: 800,
          likes: 80,
          collects: 8,
          comments: 8,
          shares: 4,
        },
        {
          platform: 'xiaohongshu',
          platformItemId: 'old-b',
          title: '上一期小红书',
          publishedAt: '2026-11-20T00:00:00Z',
          views: 1000,
          likes: 100,
          collects: 10,
          comments: 10,
          shares: 0,
        },
      ],
      generatedAt: '2026-12-10T00:00:00Z',
    });
    expect(summary.totalViews).toBe(1500);
    expect(summary.previousTotalViews).toBe(1800);
    expect(summary.deltaPct).toBe(-16.7);
    expect(summary.workCount).toBe(2);
    expect(summary.platforms[0]?.platform).toBe('douyin');
    expect(summary.platforms[0]?.sharePct).toBe(66.7);
    expect(summary.platforms[0]?.engagementRate).toBe(11.5);
    expect(summary.platforms[0]?.deltaPct).toBe(25);
    expect(summary.platforms[1]?.deltaPct).toBe(-50);
    expect(summary.topWorks[0]?.title).toBe('抖音作品');
  });

  test('数据库第 3 天快照生成当前批次并对比上一期同龄，AI 结论落库', async () => {
    const now = nowIso();
    const day = 3 * 86_400_000;
    const currentPublished = new Date(Date.now() - 3 * day).toISOString();
    const previousPublished = new Date(Date.now() - 40 * day).toISOString();
    const insertWork = db.prepare(
      `INSERT INTO maitian_account_works
        (id, platform, platform_item_id, title, url, published_at, views, likes, collects,
         comments, shares, collected_at)
       VALUES (?, 'douyin', ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
    );
    insertWork.run(
      'mw-current',
      'current-item',
      '本期作品',
      currentPublished,
      1200,
      120,
      12,
      12,
      6,
      now,
    );
    insertWork.run(
      'mw-previous',
      'previous-item',
      '上一期作品',
      previousPublished,
      1000,
      100,
      10,
      10,
      5,
      now,
    );
    const insertSnapshot = db.prepare(
      `INSERT INTO maitian_work_snapshots
        (id, platform, platform_item_id, captured_on, days_since_publish, views, likes, collects,
         comments, shares, created_at)
       VALUES (?, 'douyin', ?, ?, 3, ?, ?, ?, ?, ?, ?)`,
    );
    insertSnapshot.run('snap-current', 'current-item', now.slice(0, 10), 1200, 120, 12, 12, 6, now);
    insertSnapshot.run(
      'snap-previous',
      'previous-item',
      new Date(Date.now() - 37 * day).toISOString().slice(0, 10),
      1000,
      100,
      10,
      10,
      5,
      new Date(Date.now() - 37 * day).toISOString(),
    );
    const review = new MaitianReviewService(
      db,
      fakeModels({
        conclusion: '本期抖音单条作品在第 3 天跑赢上一期同龄 20%。',
        insights: [
          '播放提升主要来自开头 3 秒反差钩子',
          '评论互动率仍有提升空间',
          '收藏率低于账号平均',
        ],
        actions: ['下一条继续沿用反差钩子', '评论区置顶一个具体问题'],
      }),
      new FeishuNotifier(
        async () => undefined,
        async () => undefined,
      ),
    );
    const generated = await review.generate({ milestoneDay: 3, notify: false });
    expect(generated.summary.totalViews).toBe(1200);
    expect(generated.summary.previousTotalViews).toBe(1000);
    expect(generated.summary.deltaPct).toBe(20);
    expect(generated.aiInsight?.insights).toHaveLength(3);
    expect(generated.notifiedFeishu).toBe(false);
    const stored = review.listReviews();
    expect(stored.some((item) => item.id === generated.id)).toBe(true);
  });
});

describe('平台体检状态与飞书安全', () => {
  test('7 平台状态幂等初始化、启停持久化', () => {
    const doctor = new LoginDoctorService(db, () => {
      throw new Error('本测试不启动 Chromium');
    });
    doctor.ensureStates();
    doctor.ensureStates();
    const states = doctor.listStates();
    expect(states).toHaveLength(7);
    expect(states.map((state) => state.platform)).toContain('douyin');
    expect(states.map((state) => state.platform)).toContain('xhs');
    const disabled = doctor.setEnabled('xhs', false);
    expect(disabled.enabled).toBe(false);
    const enabled = doctor.setEnabled('xhs', true);
    expect(enabled.enabled).toBe(true);
  });

  test('粉丝数与作品行解析不补 0', () => {
    expect(parseFollowerCount('粉丝 12.3万 获赞 20万')).toBe(123000);
    expect(parseFollowerCount('Followers 1,234')).toBe(1234);
    expect(parseFollowerCount('暂无数据')).toBeNull();
    const now = Date.parse('2026-12-10T00:00:00Z');
    const works = parseWorkRows(
      'douyin',
      [
        {
          title: '门店引流实测',
          url: 'https://www.douyin.com/video/123456',
          metricsText: '播放 8.8万 点赞 1.2万 收藏 3000 评论 320 转发 88',
          publishedText: '3天前',
          coverUrl: '',
        },
        {
          title: '门店引流实测',
          url: 'https://www.douyin.com/video/123456',
          metricsText: '播放 8.8万',
          publishedText: '3天前',
          coverUrl: '',
        },
      ],
      now,
    );
    expect(works).toHaveLength(1);
    expect(works[0]?.platformItemId).toBe('123456');
    expect(works[0]?.views).toBe(88000);
    expect(works[0]?.likes).toBe(12000);
    expect(works[0]?.comments).toBe(320);
    expect(works[0]?.daysSincePublish).toBe(3);
  });

  test('飞书卡片结构与 Webhook 脱敏', () => {
    const card = buildFeishuCard({
      title: '复盘卡片',
      lines: ['**总播放**：1200', '- 抖音：1000'],
      template: 'green',
    });
    expect(card['msg_type']).toBe('interactive');
    const cardBody = card['card'] as Record<string, unknown>;
    expect((cardBody['header'] as Record<string, unknown>)['template']).toBe('green');
    const webhook = 'https://open.feishu.cn/open-apis/bot/v2/hook/abcdef123456';
    const masked = maskWebhook(webhook);
    expect(masked).toContain('open.feishu.cn');
    expect(masked).not.toContain('abcdef123456');
    expect(masked).toContain('123456');
  });
});
