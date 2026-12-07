import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  MdeskError,
  atomicWriteFile,
  atomicWriteJson,
  isAccountId,
  isSheetId,
  loadDeaiBlacklist,
  parseAsr,
  parseHandbook,
  parseSheet,
  resolveAccountPath,
  resolveSheetPath,
  resolveWorkspacePath,
  type DeconstructReport,
  parseDeconstructReport,
  DECONSTRUCT_PARAMS_VERSION,
  type AuthorizedComment,
} from '@mediadesk/core';
import {
  deconstructError,
  DECONSTRUCT_ENGINE_FAILED,
  DECONSTRUCT_INVALID,
  DECONSTRUCT_REPORT_INVALID,
  DECONSTRUCT_SOURCE_UNAVAILABLE,
} from './errors.js';
import { buildAnalysisPrompt } from './prompt.js';
import {
  buildDeconstructVariants,
  scoreDeconstructReport,
  type DeconstructVariantFailure,
} from './variants.js';
import type {
  DeconstructEngine,
  DeconstructOptions,
  DeconstructResult,
  DeconstructSegment,
  DeconstructSource,
} from './types.js';

export const DECONSTRUCT_REPORT_FILE = 'deconstruct_report.json';
/** 与 #38 默认成本表 tasks.deconstruct 一致；调用方可注入覆盖。 */
export const DECONSTRUCT_DEFAULT_CREDIT_UNITS = 2;
export const DECONSTRUCT_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SEGMENTS = 5000;
const MAX_SOURCE_CHARS = 200_000;

function assertIds(accountId: string, sheetId: string): void {
  if (!isAccountId(accountId)) {
    throw deconstructError(DECONSTRUCT_INVALID, 'account_id 非法', {
      details: { field: 'account_id' },
    });
  }
  if (!isSheetId(sheetId)) {
    throw deconstructError(DECONSTRUCT_INVALID, 'sheet_id 非法', {
      details: { field: 'sheet_id' },
    });
  }
}

/** 只接受 official_api/user_export 且 authorized=true；其他来源直接拒绝。 */
export function assertAuthorizedComments(values: readonly unknown[] | undefined): AuthorizedComment[] {
  if (values === undefined || values.length === 0) {
    return [];
  }
  if (values.length > 50) {
    throw deconstructError(DECONSTRUCT_INVALID, '评论数量超过上限（50）', {
      details: { field: 'comments' },
    });
  }
  return values.map((value, index) => {
    const record = value as Record<string, unknown> | null;
    if (
      typeof record !== 'object' ||
      record === null ||
      typeof record['id'] !== 'string' ||
      typeof record['text'] !== 'string' ||
      record['text'].trim().length === 0 ||
      (record['source'] !== 'official_api' && record['source'] !== 'user_export') ||
      record['authorized'] !== true
    ) {
      throw deconstructError(DECONSTRUCT_INVALID, '评论未授权或格式非法', {
        remediation: '仅融合 official_api/user_export 且 authorized=true 的评论',
        details: { index },
      });
    }
    return {
      id: record['id'] as string,
      text: (record['text'] as string).trim(),
      source: record['source'] as 'official_api' | 'user_export',
      authorized: true,
    };
  });
}

function sourceHashOf(segments: readonly DeconstructSegment[], durationMs: number): string {
  const canonical = segments
    .map((segment) => `${segment.start_ms}-${segment.end_ms}:${segment.text.trim()}`)
    .join('\n');
  return createHash('sha256').update(`${canonical}\n${durationMs}`).digest('hex');
}

function normalizeSegments(segments: readonly DeconstructSegment[]): DeconstructSegment[] {
  if (segments.length === 0) {
    throw deconstructError(DECONSTRUCT_INVALID, '逐字稿为空', {
      remediation: '提供包含语音的授权音视频或非空 asr.json',
      details: { field: 'segments' },
    });
  }
  if (segments.length > MAX_SEGMENTS) {
    throw deconstructError(DECONSTRUCT_INVALID, '逐字稿分段过多', {
      details: { field: 'segments', max: MAX_SEGMENTS },
    });
  }
  let previousEnd = 0;
  const normalized = segments.map((segment, index) => {
    if (
      !Number.isInteger(segment.start_ms) ||
      !Number.isInteger(segment.end_ms) ||
      segment.start_ms < 0 ||
      segment.end_ms <= segment.start_ms
    ) {
      throw deconstructError(DECONSTRUCT_INVALID, 'ASR 时间戳非法', {
        details: { index },
      });
    }
    if (index > 0 && segment.start_ms < previousEnd) {
      throw deconstructError(DECONSTRUCT_INVALID, 'ASR 时间段重叠或未升序', {
        details: { index },
      });
    }
    const text = segment.text.trim();
    if (text.length === 0) {
      throw deconstructError(DECONSTRUCT_INVALID, '逐字稿分段文本为空', {
        details: { index },
      });
    }
    previousEnd = segment.end_ms;
    return { start_ms: segment.start_ms, end_ms: segment.end_ms, text };
  });
  const totalChars = normalized.reduce((sum, segment) => sum + Array.from(segment.text).length, 0);
  if (totalChars > MAX_SOURCE_CHARS) {
    throw deconstructError(DECONSTRUCT_INVALID, '逐字稿超过长度上限', {
      details: { chars: totalChars, max: MAX_SOURCE_CHARS },
    });
  }
  return normalized;
}

/** 读取 sheet.step4_asr.asr_segments_file 对应的 asr.json（路径经 core guard）。 */
export async function loadSourceFromSheet(
  options: Pick<DeconstructOptions, 'root' | 'accountId' | 'sheetId' | 'comments'>,
): Promise<DeconstructSource> {
  assertIds(options.accountId, options.sheetId);
  const sheetPath = resolveAccountPath(
    options.root,
    options.accountId,
    `sheets/${options.sheetId}/sheet.json`,
    'sheet',
  );
  const sheet = parseSheet(JSON.parse(await readFile(sheetPath, 'utf8')) as unknown);
  if (sheet.sheet_id !== options.sheetId || sheet.account_id !== options.accountId) {
    throw deconstructError(DECONSTRUCT_INVALID, 'sheet_id/account_id 与目录不一致', {
      details: { sheet_id: options.sheetId, account_id: options.accountId },
    });
  }
  const relative = sheet.step4_asr?.asr_segments_file;
  if (relative === undefined) {
    throw deconstructError(DECONSTRUCT_SOURCE_UNAVAILABLE, '制片单缺少 asr.json', {
      remediation: '先运行 mdesk sheet asr 生成逐字稿，或通过 --source 提供授权导出',
      details: { sheet_id: options.sheetId },
    });
  }
  const asrPath = resolveSheetPath(options.root, options.accountId, options.sheetId, relative, 'asr_segments_file');
  let asr;
  try {
    asr = parseAsr(JSON.parse(await readFile(asrPath, 'utf8')) as unknown);
  } catch (error) {
    throw deconstructError(DECONSTRUCT_INVALID, 'asr.json 非法', {
      cause: error,
      details: { path: relative },
    });
  }
  const segments = normalizeSegments(
    asr.segments.map((segment) => ({
      start_ms: segment.start_ms,
      end_ms: segment.end_ms,
      text: segment.text,
    })),
  );
  return {
    kind: 'asr_json',
    accountId: options.accountId,
    sheetId: options.sheetId,
    segments,
    durationMs: asr.duration_ms,
    timingMode: asr.timing_mode ?? 'exact',
    sourceHash: sourceHashOf(segments, asr.duration_ms),
    comments: assertAuthorizedComments(options.comments),
  };
}

/** 由调用方（CLI/工具）显式提供授权导出段；仍校验账号/时间戳/评论授权。 */
export function buildProvidedSource(
  input: {
    accountId: string;
    sheetId: string;
    segments: readonly DeconstructSegment[];
    durationMs: number;
    comments?: readonly unknown[];
    kind?: 'local_file' | 'authorized_export';
    timingMode?: 'exact' | 'estimated';
  },
): DeconstructSource {
  assertIds(input.accountId, input.sheetId);
  if (!Number.isInteger(input.durationMs) || input.durationMs < 1) {
    throw deconstructError(DECONSTRUCT_INVALID, 'duration_ms 非法', {
      details: { field: 'duration_ms' },
    });
  }
  const segments = normalizeSegments(input.segments);
  const last = segments.at(-1) as DeconstructSegment;
  if (last.end_ms > input.durationMs) {
    throw deconstructError(DECONSTRUCT_INVALID, '逐字稿超出 duration', {
      details: { duration_ms: input.durationMs, last_end_ms: last.end_ms },
    });
  }
  return {
    kind: input.kind ?? 'authorized_export',
    accountId: input.accountId,
    sheetId: input.sheetId,
    segments,
    durationMs: input.durationMs,
    timingMode: input.timingMode ?? 'exact',
    sourceHash: sourceHashOf(segments, input.durationMs),
    comments: assertAuthorizedComments(input.comments),
  };
}

export function cacheKey(input: {
  accountId: string;
  sheetId: string;
  sourceHash: string;
  commentsHash?: string;
  /** 时间轴来源参与缓存键：exact/estimated 不共用报告（标注不同）。 */
  timingMode?: 'exact' | 'estimated';
}): string {
  return createHash('sha256')
    .update(
      `deconstruct\n${input.accountId}\n${input.sheetId}\n${input.sourceHash}\n${input.commentsHash ?? ''}\n${input.timingMode ?? 'exact'}\n${DECONSTRUCT_PARAMS_VERSION}`,
    )
    .digest('hex');
}

/** 授权评论内容哈希：并入缓存键，避免换评论仍命中旧痛点。 */
export function commentsHashOf(comments: readonly AuthorizedComment[]): string {
  const normalized = comments
    .map((comment) => `${comment.id}\u0000${comment.text}`)
    .sort()
    .join('\u0001');
  return createHash('sha256').update(normalized).digest('hex');
}

/** 事实红线：钩子/引用必须来自逐字稿，禁止编造。归一空白与常见标点后做子串判定。 */
export function assertQuotesFromTranscript(
  analysis: {
    hook: { text: string };
    structure: Array<{ quote: string }>;
    emotion_turns: Array<{ quote: string }>;
  },
  transcriptText: string,
): void {
  const normalize = (value: string): string =>
    value.replace(/[\s，。！？；：、,.!?;:…—–\-“”‘’（）()【】《》「」『』〈〉·~～"'`]/g, '');
  const haystack = normalize(transcriptText);
  const check = (quote: string, field: string): void => {
    const needle = normalize(quote);
    if (needle.length === 0 || !haystack.includes(needle)) {
      throw deconstructError(DECONSTRUCT_ENGINE_FAILED, '钩子/引用与逐字稿不一致（疑似编造）', {
        remediation: '钩子与引用必须逐字取自原片逐字稿，不得改写或编造',
        details: { field },
      });
    }
  };
  check(analysis.hook.text, 'hook');
  analysis.structure.forEach((node, index) => check(node.quote, `structure[${index}].quote`));
  analysis.emotion_turns.forEach((turn, index) => check(turn.quote, `emotion_turns[${index}].quote`));
}

function assertAnalysisTimestamps(
  analysis: {
    hook: { start_ms: number; end_ms: number };
    structure: Array<{ start_ms: number; end_ms: number }>;
    emotion_turns: Array<{ at_ms: number }>;
  },
  durationMs: number,
): void {
  const within = (value: number): boolean => value >= 0 && value <= durationMs;
  if (!within(analysis.hook.start_ms) || !within(analysis.hook.end_ms) || analysis.hook.end_ms <= analysis.hook.start_ms) {
    throw deconstructError(DECONSTRUCT_ENGINE_FAILED, '钩子时间戳越界', {
      details: { duration_ms: durationMs },
    });
  }
  for (const node of analysis.structure) {
    if (!within(node.start_ms) || !within(node.end_ms) || node.end_ms <= node.start_ms) {
      throw deconstructError(DECONSTRUCT_ENGINE_FAILED, '结构节点时间戳越界', {
        details: { duration_ms: durationMs },
      });
    }
  }
  for (const turn of analysis.emotion_turns) {
    if (!within(turn.at_ms)) {
      throw deconstructError(DECONSTRUCT_ENGINE_FAILED, '情绪拐点时间越界', {
        details: { duration_ms: durationMs },
      });
    }
  }
}

/** 评论痛点只从授权评论统计；无评论返回空数组，不编造。 */
export function painPointsFromComments(
  comments: readonly AuthorizedComment[],
): Array<{ text: string; count: number; comment_ids: string[] }> {
  if (comments.length === 0) {
    return [];
  }
  const byText = new Map<string, string[]>();
  for (const comment of comments) {
    const key = comment.text.length > 80 ? comment.text.slice(0, 80) : comment.text;
    const ids = byText.get(key) ?? [];
    ids.push(comment.id);
    byText.set(key, ids);
  }
  return [...byText.entries()]
    .sort((left, right) => right[1].length - left[1].length)
    .slice(0, 20)
    .map(([text, ids]) => ({ text, count: ids.length, comment_ids: ids }));
}

export function reportPath(root: string, accountId: string, sheetId: string): string {
  return resolveSheetPath(root, accountId, sheetId, DECONSTRUCT_REPORT_FILE, 'deconstruct_report');
}

/** 3 版产物：variants/<id>_<style>.md + .json（复用 #18 目录约定）。 */
export async function writeVariantArtifacts(
  root: string,
  accountId: string,
  sheetId: string,
  variants: NonNullable<DeconstructReport['variants']>,
): Promise<string[]> {
  if (variants.length === 0) {
    return [];
  }
  const dir = resolveSheetPath(root, accountId, sheetId, 'variants', 'variants');
  await mkdir(dir, { recursive: true });
  const paths: string[] = [];
  for (const variant of variants) {
    const base = `${variant.variant_id}_${variant.style}`;
    const markdown = [
      `# ${variant.title}`,
      '',
      '## Hook',
      '',
      variant.hook,
      '',
      variant.body_markdown.trim(),
      '',
      '## CTA',
      '',
      variant.cta,
      '',
    ].join(String.fromCharCode(10));
    await atomicWriteFile(
      resolveSheetPath(root, accountId, sheetId, `variants/${base}.md`, 'variant_markdown'),
      markdown,
    );
    await atomicWriteJson(
      resolveSheetPath(root, accountId, sheetId, `variants/${base}.json`, 'variant_json'),
      variant,
    );
    paths.push(`variants/${base}.md`);
  }
  return paths;
}

/**
 * 拆解：源 → 引擎分析 → 授权评论痛点 → 3 版新稿 + 评分 → 写报告（不写 sheet）。
 * 失败回滚积分、不覆盖旧报告；缓存命中免扣（7 天）。
 */
export async function deconstruct(options: DeconstructOptions): Promise<DeconstructResult> {
  const now = options.now ?? (() => new Date());
  const source = options.source ?? (await loadSourceFromSheet(options));
  if (source.accountId !== options.accountId || source.sheetId !== options.sheetId) {
    throw deconstructError(DECONSTRUCT_INVALID, '源账号/制片单与目标不一致', {
      details: {
        source_account_id: source.accountId,
        source_sheet_id: source.sheetId,
      },
    });
  }
  const comments = options.comments === undefined ? source.comments : assertAuthorizedComments(options.comments);
  const transcriptText = source.segments.map((segment) => segment.text).join('');
  const key = cacheKey({
    accountId: source.accountId,
    sheetId: source.sheetId,
    sourceHash: source.sourceHash,
    commentsHash: commentsHashOf(comments),
    timingMode: source.timingMode ?? 'exact',
  });
  if (options.cache !== undefined) {
    const cached = await options.cache.get(key);
    if (cached !== undefined) {
      let report: DeconstructReport;
      try {
        report = parseDeconstructReport({ ...(cached as Record<string, unknown>), cache_hit: true });
      } catch (error) {
        throw deconstructError(DECONSTRUCT_REPORT_INVALID, '缓存报告非法', { cause: error });
      }
      // 命中只返回，不落盘：避免 A→B→A 时用旧缓存覆盖磁盘上更新的报告与变体。
      const cachedTarget = reportPath(options.root, source.accountId, source.sheetId);
      return { reportPath: cachedTarget, report };
    }
  }

  const systemPrompt = options.systemPrompt ?? buildAnalysisPrompt();
  const creditUnits = options.creditUnits ?? DECONSTRUCT_DEFAULT_CREDIT_UNITS;
  const runNonce = randomBytes(4).toString('hex');
  const reservation =
    options.credits === undefined
      ? undefined
      : await options.credits.reserve({
          // 每次 run 唯一 nonce：失败重试与缓存过期重生成都真实扣费；同 run 内幂等不变。
          taskId: `deconstruct_${source.accountId}_${source.sheetId}_${key.slice(0, 12)}_${runNonce}`,
          units: creditUnits,
        });
  const target = reportPath(options.root, source.accountId, source.sheetId);
  const previousReport = await readFile(target, 'utf8').catch(() => undefined);
  const previousVariants: Array<{ path: string; content: string | undefined }> = [];
  let committed = false;
  try {
    let analysis;
    try {
      analysis = await options.engine.analyze({
        accountId: source.accountId,
        sheetId: source.sheetId,
        transcript: { segments: source.segments, text: transcriptText },
        comments,
        systemPrompt,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      });
    } catch (error) {
      if (error instanceof MdeskError) {
        throw error;
      }
      throw deconstructError(DECONSTRUCT_ENGINE_FAILED, '拆解分析失败', {
        cause: error,
        remediation: '检查模型/通道后重试',
      });
    }
    assertAnalysisTimestamps(analysis, source.durationMs);
    assertQuotesFromTranscript(analysis, transcriptText);

    const segments = source.segments.map((segment) => ({
      start_ms: segment.start_ms,
      end_ms: segment.end_ms,
      text: segment.text,
      chars: Array.from(segment.text).length,
    }));
    const timingMode = source.timingMode ?? 'exact';
    const estimated = timingMode === 'estimated';
    // 估算时间轴：镜头建议（结构节点）显式标注 estimated，禁止当作精确切分。
    const structure = estimated
      ? analysis.structure.map((node) => ({ ...node, estimated: true }))
      : analysis.structure;
    const baseReport = parseDeconstructReport({
      schema_version: 1,
      account_id: source.accountId,
      sheet_id: source.sheetId,
      source_kind: source.kind,
      source_hash: source.sourceHash,
      duration_ms: source.durationMs,
      timing_mode: timingMode,
      transcript: {
        segments,
        chars: Array.from(transcriptText).length,
        text: transcriptText,
      },
      hook: analysis.hook,
      structure,
      emotion_turns: analysis.emotion_turns,
      conversion: analysis.conversion,
      comments_used: comments.length,
      pain_points: painPointsFromComments(comments),
      reuse_suggestions: analysis.reuse_suggestions,
      disclaimer:
        '拆解结果基于授权输入与本地模型，仅供创作参考；不承诺平台审核或流量。',
      cache_hit: false,
      created_at: now().toISOString(),
    });

    let variants: NonNullable<DeconstructReport['variants']> = [];
    let variantFailures: DeconstructVariantFailure[] = [];
    if (options.variantEngine !== undefined) {
      const blacklist = options.deaiBlacklist ?? (await loadDeaiBlacklist());
      const handbook = parseHandbook(
        JSON.parse(
          await readFile(
            resolveAccountPath(options.root, source.accountId, 'handbook.json', 'handbook'),
            'utf8',
          ),
        ) as unknown,
      );
      const result = await buildDeconstructVariants({
        report: baseReport,
        engine: options.variantEngine,
        persona: {
          role: handbook.persona.role,
          targetAudience: handbook.persona.target_audience,
        },
        ...(options.variantStyles === undefined ? {} : { styles: options.variantStyles }),
        deai: {
          blacklist,
          catchphrases: handbook.persona.catchphrases ?? [],
          systemPrompt: '去 AI 味：保留事实与数字，改得更口语、更短句。',
        },
        ...(options.variantMaxRetries === undefined
          ? {}
          : { maxRetries: options.variantMaxRetries }),
        now,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      });
      variants = result.variants;
      variantFailures = result.failures;
      if (variants.length === 0) {
        throw deconstructError(DECONSTRUCT_ENGINE_FAILED, '3 版新稿全部生成失败', {
          remediation: '检查模型/通道后重试',
          details: { failures: variantFailures },
        });
      }
    }

    const report = parseDeconstructReport({
      ...baseReport,
      ...(variants.length === 0 ? {} : { variants }),
      ...(variantFailures.length === 0
        ? {}
        : {
            variant_failures: variantFailures.map((failure) => ({
              variant_id: failure.variantId,
              style: failure.style,
              code: failure.code,
              message: failure.message,
            })),
          }),
      score: scoreDeconstructReport(baseReport),
      cache_expires_at: new Date(now().getTime() + DECONSTRUCT_CACHE_TTL_MS).toISOString(),
    });

    await mkdir(dirname(target), { recursive: true });
    // 先写 variants（可回滚），再原子写报告；失败时还原旧报告与旧变体。
    if (variants.length > 0) {
      const dir = resolveSheetPath(
        options.root,
        source.accountId,
        source.sheetId,
        'variants',
        'variants',
      );
      await mkdir(dir, { recursive: true });
      for (const variant of variants) {
        for (const ext of ['md', 'json'] as const) {
          const absolute = resolveSheetPath(
            options.root,
            source.accountId,
            source.sheetId,
            `variants/${variant.variant_id}_${variant.style}.${ext}`,
            'variant',
          );
          previousVariants.push({
            path: absolute,
            content: await readFile(absolute, 'utf8').catch(() => undefined),
          });
        }
      }
      await writeVariantArtifacts(options.root, source.accountId, source.sheetId, variants);
    }
    await atomicWriteJson(target, report);
    if (options.cache !== undefined) {
      await options.cache.set(key, { ...report, cache_hit: false });
    }
    if (options.credits !== undefined && reservation !== undefined) {
      await options.credits.commit(reservation);
      committed = true;
    }
    return { reportPath: target, report };
  } catch (error) {
    // 还原旧报告与变体：失败绝不覆盖旧产物。
    if (previousReport === undefined) {
      await rm(target, { force: true }).catch(() => undefined);
    } else {
      await atomicWriteFile(target, previousReport).catch(() => undefined);
    }
    for (const backup of previousVariants) {
      if (backup.content === undefined) {
        await rm(backup.path, { force: true }).catch(() => undefined);
      } else {
        await atomicWriteFile(backup.path, backup.content).catch(() => undefined);
      }
    }
    throw error;
  } finally {
    if (!committed && options.credits !== undefined && reservation !== undefined) {
      await options.credits.rollback(reservation).catch(() => undefined);
    }
  }
}

/** 读取已有报告（UI/CLI）；缺失/损坏统一 MD_DECONSTRUCT_REPORT_INVALID。 */
export async function readDeconstructReport(
  root: string,
  accountId: string,
  sheetId: string,
): Promise<DeconstructReport> {
  assertIds(accountId, sheetId);
  const target = reportPath(root, accountId, sheetId);
  const raw = await readFile(target, 'utf8').catch((error: unknown) => {
    throw deconstructError(DECONSTRUCT_REPORT_INVALID, 'deconstruct_report 不存在或不可读', {
      cause: error,
      remediation: '先运行 mdesk sheet deconstruct 生成报告',
      details: { field: 'deconstruct_report' },
    });
  });
  try {
    return parseDeconstructReport(JSON.parse(raw) as unknown);
  } catch (error) {
    throw deconstructError(DECONSTRUCT_REPORT_INVALID, 'deconstruct_report 非法', {
      cause: error,
      details: { field: 'deconstruct_report' },
    });
  }
}

export { MAX_SEGMENTS, MAX_SOURCE_CHARS };
export type { DeconstructEngine };
export { resolveWorkspacePath };
