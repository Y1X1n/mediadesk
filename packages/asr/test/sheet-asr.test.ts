import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MdeskError,
  acquireSheetLock,
  parseAsr,
  parseProviders,
  parseSheet,
  type Sheet,
} from '@mediadesk/core';
import {
  ASR_BUDGET,
  ASR_CONFIG,
  ASR_CONSENT_REQUIRED,
  ASR_INPUT,
  ASR_PROVIDER_UNAVAILABLE,
  ASR_SHEET_NOT_FOUND,
  findSheetForAsr,
  loadWorkspaceProviders,
  runSheetAsr,
  type AsrAdapter,
  type AsrTranscription,
  type AudioPreparer,
} from '../src/index.js';

const ACCOUNT = 'acc_a';
const SHEET_ID = '20260101_120000_abcd';

function sheetData(overrides: Partial<Sheet> = {}): Sheet {
  return {
    schema_version: 1,
    sheet_id: SHEET_ID,
    account_id: ACCOUNT,
    status: '3_prepped',
    created_at: '2026-01-01T12:00:00.000Z',
    updated_at: '2026-01-01T12:00:00.000Z',
    status_history: [{ from: null, to: '3_prepped', at: '2026-01-01T12:00:00.000Z' }],
    step1_brief: { core_story: '测试素材' },
    step4_asr: {
      jianying_source_draft: '草稿 01',
      raw_video_path: 'media/raw.mp4',
      asr_segments_file: 'asr.json',
    },
    ...overrides,
  };
}

async function makeRoot(sheet: Sheet = sheetData()): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-asr-sheet-'));
  const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET_ID);
  await mkdir(join(sheetDir, 'media'), { recursive: true });
  await writeFile(join(sheetDir, 'media', 'raw.mp4'), 'raw-video');
  await writeFile(join(sheetDir, 'sheet.json'), JSON.stringify(sheet), 'utf8');
  return root;
}

function fakeAdapter(transcription: AsrTranscription = {
  provider: 'cloud-whisper',
  model: 'whisper-1',
  language: 'zh',
  durationMs: 60_000,
  segments: [
    { startMs: 0, endMs: 2500, text: '你好' },
    { startMs: 2500, endMs: 5000, text: '世界' },
  ],
  checksum: 'c'.repeat(64),
}): AsrAdapter & { calls: number } {
  const adapter = {
    id: 'cloud-whisper' as const,
    calls: 0,
    async transcribe() {
      adapter.calls += 1;
      return transcription;
    },
  };
  return adapter;
}

function fakePreparer(): AudioPreparer {
  return {
    async prepare() {
      const dir = await mkdtemp(join(tmpdir(), 'mdesk-asr-part-'));
      const filePath = join(dir, 'part.flac');
      await writeFile(filePath, Buffer.from([1, 2, 3, 4]));
      return {
        parts: [{ filePath, offsetMs: 0, durationMs: 60_000, bytes: 4, sha256: 'd'.repeat(64) }],
        durationMs: 60_000,
        totalBytes: 4,
        checksum: 'd'.repeat(64),
        cleanup: async () => {
          await rm(dir, { recursive: true, force: true });
        },
      };
    },
  };
}

function fakeFetch(body: unknown) {
  let calls = 0;
  return {
    calls: () => calls,
    fetch: async () => {
      calls += 1;
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  };
}

const VERBOSE = {
  language: 'zh',
  duration: 60,
  segments: [{ start: 0, end: 2.5, text: '你好' }],
};

async function catchMdesk(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError，但未抛出');
}

describe('sheet asr：查找、写 asr.json v2 与回填', () => {
  it('合法 sheet → asr.json v2 与 step4_asr 计数/时长回填', async () => {
    const root = await makeRoot();
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-asr-app-'));
    try {
      const result = await runSheetAsr({
        root,
        sheetId: SHEET_ID,
        consent: true,
        adapter: fakeAdapter(),
        appDir,
        cloud: { baseUrl: 'https://api.example.com/v1', apiKey: 'k' },
        now: () => new Date('2026-01-02T00:00:00Z'),
      });
      expect(result).toMatchObject({
        sheetId: SHEET_ID,
        accountId: ACCOUNT,
        asrFile: `workspaces/${ACCOUNT}/sheets/${SHEET_ID}/asr.json`,
        segmentCount: 2,
        durationMs: 60_000,
        provider: 'cloud-whisper',
        model: 'whisper-1',
        language: 'zh',
      });
      const asr = parseAsr(
        JSON.parse(
          await readFile(
            join(root, 'workspaces', ACCOUNT, 'sheets', SHEET_ID, 'asr.json'),
            'utf8',
          ),
        ) as unknown,
      );
      expect(asr.schema_version).toBe(2);
      expect(asr.segments).toHaveLength(2);
      expect(asr.provider).toBe('cloud-whisper');
      expect(asr.language).toBe('zh');
      const sheet = parseSheet(
        JSON.parse(
          await readFile(join(root, 'workspaces', ACCOUNT, 'sheets', SHEET_ID, 'sheet.json'), 'utf8'),
        ) as unknown,
      );
      expect(sheet.step4_asr?.asr_segments_count).toBe(2);
      expect(sheet.step4_asr?.raw_video_duration_ms).toBe(60_000);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('延迟 adapter 期间外部更新 sheet：锁内重读并保留最新字段/source_draft', async () => {
    const root = await makeRoot();
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-asr-app-'));
    let releaseAdapter: (() => void) | undefined;
    let markStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseAdapter = resolve;
    });
    const adapter: AsrAdapter = {
      id: 'cloud-whisper',
      async transcribe() {
        markStarted?.();
        await gate;
        return {
          provider: 'cloud-whisper',
          model: 'whisper-1',
          language: 'zh',
          durationMs: 60_000,
          segments: [
            { startMs: 0, endMs: 2500, text: '你好' },
            { startMs: 2500, endMs: 5000, text: '世界' },
          ],
          checksum: 'c'.repeat(64),
        };
      },
    };
    try {
      const running = runSheetAsr({
        root,
        sheetId: SHEET_ID,
        consent: true,
        adapter,
        appDir,
        cloud: { baseUrl: 'https://api.example.com/v1', apiKey: 'k' },
        now: () => new Date('2026-01-02T00:00:00Z'),
      });
      await started;
      const sheetPath = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET_ID, 'sheet.json');
      const current = parseSheet(JSON.parse(await readFile(sheetPath, 'utf8')) as unknown);
      const externallyUpdated = parseSheet({
        ...current,
        step1_brief: { ...current.step1_brief, core_story: '外部更新后的故事' },
        step4_asr: {
          ...(current.step4_asr ?? {}),
          jianying_source_draft: '草稿 02（外部更新）',
          asr_segments_file: 'asr-latest.json',
        },
      });
      await writeFile(sheetPath, JSON.stringify(externallyUpdated), 'utf8');
      releaseAdapter?.();

      const result = await running;
      expect(result.asrFile).toBe(`workspaces/${ACCOUNT}/sheets/${SHEET_ID}/asr-latest.json`);
      const finalSheet = parseSheet(JSON.parse(await readFile(sheetPath, 'utf8')) as unknown);
      expect(finalSheet.step1_brief.core_story).toBe('外部更新后的故事');
      expect(finalSheet.step4_asr?.jianying_source_draft).toBe('草稿 02（外部更新）');
      expect(finalSheet.step4_asr?.asr_segments_file).toBe('asr-latest.json');
      expect(finalSheet.step4_asr?.raw_video_duration_ms).toBe(60_000);
      expect(finalSheet.step4_asr?.asr_segments_count).toBe(2);
      const asr = parseAsr(
        JSON.parse(
          await readFile(
            join(root, 'workspaces', ACCOUNT, 'sheets', SHEET_ID, 'asr-latest.json'),
            'utf8',
          ),
        ) as unknown,
      );
      expect(asr.source_draft).toBe('草稿 02（外部更新）');
      const oldFile = await readFile(
        join(root, 'workspaces', ACCOUNT, 'sheets', SHEET_ID, 'asr.json'),
        'utf8',
      ).catch(() => undefined);
      expect(oldFile).toBeUndefined();
    } finally {
      releaseAdapter?.();
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('providers 缺失/非法与本地模式/缺配置分别拒绝', async () => {
    const root = await makeRoot();
    try {
      const adapter = fakeAdapter();
      const noConfig = await catchMdesk(
        runSheetAsr({ root, sheetId: SHEET_ID, consent: true, adapter }),
      );
      expect(noConfig.code).toBe(ASR_CONFIG);
      expect(await loadWorkspaceProviders(root)).toBeUndefined();

      const configPath = join(root, 'config', 'providers.json');
      await mkdir(join(root, 'config'), { recursive: true });
      await writeFile(configPath, '{broken', 'utf8');
      const invalid = await catchMdesk(loadWorkspaceProviders(root));
      expect(invalid.code).toBe(ASR_CONFIG);

      const localProviders = parseProviders({
        schema_version: 2,
        auth_channels: { compat: { type: 'api_key', api_key_env: 'TEST_KEY' } },
        task_routing: { deconstruct_and_writer: { primary: 'compat:model' } },
        budget_guard: { daily_api_limit_cny: 1, max_images_per_sheet: 1 },
        asr: { mode: 'local_only' },
      });
      const localError = await catchMdesk(
        runSheetAsr({
          root,
          sheetId: SHEET_ID,
          consent: true,
          providers: localProviders,
          adapter,
        }),
      );
      expect(localError.code).toBe(ASR_PROVIDER_UNAVAILABLE);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('非法 sheet_id 与缺少 workspaces 根均返回稳定错误', async () => {
    const emptyRoot = await mkdtemp(join(tmpdir(), 'mdesk-asr-empty-'));
    try {
      const invalid = await catchMdesk(
        runSheetAsr({
          root: emptyRoot,
          sheetId: 'bad-id',
          consent: true,
          adapter: fakeAdapter(),
          cloud: { baseUrl: 'https://api.example.com/v1', apiKey: 'k' },
        }),
      );
      expect(invalid.code).toBe(ASR_INPUT);
      const missing = await catchMdesk(
        runSheetAsr({
          root: emptyRoot,
          sheetId: SHEET_ID,
          consent: true,
          adapter: fakeAdapter(),
          cloud: { baseUrl: 'https://api.example.com/v1', apiKey: 'k' },
        }),
      );
      expect(missing.code).toBe(ASR_SHEET_NOT_FOUND);
    } finally {
      await rm(emptyRoot, { recursive: true, force: true });
    }
  });

  it('默认 cloud-whisper 组装：注入 fetch/audioPreparer 并写分钟账本', async () => {
    const root = await makeRoot();
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-asr-app-'));
    const providers = parseProviders({
      schema_version: 2,
      auth_channels: { compat: { type: 'api_key', api_key_env: 'OPENAI_API_KEY' } },
      task_routing: { deconstruct_and_writer: { primary: 'compat:model' } },
      budget_guard: { daily_api_limit_cny: 1, max_images_per_sheet: 1, daily_asr_minutes: 5 },
      asr: {
        mode: 'cloud_first',
        cloud: {
          base_url_env: 'OPENAI_BASE_URL',
          api_key_env: 'OPENAI_API_KEY',
          model: 'whisper-1',
        },
      },
    });
    const fetch = fakeFetch(VERBOSE);
    try {
      const result = await runSheetAsr({
        root,
        sheetId: SHEET_ID,
        consent: true,
        providers,
        appDir,
        env: { OPENAI_BASE_URL: 'https://api.example.com/v1', OPENAI_API_KEY: 'secret' },
        audioPreparer: fakePreparer(),
        fetchImpl: fetch.fetch,
        now: () => new Date('2026-01-02T00:00:00Z'),
      });
      expect(result.provider).toBe('cloud-whisper');
      expect(fetch.calls()).toBe(1);
      const ledger = JSON.parse(
        await readFile(join(appDir, 'budget', 'asr-2026-01-02.json'), 'utf8'),
      ) as { used_minutes: number };
      expect(ledger.used_minutes).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('同意缺失 / 缺 raw_video_path / 找不到 sheet 分别拒绝', async () => {
    const root = await makeRoot();
    try {
      const adapter = fakeAdapter();
      const consentError = await catchMdesk(
        runSheetAsr({
          root,
          sheetId: SHEET_ID,
          consent: false,
          adapter,
          cloud: { baseUrl: 'https://api.example.com/v1', apiKey: 'k' },
        }),
      );
      expect(consentError.code).toBe(ASR_CONSENT_REQUIRED);
      expect(adapter.calls).toBe(0);

      const noVideoRoot = await makeRoot(
        sheetData({ step4_asr: { asr_segments_file: 'asr.json' } }),
      );
      try {
        const inputError = await catchMdesk(
          runSheetAsr({
            root: noVideoRoot,
            sheetId: SHEET_ID,
            consent: true,
            adapter,
            cloud: { baseUrl: 'https://api.example.com/v1', apiKey: 'k' },
          }),
        );
        expect(inputError.code).toBe(ASR_INPUT);
      } finally {
        await rm(noVideoRoot, { recursive: true, force: true });
      }

      const missingError = await catchMdesk(
        runSheetAsr({
          root,
          sheetId: '20260101_120000_ffff',
          consent: true,
          adapter,
          cloud: { baseUrl: 'https://api.example.com/v1', apiKey: 'k' },
        }),
      );
      expect(missingError.code).toBe(ASR_SHEET_NOT_FOUND);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});


describe('sheet asr：写锁、path-guard 与自定义 adapter 预算', () => {
  function budgetProviders(limit: number) {
    return parseProviders({
      schema_version: 2,
      auth_channels: { compat: { type: 'api_key', api_key_env: 'OPENAI_API_KEY' } },
      task_routing: { deconstruct_and_writer: { primary: 'compat:model' } },
      budget_guard: { daily_api_limit_cny: 1, max_images_per_sheet: 1, daily_asr_minutes: limit },
      asr: {
        mode: 'cloud_first',
        cloud: {
          base_url_env: 'OPENAI_BASE_URL',
          api_key_env: 'OPENAI_API_KEY',
          model: 'whisper-1',
        },
      },
    });
  }

  it('自定义 adapter 也走分钟预算：第二次调用在 adapter 前拒绝', async () => {
    const root = await makeRoot();
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-asr-app-'));
    const adapter = fakeAdapter();
    const common = {
      root,
      sheetId: SHEET_ID,
      consent: true,
      providers: budgetProviders(1),
      appDir,
      cloud: { baseUrl: 'https://api.example.com/v1', apiKey: 'k' },
      now: () => new Date('2026-01-02T00:00:00Z'),
    } as const;
    try {
      const first = await runSheetAsr({ ...common, adapter });
      expect(first.segmentCount).toBe(2);
      expect(adapter.calls).toBe(1);
      const error = await catchMdesk(runSheetAsr({ ...common, adapter }));
      expect(error.code).toBe(ASR_BUDGET);
      expect(adapter.calls).toBe(1);
      const ledger = JSON.parse(
        await readFile(join(appDir, 'budget', 'asr-2026-01-02.json'), 'utf8'),
      ) as { used_minutes: number; reserved_minutes: number };
      expect(ledger).toMatchObject({ used_minutes: 1, reserved_minutes: 0 });
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('自定义 adapter 失败时回滚预留', async () => {
    const root = await makeRoot();
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-asr-app-'));
    const failing: AsrAdapter = {
      id: 'cloud-whisper',
      async transcribe() {
        throw new MdeskError('MD_ASR_REQUEST_FAILED', '模拟上传失败');
      },
    };
    try {
      const error = await catchMdesk(
        runSheetAsr({
          root,
          sheetId: SHEET_ID,
          consent: true,
          adapter: failing,
          providers: budgetProviders(1),
          appDir,
          cloud: { baseUrl: 'https://api.example.com/v1', apiKey: 'k' },
          now: () => new Date('2026-01-02T00:00:00Z'),
        }),
      );
      expect(error.code).toBe('MD_ASR_REQUEST_FAILED');
      const ledger = JSON.parse(
        await readFile(join(appDir, 'budget', 'asr-2026-01-02.json'), 'utf8'),
      ) as { used_minutes: number; reserved_minutes: number; reservations: unknown[] };
      expect(ledger).toMatchObject({ used_minutes: 0, reserved_minutes: 0 });
      expect(ledger.reservations).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('runSheetAsr 写文件时持有制片单锁，锁被占则拒绝写入', async () => {
    const root = await makeRoot();
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-asr-app-'));
    const lock = await acquireSheetLock({
      root,
      accountId: ACCOUNT,
      sheetId: SHEET_ID,
      command: 'test',
      now: () => new Date('2026-01-02T00:00:00Z'),
    });
    try {
      const error = await catchMdesk(
        runSheetAsr({
          root,
          sheetId: SHEET_ID,
          consent: true,
          adapter: fakeAdapter(),
          appDir,
          providers: budgetProviders(5),
          cloud: { baseUrl: 'https://api.example.com/v1', apiKey: 'k' },
          now: () => new Date('2026-01-02T00:00:00Z'),
        }),
      );
      expect(error.code).toBe('MD_LOCK_BUSY');
      const asrFile = await readFile(
        join(root, 'workspaces', ACCOUNT, 'sheets', SHEET_ID, 'asr.json'),
        'utf8',
      ).catch(() => undefined);
      expect(asrFile).toBeUndefined();
    } finally {
      await lock.release().catch(() => undefined);
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('workspaces 为根外 junction 时 findSheetForAsr 显式 path-guard 拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-asr-root-'));
    const external = await mkdtemp(join(tmpdir(), 'mdesk-asr-outside-'));
    try {
      await symlink(
        external,
        join(root, 'workspaces'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      const error = await catchMdesk(findSheetForAsr(root, SHEET_ID));
      expect(error.code).toBe('MD_PATH_ESCAPE');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(external, { recursive: true, force: true });
    }
  });
});

describe('sheet asr --provider deepseek：估算时间轴写入 asr.json v3', () => {
  it('deepseek 适配器 → asr.json v3 timing_mode=estimated；结果带 timingMode', async () => {
    const root = await makeRoot();
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-asr-app-'));
    try {
      const providers = parseProviders({
        schema_version: 3,
        auth_channels: {
          compat_api: { type: 'api_key', api_key_env: 'OPENAI_COMPAT_API_KEY' },
        },
        task_routing: { deconstruct_and_writer: { primary: 'compat_api:gpt-4.1' } },
        budget_guard: { daily_api_limit_cny: 10, max_images_per_sheet: 2 },
        deepseek_tools: { enabled: true, asr: { enabled: true } },
      });
      const deepseek = {
        id: 'deepseek-asr' as const,
        calls: 0,
        async transcribe() {
          deepseek.calls += 1;
          return {
            provider: 'deepseek-asr',
            model: 'deepseek-asr',
            language: 'zh',
            durationMs: 60_000,
            segments: [{ startMs: 0, endMs: 3_000, text: '三小时卖完三十份。' }],
            checksum: 'e'.repeat(64),
            timingMode: 'estimated' as const,
            timingSource: 'deepseek-asr/char-weight-v1',
            timingConfidence: 'low' as const,
            parts: [{ index: 0, offsetMs: 0, durationMs: 60_000, chars: 9, requestId: 'req_1' }],
          };
        },
      };
      const result = await runSheetAsr({
        root,
        appDir,
        sheetId: SHEET_ID,
        provider: 'deepseek',
        consent: true,
        providers,
        env: {} as NodeJS.ProcessEnv,
        adapter: deepseek,
      });
      expect(deepseek.calls).toBe(1);
      expect(result.timingMode).toBe('estimated');
      const asr = parseAsr(
        JSON.parse(
          await readFile(join(root, 'workspaces', ACCOUNT, 'sheets', SHEET_ID, 'asr.json'), 'utf8'),
        ) as unknown,
      );
      expect(asr.schema_version).toBe(3);
      expect(asr.timing_mode).toBe('estimated');
      expect(asr.timing_source).toBe('deepseek-asr/char-weight-v1');
      expect(asr.parts?.[0]?.request_id).toBe('req_1');
      expect(asr.segments[0]?.timing).toBe('estimated');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('未知 provider 明确拒绝', async () => {
    const root = await makeRoot();
    try {
      const error = await catchMdesk(
        runSheetAsr({
          root,
          sheetId: SHEET_ID,
          provider: 'bogus' as never,
          consent: true,
          env: {} as NodeJS.ProcessEnv,
        }),
      );
      expect(error.code).toBe(ASR_PROVIDER_UNAVAILABLE);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
