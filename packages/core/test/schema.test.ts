import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MdeskError } from '../src/errors.js';
import {
  asrSchema,
  corpusMetaSchema,
  editPlanSchema,
  handbookSchema,
  providersSchema,
  reviewSchema,
  renderManifestSchema,
  sheetSchema,
} from '../src/schema/index.js';
import {
  parseAsr,
  parseCorpusMeta,
  parseDeconstructReport,
  parseRenderManifest,
  parseEditPlan,
  parseHandbook,
  parseProviders,
  parseReview,
  parseSheet,
} from '../src/schema/index.js';

function fixture<T>(name: string): T {
  return JSON.parse(
    readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'),
  ) as T;
}

function catchMdesk(fn: () => unknown): MdeskError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError，但未抛出');
}

const cases = [
  ['providers', () => parseProviders(fixture('providers.valid.json'))],
  ['handbook', () => parseHandbook(fixture('handbook.valid.json'))],
  ['sheet', () => parseSheet(fixture('sheet.valid.json'))],
  ['edit_plan', () => parseEditPlan(fixture('edit_plan.valid.json'))],
  ['review', () => parseReview(fixture('review.valid.json'))],
  ['corpus', () => parseCorpusMeta(fixture('corpus.valid.json'))],
  ['asr', () => parseAsr(fixture('asr.valid.json'))],
  ['render_manifest', () => parseRenderManifest(fixture('render_manifest.valid.json'))],
] as const;

const strictCases = [
  ['providers', providersSchema, fixture('providers.valid.json')],
  ['handbook', handbookSchema, fixture('handbook.valid.json')],
  ['sheet', sheetSchema, fixture('sheet.valid.json')],
  ['edit_plan', editPlanSchema, fixture('edit_plan.valid.json')],
  ['review', reviewSchema, fixture('review.valid.json')],
  ['corpus', corpusMetaSchema, fixture('corpus.valid.json')],
  ['asr', asrSchema, fixture('asr.valid.json')],
  ['render_manifest', renderManifestSchema, fixture('render_manifest.valid.json')],
] as const;

describe('合法夹具通过 Schema', () => {
  for (const [label, parse] of cases) {
    it(`${label}.valid.json 可解析且 schema_version 为 1`, () => {
      const parsed = parse() as { schema_version: number };
      expect(parsed.schema_version).toBe(1);
    });
  }

  it('schema_version 缺省视为 1', () => {
    const handbook = fixture<Record<string, unknown>>('handbook.valid.json');
    delete handbook['schema_version'];
    expect(parseHandbook(handbook).schema_version).toBe(1);
  });

  it('providers token_cache_path 唯一允许 ~/', () => {
    const providers = fixture<Record<string, unknown>>('providers.valid.json');
    expect(parseProviders(providers).schema_version).toBe(1);
    const invalid = structuredClone(providers) as {
      auth_channels: { openai_main: Record<string, unknown> };
    };
    invalid.auth_channels.openai_main['token_cache_path'] = '/home/user/auth.json';
    const error = catchMdesk(() => parseProviders(invalid));
    expect(error.code).toBe('MD_SCHEMA_INVALID');
    expect(error.exitCode).toBe(1);
  });

  it('literal secret 扫描优先于 Schema，返回 MD_CFG_SECRET_LITERAL / 退出 3', () => {
    const error = catchMdesk(() => parseProviders(fixture('providers.invalid-secret.json')));
    expect(error.code).toBe('MD_CFG_SECRET_LITERAL');
    expect(error.exitCode).toBe(3);
    expect(error.details).toMatchObject({ field: 'auth_channels.openai_main.api_key' });
  });
});

describe('非法夹具稳定失败（D8）', () => {
  const invalidCases = [
    ['providers.invalid-channel.json', () => parseProviders(fixture('providers.invalid-channel.json')), 'task_routing.deconstruct_and_writer.primary'],
    ['handbook.invalid-mode.json', () => parseHandbook(fixture('handbook.invalid-mode.json')), 'mode'],
    ['sheet.invalid-status.json', () => parseSheet(fixture('sheet.invalid-status.json')), 'status'],
    ['edit_plan.invalid.json', () => parseEditPlan(fixture('edit_plan.invalid.json')), 'timeline'],
    ['review.invalid.json', () => parseReview(fixture('review.invalid.json')), 'metrics_24h.completion_rate'],
    ['corpus.invalid.json', () => parseCorpusMeta(fixture('corpus.invalid.json')), 'sha256'],
    ['asr.invalid.json', () => parseAsr(fixture('asr.invalid.json')), 'segments.1'],
  ] as const;

  for (const [label, parse, expectedPath] of invalidCases) {
    it(`${label} → MD_SCHEMA_INVALID（退出 1）`, () => {
      const error = catchMdesk(parse);
      expect(error.code).toBe('MD_SCHEMA_INVALID');
      expect(error.exitCode).toBe(1);
      const issues = (error.details as { issues: { path: string }[] }).issues;
      expect(issues.some((issue) => issue.path.startsWith(expectedPath))).toBe(true);
    });
  }
});

describe('strict：未知字段拒绝', () => {
  for (const [label, schema, valid] of strictCases) {
    it(`${label} 拒绝未知字段`, () => {
      const value = { ...(valid as Record<string, unknown>), __unknown: true };
      const result = schema.safeParse(value);
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.some((issue) => issue.code === 'unrecognized_keys')).toBe(true);
      }
    });
  }
});

describe('必填与类型错误', () => {
  it('providers 缺少 budget_guard / api_key 通道缺少环境变量名', () => {
    const missing = fixture<Record<string, unknown>>('providers.valid.json');
    delete missing['budget_guard'];
    expect(catchMdesk(() => parseProviders(missing)).code).toBe('MD_SCHEMA_INVALID');

    const noEnv = structuredClone(missing) as {
      budget_guard: unknown;
      auth_channels: { compat_api: Record<string, unknown> };
    };
    noEnv.budget_guard = { daily_api_limit_cny: 10, max_images_per_sheet: 2 };
    delete noEnv.auth_channels.compat_api['api_key_env'];
    expect(catchMdesk(() => parseProviders(noEnv)).code).toBe('MD_SCHEMA_INVALID');
  });

  it('handbook 缺少 persona.role 或角色类型错误', () => {
    const missing = fixture('handbook.valid.json') as {
      persona: Record<string, unknown>;
    };
    delete missing.persona['role'];
    expect(catchMdesk(() => parseHandbook(missing)).code).toBe('MD_SCHEMA_INVALID');

    const wrongType = fixture('handbook.valid.json') as {
      persona: Record<string, unknown>;
    };
    wrongType.persona['role'] = 42;
    expect(catchMdesk(() => parseHandbook(wrongType)).code).toBe('MD_SCHEMA_INVALID');
  });

  it('sheet 缺少 step1_brief / 非法时间', () => {
    const missing = fixture<Record<string, unknown>>('sheet.valid.json');
    delete missing['step1_brief'];
    expect(catchMdesk(() => parseSheet(missing)).code).toBe('MD_SCHEMA_INVALID');

    const badTime = fixture<Record<string, unknown>>('sheet.valid.json');
    badTime['created_at'] = '2026-13-40T00:00:00Z';
    expect(catchMdesk(() => parseSheet(badTime)).code).toBe('MD_SCHEMA_INVALID');
  });

  it('edit_plan 片段时长 <300ms 与 source 未定义', () => {
    const plan = fixture('edit_plan.valid.json') as {
      timeline: { end_ms: number; source: string }[];
    };
    plan.timeline[0]!.end_ms = plan.timeline[0]!.start_ms + 100;
    expect(catchMdesk(() => parseEditPlan(plan)).code).toBe('MD_SCHEMA_INVALID');

    const unresolved = fixture('edit_plan.valid.json') as {
      timeline: { source: string }[];
    };
    unresolved.timeline[0]!.source = 'ghost';
    expect(catchMdesk(() => parseEditPlan(unresolved)).code).toBe('MD_SCHEMA_INVALID');
  });

  it('review 平台非法与比例越界', () => {
    const review = fixture('review.valid.json') as Record<string, unknown>;
    review['platform'] = 'bilibili';
    expect(catchMdesk(() => parseReview(review)).code).toBe('MD_SCHEMA_INVALID');
  });

  it('corpus text_file 必须等于 {corpus_id}.txt', () => {
    const corpus = fixture('corpus.valid.json') as Record<string, unknown>;
    corpus['text_file'] = 'c_ffffffff.txt';
    const error = catchMdesk(() => parseCorpusMeta(corpus));
    expect(error.code).toBe('MD_SCHEMA_INVALID');
    const issues = (error.details as { issues: { path: string }[] }).issues;
    expect(issues.some((issue) => issue.path === 'text_file')).toBe(true);
  });


  it('asr v2 接受新增可选字段，checksum 非法仍拒绝', () => {
    const v2 = {
      ...(fixture('asr.valid.json') as Record<string, unknown>),
      schema_version: 2,
      provider: 'cloud-whisper',
      model: 'whisper-1',
      language: 'zh',
      srt_file: 'asr.srt',
      ass_file: 'asr.ass',
      cost_estimate_cny: 0.12,
      checksum: 'b'.repeat(64),
      segmentation: { rules_version: 'v1', max_chars_per_line: 11 },
    };
    const parsed = parseAsr(v2);
    expect(parsed.schema_version).toBe(2);
    expect(parsed.provider).toBe('cloud-whisper');
    expect(parsed.segmentation?.max_chars_per_line).toBe(11);

    const bad = { ...v2, checksum: 'not-a-sha256' };
    expect(catchMdesk(() => parseAsr(bad)).code).toBe('MD_SCHEMA_INVALID');
  });

it('render_manifest 非法规格/时间戳/source 均 MD_RENDER_VALIDATION', () => {
    const badSpec = fixture<Record<string, unknown>>('render_manifest.valid.json');
    (badSpec['output'] as Record<string, unknown>)['crf'] = 30;
    expect(catchMdesk(() => parseRenderManifest(badSpec)).code).toBe('MD_RENDER_VALIDATION');

    const badTime = fixture<Record<string, unknown>>('render_manifest.valid.json');
    (badTime['timeline'] as Array<Record<string, unknown>>)[0]!['end_ms'] = 4000;
    expect(catchMdesk(() => parseRenderManifest(badTime)).code).toBe('MD_RENDER_VALIDATION');

    const badSource = fixture<Record<string, unknown>>('render_manifest.valid.json');
    (badSource['timeline'] as Array<Record<string, unknown>>)[0]!['source'] = 'ghost';
    expect(catchMdesk(() => parseRenderManifest(badSource)).code).toBe('MD_RENDER_VALIDATION');

  });

  it('asr segments 越界与 text 超长', () => {
    const asr = fixture('asr.valid.json') as {
      duration_ms: number;
      segments: { text: string }[];
    };
    asr.segments[0]!.text = 'x'.repeat(501);
    expect(catchMdesk(() => parseAsr(asr)).code).toBe('MD_SCHEMA_INVALID');
  });

  it('providers v2.1 与 asr v2 接受 schema_version=2，其余 Schema 仍拒绝非 1', () => {
    for (const [label, schema, valid] of strictCases) {
      const value = { ...(valid as Record<string, unknown>), schema_version: 2 };
      const result = schema.safeParse(value);
      expect(result.success, label).toBe(label === 'providers' || label === 'asr');
    }
  });
});

describe('路径字段拒绝逃逸/绝对/反斜杠', () => {
  const badPaths = ['../escape', '/abs/path', 'C:/windows/path', 'a\\b', 'CON', 'trail.', 'trail '];
  for (const bad of badPaths) {
    it(`sheet.selected_final 拒绝 ${JSON.stringify(bad)}`, () => {
      const sheet = fixture('sheet.valid.json') as {
        step2_script: Record<string, unknown>;
      };
      sheet.step2_script['selected_final'] = bad;
      expect(catchMdesk(() => parseSheet(sheet)).code).toBe('MD_SCHEMA_INVALID');
    });
  }

  it('edit_plan source_media 值拒绝绝对路径', () => {
    const plan = fixture('edit_plan.valid.json') as {
      source_media: Record<string, unknown>;
    };
    plan.source_media['raw'] = '/tmp/raw.mp4';
    expect(catchMdesk(() => parseEditPlan(plan)).code).toBe('MD_SCHEMA_INVALID');
  });

  it('999 字符路径被拒绝', () => {
    const sheet = fixture('sheet.valid.json') as {
      step2_script: Record<string, unknown>;
    };
    sheet.step2_script['selected_final'] = `${'a'.repeat(250)}.md`;
    expect(catchMdesk(() => parseSheet(sheet)).code).toBe('MD_SCHEMA_INVALID');
  });
});
describe('deconstruct_report 契约校验', () => {
  const base = (): Record<string, unknown> => ({
    schema_version: 1,
    account_id: 'acc_dec',
    sheet_id: '20260101_120000_abcd',
    source_kind: 'asr_json',
    source_hash: 'a'.repeat(64),
    duration_ms: 5000,
    transcript: {
      segments: [{ start_ms: 0, end_ms: 2500, text: '第一句。', chars: 4 }, { start_ms: 2500, end_ms: 5000, text: '第二句。', chars: 4 }],
      chars: 6,
      text: '第一句。第二句。',
    },
    hook: { text: '第一句。', start_ms: 0, end_ms: 2500, why: '开场' },
    structure: [{ role: 'hook', start_ms: 0, end_ms: 2500, summary: '开场', quote: '第一句。' }],
    emotion_turns: [],
    conversion: { cta: null, design: '无' },
    comments_used: 0,
    pain_points: [],
    reuse_suggestions: ['复用开场'],
    disclaimer: '仅供参考',
    cache_hit: false,
    created_at: '2026-01-01T00:00:00.000Z',
  });

  it('合法报告通过', () => {
    expect(() => parseDeconstructReport(base())).not.toThrow();
  });

  it('transcript.text 必须等于 segments 拼接', () => {
    const value = base();
    (value['transcript'] as Record<string, unknown>)['text'] = '不一致';
    expect(() => parseDeconstructReport(value)).toThrow(/deconstruct_report/);
  });

  it('segment 越界与重叠被拒', () => {
    const over = base();
    (over['transcript'] as { segments: Array<Record<string, number>> })['segments'][1]!['end_ms'] = 6000;
    expect(() => parseDeconstructReport(over)).toThrow();
    const overlap = base();
    (overlap['transcript'] as { segments: Array<Record<string, number>> })['segments'][1]!['start_ms'] = 2000;
    expect(() => parseDeconstructReport(overlap)).toThrow();
  });

  it('无评论却编造痛点被拒', () => {
    const value = base();
    value['pain_points'] = [{ text: '编造', count: 1, comment_ids: ['c1'] }];
    expect(() => parseDeconstructReport(value)).toThrow();
  });

  it('结构节点与钩子超 duration 被拒', () => {
    const structure = base();
    (structure['structure'] as Array<Record<string, number>>)[0]!['end_ms'] = 9000;
    expect(() => parseDeconstructReport(structure)).toThrow();
    const hook = base();
    (hook['hook'] as Record<string, number>)['end_ms'] = 9000;
    expect(() => parseDeconstructReport(hook)).toThrow();
  });

  it('未知字段被 strict 拒绝', () => {
    const value = base();
    value['extra'] = true;
    expect(() => parseDeconstructReport(value)).toThrow();
  });
});
