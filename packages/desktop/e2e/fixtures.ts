import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initAccount, parseSheet, type Sheet } from '@mediadesk/core';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SANDBOX = join(REPO_ROOT, 'sandbox', 'e2e-desktop');

export interface DesktopFixtures {
  populated: string;
  empty: string;
  emptySheets: string;
  radar: string;
  radarEmpty: string;
  deconstruct: string;
  rewrite: string;
}

const STATUS_ORDER = [
  '1_brief',
  '2_scripted',
  '3_prepped',
  '4_shot_asr',
  '5_edited',
  '6_reviewed',
] as const;

type FixtureStatus = (typeof STATUS_ORDER)[number];

function isoAt(minutes: number): string {
  return new Date(Date.UTC(2026, 0, 1, 8, minutes, 0, 0)).toISOString();
}

function historyFor(status: FixtureStatus): Array<Record<string, unknown>> {
  const target = STATUS_ORDER.indexOf(status);
  const history: Array<Record<string, unknown>> = [];
  for (let index = 0; index <= target; index += 1) {
    history.push({
      from: index === 0 ? null : STATUS_ORDER[index - 1],
      to: STATUS_ORDER[index],
      at: isoAt(index * 10),
    });
  }
  return history;
}

async function writeSheet(
  root: string,
  accountId: string,
  sheetId: string,
  status: FixtureStatus,
  coreStory: string,
  goal: 'traffic' | 'persona' | 'conversion' | null,
  options: { validationIssues?: Array<{ code: string; path: string; message: string }> } = {},
): Promise<void> {
  const sheetDir = join(root, 'workspaces', accountId, 'sheets', sheetId);
  await mkdir(sheetDir, { recursive: true });
  const target = STATUS_ORDER.indexOf(status);
  const confirmedAt = status === '1_brief' ? null : isoAt(10);
  const value: Record<string, unknown> = {
    schema_version: 1,
    sheet_id: sheetId,
    account_id: accountId,
    status,
    created_at: isoAt(0),
    updated_at: isoAt(target * 10),
    status_history: historyFor(status),
    step1_brief: {
      goal_type: goal,
      core_story: coreStory,
      framework_ref: null,
      hit_corpus_ids: [],
      confirmed_at: confirmedAt,
    },
  };
  if (target >= 1) {
    value['step2_script'] = {
      variants_generated: ['script_v1.md'],
      selected_final: 'script_final.md',
      deai_passed: true,
    };
    await writeFile(join(sheetDir, 'script_final.md'), '终稿', 'utf8');
    await writeFile(join(sheetDir, 'script_v1.md'), '初稿', 'utf8');
  }
  if (target >= 2) {
    value['step3_prep'] = {
      teleprompter_file: 'prep/teleprompter.md',
      shot_list_file: 'prep/shot_list.md',
      generated_images: [{ id: 'img_cover', role: 'cover', path: 'prep/cover.png' }],
    };
    await mkdir(join(sheetDir, 'prep'), { recursive: true });
    await writeFile(join(sheetDir, 'prep', 'teleprompter.md'), '提词器', 'utf8');
    await writeFile(join(sheetDir, 'prep', 'shot_list.md'), '拍摄清单', 'utf8');
    await writeFile(join(sheetDir, 'prep', 'cover.png'), 'png', 'utf8');
  }
  if (target >= 3) {
    value['step4_asr'] = {
      jianying_source_draft: `草稿 ${sheetId}`,
      raw_video_path: 'media/raw.mp4',
      raw_video_duration_ms: 15000,
      asr_segments_file: 'asr.json',
      asr_segments_count: 4,
    };
    await writeFile(join(sheetDir, 'asr.json'), '{"segments":[]}', 'utf8');
  }
  if (target >= 4) {
    value['step5_edit'] = {
      edit_plan_path: 'edit_plan.json',
      output_jianying_draft: `成片草稿 ${sheetId}`,
      director_summary: '高潮前置，压缩静默。',
      validation: {
        passed: (options.validationIssues?.length ?? 0) === 0,
        attempts: 1,
        issues: options.validationIssues ?? [],
      },
    };
    await writeFile(join(sheetDir, 'edit_plan.json'), '{"timeline":[]}', 'utf8');
  }
  if (target >= 5) {
    value['step6_review'] = {
      review_file: 'review.json',
      published_url: 'https://example.com/video/fixture',
      takeaway_synced: true,
    };
    await writeFile(join(sheetDir, 'review.json'), '{"metrics_72h":{}}', 'utf8');
  }
  const sheet = parseSheet(value) as Sheet;
  await writeFile(join(sheetDir, 'sheet.json'), `${JSON.stringify(sheet)}\n`, 'utf8');
}

export async function createDesktopFixtures(): Promise<DesktopFixtures> {
  await rm(SANDBOX, { recursive: true, force: true });
  const populated = join(SANDBOX, 'populated');
  const empty = join(SANDBOX, 'empty');
  const emptySheets = join(SANDBOX, 'empty-sheets');
  await mkdir(empty, { recursive: true });

  await initAccount({ root: populated, id: 'acc_alpha', mode: 1, name: '门店试验号', role: '主理人', audience: '本地顾客' });
  await initAccount({ root: populated, id: 'acc_beta', mode: 3, name: '矩阵子号 B', role: '矩阵主理人', audience: '同城用户' });
  await writeSheet(
    populated,
    'acc_alpha',
    '20260101_090000_aaaa',
    '1_brief',
    '早上七点开门备料的真实一天，被裁消息突如其来。',
    null,
  );
  await writeSheet(
    populated,
    'acc_alpha',
    '20260101_100000_aaaa',
    '2_scripted',
    '门店排队三小时，老客带新客的真实细节。',
    'traffic',
  );
  await writeSheet(
    populated,
    'acc_alpha',
    '20260101_110000_aaaa',
    '3_prepped',
    '后厨凌晨备料与第一批客人的现场。',
    'persona',
  );
  await writeSheet(
    populated,
    'acc_beta',
    '20260102_090000_bbbb',
    '4_shot_asr',
    '三条口播一次拍完的取景清单与字幕。',
    'conversion',
  );
  await writeSheet(
    populated,
    'acc_beta',
    '20260102_100000_bbbb',
    '5_edited',
    '冲突前置后的节奏对比与字幕超限问题。',
    'traffic',
    {
      validationIssues: [
        {
          code: 'SUBTITLE_TOO_LONG',
          path: 'timeline.0.subtitle_override',
          message: '字幕超过单行限制',
        },
      ],
    },
  );
  await writeSheet(
    populated,
    'acc_beta',
    '20260102_110000_bbbb',
    '6_reviewed',
    '72 小时复盘与留资数据。',
    'conversion',
  );

  const invalidDir = join(
    populated,
    'workspaces',
    'acc_beta',
    'sheets',
    '20260102_120000_bad0',
  );
  await mkdir(invalidDir, { recursive: true });
  await writeFile(
    join(invalidDir, 'sheet.json'),
    `${JSON.stringify({ schema_version: 1, sheet_id: '20260102_120000_bad0' })}\n`,
    'utf8',
  );

  await initAccount({ root: emptySheets, id: 'acc_empty', mode: 2, name: '空账号', role: '主理人', audience: '本地顾客' });
  await mkdir(join(emptySheets, 'config'), { recursive: true });
  await writeFile(
    join(emptySheets, 'config', 'providers.json'),
    `${JSON.stringify({
      schema_version: 1,
      auth_channels: { compat_api: { type: 'api_key', api_key_env: 'OPENAI_COMPAT_API_KEY' } },
      task_routing: { script_variants: { primary: 'compat_api:gpt-4.1' } },
      budget_guard: { daily_api_limit_cny: 10, max_images_per_sheet: 4 },
    })}
`,
    'utf8',
  );

  const radar = join(SANDBOX, 'radar');
  const radarEmpty = join(SANDBOX, 'radar-empty');
  await seedRadar(radar);
  await mkdir(radarEmpty, { recursive: true });

  const deconstruct = join(SANDBOX, 'deconstruct');
  await seedDeconstruct(deconstruct);

  const rewrite = join(SANDBOX, 'rewrite');
  await seedRewrite(rewrite);

  return { populated, empty, emptySheets, radar, radarEmpty, deconstruct, rewrite };
}

function radarItem(
  id: string,
  overrides: Record<string, unknown>,
): Record<string, unknown> {
  return {
    schema_version: 1,
    radar_item_id: id,
    source: 'user_import',
    source_kind: 'user_import',
    form: 'post',
    url: `https://example.com/${id}`,
    author: '授权导入账号',
    title: `雷达条目 ${id}`,
    excerpt: '授权导入的元数据',
    followers: 1000,
    likes: 100,
    saves: 10,
    plays: 2000,
    like_fan_ratio: 0.1,
    published_at: '2026-01-01T08:00:00.000Z',
    tags: ['导入'],
    license: 'user_owned',
    status: 'new',
    imported_at: new Date().toISOString(),
    ttl_expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    raw_hash: 'a'.repeat(64),
    content_hash: 'b'.repeat(64),
    ...overrides,
  };
}

async function seedRadar(root: string): Promise<void> {
  await initAccount({ root, id: 'acc_radar', mode: 1, name: '雷达账号', role: '主理人', audience: '本地顾客' });
  await mkdir(join(root, 'config'), { recursive: true });
  await writeFile(
    join(root, 'config', 'radar_sources.json'),
    `${JSON.stringify({
      schema_version: 1,
      radar: {
        enabled: true,
        low_fan_threshold: 5000,
        sources: [
          {
            id: 'user_import',
            source_kind: 'user_import',
            license: 'user_authorized',
            rate_limit: { per_minute: 60, daily: 1000 },
          },
          {
            id: 'youtube_search',
            source_kind: 'youtube',
            license: 'licensed_api',
            rate_limit: { per_minute: 6, daily: 60 },
          },
          {
            id: 'commercial_api_example',
            enabled: false,
            source_kind: 'commercial_api',
            license: 'licensed_api',
            rate_limit: { per_minute: 2, daily: 20 },
            requires_user_key: true,
          },
        ],
      },
    })}
`,
    'utf8',
  );
  const itemsDir = join(root, 'public_pool', 'radar', 'items');
  await mkdir(itemsDir, { recursive: true });
  const items = [
    radarItem('r_aaaaaaaa', { title: '低粉案例一', followers: 1000, likes: 100, like_fan_ratio: 0.1 }),
    radarItem('r_bbbbbbbb', { title: '低粉案例二', followers: 2000, likes: 400, like_fan_ratio: 0.2 }),
    radarItem('r_cccccccc', {
      title: '高粉案例',
      followers: 50000,
      likes: 500,
      like_fan_ratio: 0.01,
      source: 'youtube_search',
      source_kind: 'youtube',
      form: 'video',
      license: 'licensed_api',
    }),
    radarItem('r_dddddddd', {
      title: '无粉丝案例',
      followers: null,
      likes: null,
      like_fan_ratio: null,
      source: 'ai_rss',
      source_kind: 'rss',
      form: 'article',
      license: 'unknown',
    }),
  ];
  for (const item of items) {
    await writeFile(
      join(itemsDir, `${String(item['radar_item_id'])}.json`),
      JSON.stringify(item),
      'utf8',
    );
  }
}

async function seedDeconstruct(root: string): Promise<void> {
  await initAccount({
    root,
    id: 'acc_decui',
    mode: 1,
    name: '拆解演示号',
    role: '店主',
    audience: '本地顾客',
  });
  const sheetId = '20260103_090000_dddd';
  const sheetDir = join(root, 'workspaces', 'acc_decui', 'sheets', sheetId);
  await mkdir(sheetDir, { recursive: true });
  await writeFile(
    join(sheetDir, 'sheet.json'),
    JSON.stringify({
      schema_version: 1,
      sheet_id: sheetId,
      account_id: 'acc_decui',
      status: '3_prepped',
      created_at: '2026-01-03T09:00:00.000Z',
      updated_at: '2026-01-03T09:00:00.000Z',
      status_history: [{ from: null, to: '3_prepped', at: '2026-01-03T09:00:00.000Z' }],
      step1_brief: { core_story: '三小时卖出三十份的真实一天。' },
      step4_asr: {
        raw_video_path: 'media/raw.mp4',
        asr_segments_file: 'asr.json',
        asr_segments_count: 3,
      },
    }),
    'utf8',
  );
  await writeFile(
    join(sheetDir, 'asr.json'),
    JSON.stringify({
      schema_version: 2,
      sheet_id: sheetId,
      account_id: 'acc_decui',
      duration_ms: 8000,
      segments: [
        { start_ms: 0, end_ms: 2500, text: '三小时卖出三十份，我却差点关门。' },
        { start_ms: 2500, end_ms: 5000, text: '老客带新客排队，后厨人手不够。' },
        { start_ms: 5000, end_ms: 8000, text: '把备料拆成三段，先做能立刻出餐的。' },
      ],
    }),
    'utf8',
  );
}

async function seedRewrite(root: string): Promise<void> {
  await initAccount({
    root,
    id: 'acc_rw',
    mode: 1,
    name: '改写演示号',
    role: '店主',
    audience: '本地顾客',
  });
  const sheetId = '20260104_090000_ab12';
  const sheetDir = join(root, 'workspaces', 'acc_rw', 'sheets', sheetId);
  await mkdir(sheetDir, { recursive: true });
  await writeFile(
    join(sheetDir, 'sheet.json'),
    JSON.stringify({
      schema_version: 1,
      sheet_id: sheetId,
      account_id: 'acc_rw',
      status: '1_brief',
      created_at: '2026-01-04T09:00:00.000Z',
      updated_at: '2026-01-04T09:00:00.000Z',
      status_history: [{ from: null, to: '1_brief', at: '2026-01-04T09:00:00.000Z' }],
      step1_brief: {
        core_story: '三小时卖出三十份，我却差点关门。老客带新客排队，后厨人手不够。',
        goal_type: 'traffic',
        confirmed_at: '2026-01-04T09:10:00.000Z',
      },
    }),
    'utf8',
  );
}

export async function readFixtureSheet(
  root: string,
  accountId: string,
  sheetId: string,
): Promise<Record<string, unknown>> {
  return JSON.parse(
    await readFile(
      join(root, 'workspaces', accountId, 'sheets', sheetId, 'sheet.json'),
      'utf8',
    ),
  ) as Record<string, unknown>;
}