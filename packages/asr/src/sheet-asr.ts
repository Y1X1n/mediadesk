import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  acquireSheetLock,
  atomicWriteJson,
  parseAsr,
  parseProviders,
  parseSheet,
  resolveAppStateDir,
  resolveSheetPath,
  type Logger,
  type Providers,
} from '@mediadesk/core';
import {
  commitAsrReservation,
  estimatedAsrMinutes,
  reserveAsrBudget,
  rollbackAsrReservation,
  type AsrBudgetReservation,
} from './budget.js';
import { CloudWhisperAdapter } from './cloud-whisper.js';
import { DeepseekAsrAdapter } from './cloud-deepseek/adapter.js';
import { DeepseekToolsClient, toolsConfigFromProviders } from '@mediadesk/deepseek-tools';
import { asrError, ASR_CONFIG, ASR_CONSENT_REQUIRED, ASR_INPUT, ASR_PROVIDER_UNAVAILABLE } from './errors.js';
import { findSheetForAsr } from './sheet.js';
import type { AsrAdapter, AsrTranscription, AudioPreparer, FetchLike } from './types.js';

export interface AsrCloudOverride {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  maxUploadMb?: number;
}

export interface RunSheetAsrOptions {
  root: string;
  sheetId: string;
  /** cloud=云端 Whisper（精确时间戳）；deepseek=DeepSeek ASR（估算时间轴）。 */
  provider?: 'cloud' | 'deepseek';
  consent: boolean;
  providers?: Providers;
  providersPath?: string;
  env?: NodeJS.ProcessEnv;
  appDir?: string;
  fetchImpl?: FetchLike;
  audioPreparer?: AudioPreparer;
  adapter?: AsrAdapter;
  logger?: Logger;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  cloud?: AsrCloudOverride;
}

/** DeepSeek 工具客户端：key 只从环境变量读取；未启用/缺 key 时由客户端给出稳定错误码。 */
function buildDeepseekClient(
  providers: Providers | undefined,
  env: NodeJS.ProcessEnv,
  fetchImpl: FetchLike | undefined,
): DeepseekToolsClient {
  const tools = providers?.deepseek_tools;
  const config = toolsConfigFromProviders(
    {
      enabled: tools?.enabled === true,
      base_url: tools?.base_url ?? 'https://api.deepseek.com',
      api_key_env: tools?.api_key_env ?? 'DEEPSEEK_API_KEY',
      timeout_ms: tools?.timeout_ms ?? 120_000,
    },
    env,
  );
  return new DeepseekToolsClient({
    config,
    env,
    ...(fetchImpl === undefined ? {} : { fetchImpl }),
    maxRetries: 0,
  });
}

export interface RunSheetAsrResult {
  sheetId: string;
  accountId: string;
  asrFile: string;
  segmentCount: number;
  durationMs: number;
  provider: string;
  model: string;
  language: string;
  /** exact=云端 Whisper/剪映字幕；estimated=DeepSeek ASR（无时间戳，字符权重估算）。 */
  timingMode: 'exact' | 'estimated';
}

/** 读取工作区配置；不存在时返回 undefined，交给调用方给出 ASR 配置错误。 */
export async function loadWorkspaceProviders(
  root: string,
  env: NodeJS.ProcessEnv = process.env,
  providersPath?: string,
): Promise<Providers | undefined> {
  const path = providersPath ?? env['MEDIADESK_PROVIDERS'] ?? join(root, 'config', 'providers.json');
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw asrError(ASR_CONFIG, 'providers.json 不可读', {
      cause: error,
      remediation: '检查 config/providers.json 权限',
    });
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch (error) {
    throw asrError(ASR_CONFIG, 'providers.json 不是合法 JSON', {
      cause: error,
      remediation: '修正 config/providers.json 后重试',
    });
  }
  return parseProviders(raw);
}

function resolveCloudOptions(
  providers: Providers | undefined,
  env: NodeJS.ProcessEnv,
  override: AsrCloudOverride | undefined,
): {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number | undefined;
  maxUploadMb: number | undefined;
  dailyLimitMinutes: number;
} {
  const cloud = providers?.asr?.cloud;
  const baseUrl = override?.baseUrl ?? (cloud === undefined ? undefined : env[cloud.base_url_env]);
  const apiKey = override?.apiKey ?? (cloud === undefined ? undefined : env[cloud.api_key_env]);
  if (baseUrl === undefined || baseUrl.trim().length === 0) {
    throw asrError(ASR_CONFIG, '未配置云 ASR base_url', {
      remediation: '在 providers.json asr.cloud.base_url_env 指向的环境变量中提供端点',
      details: { field: 'asr.cloud.base_url_env' },
    });
  }
  if (apiKey === undefined || apiKey.trim().length === 0) {
    throw asrError(ASR_CONFIG, '未配置云 ASR api_key', {
      remediation: '在 providers.json asr.cloud.api_key_env 指向的环境变量中提供密钥',
      details: { field: 'asr.cloud.api_key_env' },
    });
  }
  return {
    baseUrl,
    apiKey,
    model: override?.model ?? cloud?.model ?? 'whisper-1',
    timeoutMs: override?.timeoutMs ?? cloud?.timeout_ms,
    maxUploadMb: override?.maxUploadMb ?? cloud?.max_upload_mb,
    dailyLimitMinutes: providers?.budget_guard.daily_asr_minutes ?? 120,
  };
}

/**
 * CLI/服务层入口：查找制片单、调用云 ASR、写 asr.json v2 并回填 step4_asr 元数据。
 * 上传前强制 consent；路径全部经 core guard。
 */
export async function runSheetAsr(options: RunSheetAsrOptions): Promise<RunSheetAsrResult> {
  if (options.provider !== undefined && options.provider !== 'cloud' && options.provider !== 'deepseek') {
    throw asrError(ASR_PROVIDER_UNAVAILABLE, '未知 ASR 通道', {
      remediation: '使用 --provider cloud（云端 Whisper）或 --provider deepseek（DeepSeek ASR，估算时间轴）',
      details: { provider: options.provider },
    });
  }
  if (options.consent !== true) {
    throw asrError(ASR_CONSENT_REQUIRED, '云 ASR 上传前必须显式同意', {
      remediation: '确认云上传后使用 --consent 重试',
      details: { reason: 'consent_missing' },
    });
  }
  const env = options.env ?? process.env;
  const sheetRef = await findSheetForAsr(options.root, options.sheetId);
  const rawVideoPath = sheetRef.sheet.step4_asr?.raw_video_path;
  if (rawVideoPath === undefined || rawVideoPath === null) {
    throw asrError(ASR_INPUT, '制片单缺少 step4_asr.raw_video_path', {
      remediation: '先在 Step 4 导入原片或填写 media/ 下的相对路径',
      details: { field: 'step4_asr.raw_video_path' },
    });
  }
  const absoluteVideoPath = resolveSheetPath(
    options.root,
    sheetRef.accountId,
    sheetRef.sheet.sheet_id,
    rawVideoPath,
    'raw_video',
  );
  const providers = options.providers ?? (await loadWorkspaceProviders(options.root, env, options.providersPath));
  if (providers?.asr?.mode === 'local_only') {
    throw asrError(ASR_PROVIDER_UNAVAILABLE, 'providers.json 已强制本地 ASR', {
      remediation: '本地 faster-whisper 已取消；将 asr.mode 改为 cloud_first/cloud_only（云端 Whisper 或 DeepSeek ASR）',
      details: { mode: providers.asr.mode },
    });
  }
  const deepseekProvider = options.provider === 'deepseek';
  const cloud = deepseekProvider
    ? { baseUrl: '', apiKey: '', model: 'deepseek-asr', timeoutMs: undefined, maxUploadMb: undefined, dailyLimitMinutes: providers?.budget_guard.daily_asr_minutes ?? 120 }
    : resolveCloudOptions(providers, env, options.cloud);
  const appDir = options.appDir ?? resolveAppStateDir({ env });
  const budgetOptions = {
    appDir,
    dailyLimitMinutes: cloud.dailyLimitMinutes,
    ...(options.now === undefined ? {} : { now: options.now }),
  };
  const audioPreparer = options.audioPreparer;
  const adapter =
    options.adapter ??
    (deepseekProvider
      ? new DeepseekAsrAdapter({
          consent: true,
          client: buildDeepseekClient(providers, env, options.fetchImpl),
          ...(env['MEDIADESK_FFMPEG_PATH'] === undefined
            ? {}
            : { ffmpegPath: env['MEDIADESK_FFMPEG_PATH'] }),
          ...(env['MEDIADESK_FFPROBE_PATH'] === undefined
            ? {}
            : { ffprobePath: env['MEDIADESK_FFPROBE_PATH'] }),
          ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
          ...(providers?.deepseek_tools?.timeout_ms === undefined
            ? {}
            : { timeoutMs: providers.deepseek_tools.timeout_ms }),
          ...(providers?.deepseek_tools?.asr.max_upload_mb === undefined
            ? {}
            : { maxBytes: providers.deepseek_tools.asr.max_upload_mb * 1024 * 1024 }),
          ...(providers?.deepseek_tools?.asr.max_seconds === undefined
            ? {}
            : { maxSeconds: providers.deepseek_tools.asr.max_seconds }),
          ...(providers?.deepseek_tools?.asr.slice_seconds === undefined
            ? {}
            : { sliceSeconds: providers.deepseek_tools.asr.slice_seconds }),
          ...(providers?.deepseek_tools?.asr.overlap_ms === undefined
            ? {}
            : { overlapMs: providers.deepseek_tools.asr.overlap_ms }),
          ...(providers?.deepseek_tools?.asr.retry === undefined
            ? {}
            : { maxRetries: providers.deepseek_tools.asr.retry }),
          budget: budgetOptions,
        })
      : new CloudWhisperAdapter({
      consent: true,
      baseUrl: cloud.baseUrl,
      apiKey: cloud.apiKey,
      model: cloud.model,
      ...(cloud.timeoutMs === undefined ? {} : { timeoutMs: cloud.timeoutMs }),
      ...(cloud.maxUploadMb === undefined ? {} : { maxUploadMb: cloud.maxUploadMb }),
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
      ...(audioPreparer === undefined ? {} : { audioPreparer }),
      ...(env['MEDIADESK_FFMPEG_PATH'] === undefined
        ? {}
        : { ffmpegPath: env['MEDIADESK_FFMPEG_PATH'] }),
      ...(env['MEDIADESK_FFPROBE_PATH'] === undefined
        ? {}
        : { ffprobePath: env['MEDIADESK_FFPROBE_PATH'] }),
      ...(options.logger === undefined ? {} : { logger: options.logger }),
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
      budget: budgetOptions,
    }));
  // 自定义 adapter 不经过 CloudWhisperAdapter 内部预算，仍需在调用前预留、
  // 成功后结算、失败回滚，保证所有云端路径共用同一分钟账本。
  let customReservation: AsrBudgetReservation | undefined;
  let customCommitted = false;
  let transcription: AsrTranscription;
  try {
    if (options.adapter !== undefined) {
      customReservation = await reserveAsrBudget(budgetOptions, 1);
    }
    transcription = await adapter.transcribe({
      audioPath: absoluteVideoPath,
      language: 'zh',
      model: cloud.model,
    });
    if (customReservation !== undefined) {
      await commitAsrReservation(budgetOptions, customReservation, {
        provider: transcription.provider,
        model: transcription.model,
        minutes: estimatedAsrMinutes(transcription.durationMs),
        durationMs: transcription.durationMs,
        bytes: 0,
        checksum: transcription.checksum ?? '',
      });
      customCommitted = true;
    }
  } finally {
    if (customReservation !== undefined && !customCommitted) {
      await rollbackAsrReservation(budgetOptions, customReservation).catch(() => undefined);
    }
  }
  // 转录期间外部可能更新 sheet；写回前必须持锁重读最新 sheet.json，
  // 基于最新 step4_asr 合并，避免覆盖其他字段或使用旧 source_draft。
  const lock = await acquireSheetLock({
    root: options.root,
    accountId: sheetRef.accountId,
    sheetId: sheetRef.sheet.sheet_id,
    command: 'sheet asr',
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  let asrRelativeFile: string;
  let asrSegmentCount: number;
  try {
    const latestSheet = parseSheet(
      JSON.parse(await readFile(sheetRef.sheetPath, 'utf8')) as unknown,
    );
    asrRelativeFile = latestSheet.step4_asr?.asr_segments_file ?? 'asr.json';
    const asrPath = resolveSheetPath(
      options.root,
      sheetRef.accountId,
      sheetRef.sheet.sheet_id,
      asrRelativeFile,
      'asr_segments_file',
    );
    const deepseek = transcription.provider === 'deepseek-asr';
    const deepseekTiming = deepseek
      ? (transcription as import('./cloud-deepseek/adapter.js').DeepseekAsrResult)
      : undefined;
    const asrData = {
      schema_version: (deepseek ? 3 : 2) as 2 | 3,
      sheet_id: latestSheet.sheet_id,
      account_id: latestSheet.account_id,
      duration_ms: transcription.durationMs,
      segments: transcription.segments.map((segment) => ({
        start_ms: segment.startMs,
        end_ms: segment.endMs,
        text: segment.text,
        ...(deepseek ? { timing: 'estimated' as const } : {}),
      })),
      ...(latestSheet.step4_asr?.jianying_source_draft === undefined ||
      latestSheet.step4_asr.jianying_source_draft === null
        ? {}
        : { source_draft: latestSheet.step4_asr.jianying_source_draft }),
      provider: transcription.provider,
      model: transcription.model,
      language: transcription.language,
      ...(transcription.costEstimateCny === undefined
        ? {}
        : { cost_estimate_cny: transcription.costEstimateCny }),
      ...(transcription.checksum === undefined ? {} : { checksum: transcription.checksum }),
      ...(deepseekTiming === undefined
        ? {}
        : {
            timing_mode: deepseekTiming.timingMode,
            timing_source: deepseekTiming.timingSource,
            timing_confidence: deepseekTiming.timingConfidence,
            parts: deepseekTiming.parts.map((part) => ({
              index: part.index,
              offset_ms: part.offsetMs,
              duration_ms: part.durationMs,
              chars: part.chars,
              ...(part.requestId === undefined ? {} : { request_id: part.requestId }),
            })),
            ...(deepseekTiming.mergeWarning === undefined
              ? {}
              : { merge_warning: deepseekTiming.mergeWarning }),
          }),
    };
    const asr = parseAsr(asrData);
    asrSegmentCount = asr.segments.length;
    await mkdir(dirname(asrPath), { recursive: true });
    await atomicWriteJson(asrPath, asr);
    const now = options.now?.() ?? new Date();
    const updatedSheet = parseSheet({
      ...latestSheet,
      updated_at: now.toISOString(),
      step4_asr: {
        ...(latestSheet.step4_asr ?? {}),
        raw_video_duration_ms: transcription.durationMs,
        asr_segments_file: asrRelativeFile,
        asr_segments_count: asr.segments.length,
      },
    });
    await atomicWriteJson(sheetRef.sheetPath, updatedSheet);
  } finally {
    await lock.release().catch(() => undefined);
  }

  return {
    sheetId: sheetRef.sheet.sheet_id,
    accountId: sheetRef.accountId,
    asrFile: `${sheetRef.sheetRelativeDir}/${asrRelativeFile}`,
    segmentCount: asrSegmentCount,
    durationMs: transcription.durationMs,
    provider: transcription.provider,
    model: transcription.model,
    language: transcription.language,
    timingMode:
      transcription.provider === 'deepseek-asr'
        ? ((transcription as import('./cloud-deepseek/adapter.js').DeepseekAsrResult).timingMode)
        : 'exact',
  };
}
