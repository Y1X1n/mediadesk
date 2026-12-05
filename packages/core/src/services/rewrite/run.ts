import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { MdeskError } from '../../errors.js';
import { atomicWriteFile, atomicWriteJson } from '../../fs/atomic-write.js';
import { acquireAccountLock } from '../../fs/lock.js';
import { resolveAccountPath, resolveSheetPath } from '../../fs/path-guard.js';
import { isAccountId, isSheetId } from '../../ids.js';
import { parseHandbook } from '../../schema/handbook.js';
import {
  parseRewriteReport,
  REWRITE_STYLE_LABELS,
  REWRITE_STYLES,
  type RewriteReport,
  type RewriteSixPoint,
  type RewriteStyle,
  type RewriteVariant,
} from '../../schema/rewrite.js';
import { parseSheet } from '../../schema/sheet.js';
import { loadDeaiBlacklist, runDeaiStages, type DeaiBlacklist } from '../script/deai.js';
import {
  DEDUP_THRESHOLD,
  evaluateDedup,
  findRecentMatrixGroupScripts,
  type DedupCandidate,
} from '../script/dedup.js';
import { loadPromptTemplate } from '../ai/prompts.js';
import {
  buildTitleCandidates,
  buildTopicCandidates,
  reviewText,
  scoreRewrite,
  REVIEW_DISCLAIMER,
  SCORE_DISCLAIMER,
} from './review.js';
import { loadRewriteSource, rewriteReportPath } from './source.js';
import type {
  FinalizeRewriteOptions,
  FinalizeRewriteResult,
  RewriteEngine,
  RunRewriteOptions,
  RunRewriteResult,
} from './types.js';

export const REWRITE_REPORT_FILE = 'rewrite_report.json';
const REWRITE_CACHE_VERSION = 'v1';

function cacheKey(accountId: string, sheetId: string, text: string, commentText: string): string {
  // 与 #38 约定一致：sha256(task_type + content_hash + params_version)。
  const contentHash = createHash('sha256').update(`${text}\n${commentText}`).digest('hex');
  return createHash('sha256')
    .update(`rewrite${contentHash}${REWRITE_CACHE_VERSION}`)
    .digest('hex');
}

function markdownFor(variant: RewriteVariant): string {
  const point = variant.six_point;
  return [
    `# ${variant.style_label}版`,
    '',
    '## 钩子',
    '',
    point.hook,
    '',
    '## 痛点',
    '',
    point.pain,
    '',
    '## 方案',
    '',
    point.solution,
    '',
    '## 证据',
    '',
    point.evidence,
    '',
    '## 转折',
    '',
    point.turn,
    '',
    '## 行动',
    '',
    point.action,
    '',
    '## 正文',
    '',
    variant.body_markdown.trim(),
    '',
  ].join('\n');
}

type DeaiEngine = Pick<RewriteEngine, 'deaiQa' | 'dedupRewrite'> & {
  generate: NonNullable<RewriteEngine['generate']>;
};

/** runDeaiStages/evaluateDedup 只需要 deaiQa/dedupRewrite；generate 由占位实现补齐类型。 */
function asScriptEngine(engine: RewriteEngine): DeaiEngine {
  return {
    generate:
      engine.generate ??
      (async () => {
        throw new MdeskError('MD_REWRITE_ENGINE_FAILED', '改写流程不调用 generate', {
          remediation: '提供 rewrite/decompose/metadata 即可',
        });
      }),
    deaiQa: (input) => engine.deaiQa(input),
    dedupRewrite: (input) => engine.dedupRewrite(input),
  };
}

function assertSixPoint(value: unknown): asserts value is RewriteSixPoint {
  const sections = ['hook', 'pain', 'solution', 'evidence', 'turn', 'action'] as const;
  if (typeof value !== 'object' || value === null) {
    throw new MdeskError('MD_REWRITE_ENGINE_FAILED', '模型未返回六点结构', {
      remediation: '检查改写引擎实现',
    });
  }
  for (const section of sections) {
    const field = (value as Record<string, unknown>)[section];
    if (typeof field !== 'string' || field.trim().length === 0) {
      throw new MdeskError('MD_REWRITE_ENGINE_FAILED', `六点结构缺少 ${section}`, {
        remediation: '模型/适配器必须返回完整 hook/pain/solution/evidence/turn/action',
        details: { field: section },
      });
    }
  }
}

async function loadHandbook(root: string, accountId: string) {
  const path = resolveAccountPath(root, accountId, 'handbook.json', 'handbook');
  return parseHandbook(JSON.parse(await readFile(path, 'utf8')) as unknown);
}

async function runVariant(
  engine: RewriteEngine,
  input: {
    accountId: string;
    sheetId: string;
    sixPoint: RewriteSixPoint;
    style: RewriteStyle;
    systemPrompt: string;
    blacklist: DeaiBlacklist;
    catchphrases: string[];
    dedupCandidates: DedupCandidate[];
    threshold: number;
    appDir?: string | undefined;
    now?: (() => Date) | undefined;
    signal?: AbortSignal | undefined;
  },
): Promise<RewriteVariant> {
  const body = await engine.rewrite({
    accountId: input.accountId,
    sheetId: input.sheetId,
    sixPoint: input.sixPoint,
    style: input.style,
    systemPrompt: input.systemPrompt,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  if (
    typeof body.body_markdown !== 'string' ||
    body.body_markdown.trim().length === 0 ||
    !Number.isInteger(body.estimated_duration_sec) ||
    body.estimated_duration_sec < 5 ||
    body.estimated_duration_sec > 600
  ) {
    throw new MdeskError('MD_REWRITE_ENGINE_FAILED', '改写正文非法', {
      remediation: '模型必须返回 body_markdown 与 5–600 秒时长',
      details: { style: input.style },
    });
  }
  const scriptEngine = asScriptEngine(engine);
  const deai = await runDeaiStages({
    accountId: input.accountId,
    sheetId: input.sheetId,
    text: body.body_markdown,
    catchphrases: input.catchphrases,
    blacklist: input.blacklist,
    engine: scriptEngine,
    systemPrompt: input.systemPrompt,
    ...(input.now === undefined ? {} : { now: input.now }),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  let finalText = deai.text;
  let maxSimilarity = 0;
  if (input.dedupCandidates.length > 0) {
    const dedup = await evaluateDedup({
      accountId: input.accountId,
      sheetId: input.sheetId,
      text: finalText,
      candidates: input.dedupCandidates,
      engine: scriptEngine,
      systemPrompt: input.systemPrompt,
      threshold: input.threshold,
      ...(input.appDir === undefined
        ? {}
        : {
            audit: {
              appDir: input.appDir,
              ...(input.now === undefined ? {} : { now: input.now }),
            },
          }),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    finalText = dedup.text;
    maxSimilarity = dedup.report.max_similarity;
  }
  return {
    style: input.style,
    style_label: REWRITE_STYLE_LABELS[input.style],
    six_point: input.sixPoint,
    body_markdown: finalText,
    estimated_duration_sec: body.estimated_duration_sec,
    deai_passed: deai.report.passed,
    dedup_max_similarity: maxSimilarity,
  };
}

/** 六点 + 3 版 + 过检 + 评分 + 标题/话题；写 rewrite_report.json 与 variants，不写 sheet。 */
export async function runRewrite(options: RunRewriteOptions): Promise<RunRewriteResult> {
  const now = options.now ?? (() => new Date());
  const source = await loadRewriteSource({
    root: options.root,
    ...(options.accountId === undefined ? {} : { accountId: options.accountId }),
    sheetId: options.sheetId,
    ...(options.sourceText === undefined ? {} : { sourceText: options.sourceText }),
    ...(options.comments === undefined ? {} : { comments: options.comments }),
  });
  const accountId = source.accountId;
  const commentText = source.comments.map((comment) => comment.text).join('\n');
  const key = cacheKey(accountId, options.sheetId, source.text, commentText);
  if (options.cache !== undefined) {
    const cached = await options.cache.get(key);
    if (cached !== undefined) {
      const report = parseRewriteReport({ ...(cached as Record<string, unknown>), cache_hit: true });
      const reportPath = rewriteReportPath(options.root, accountId, options.sheetId);
      await mkdir(dirname(reportPath), { recursive: true });
      await atomicWriteJson(reportPath, report);
      return { reportPath, report };
    }
  }

  const handbook = await loadHandbook(options.root, accountId);
  const systemPrompt =
    options.systemPrompt ?? (await loadPromptTemplate('script_writer.md').catch(() => ''));
  const blacklist = await loadDeaiBlacklist();
  const catchphrases = handbook.persona.catchphrases ?? [];
  const threshold = options.dedupThreshold ?? DEDUP_THRESHOLD;
  const engine = options.engine;

  const reservation =
    options.credits === undefined
      ? undefined
      : await options.credits.reserve({ taskId: `rewrite_${options.sheetId}`, units: 1 });
  let committed = false;
  try {
    let dedupCandidates: DedupCandidate[] = [];
    if (handbook.mode === 3 && handbook.matrix_group_id !== undefined) {
      dedupCandidates = await findRecentMatrixGroupScripts({
        root: options.root,
        accountId,
        matrixGroupId: handbook.matrix_group_id,
        ...(options.appDir === undefined ? {} : { appDir: options.appDir }),
        now,
      });
    }

    const sixPoint = await engine.decompose({
      accountId,
      sheetId: options.sheetId,
      text: source.text,
      comments: source.comments,
      systemPrompt,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    assertSixPoint(sixPoint);

    const variants = await Promise.all(
      REWRITE_STYLES.map((style) =>
        runVariant(engine, {
          accountId,
          sheetId: options.sheetId,
          sixPoint,
          style,
          systemPrompt,
          blacklist,
          catchphrases,
          dedupCandidates,
          threshold,
          ...(options.appDir === undefined ? {} : { appDir: options.appDir }),
          ...(options.now === undefined ? {} : { now: options.now }),
          ...(options.signal === undefined ? {} : { signal: options.signal }),
        }),
      ),
    );

    const primary = variants[0] as RewriteVariant;
    const local = reviewText({
      text: variants.map((variant) => variant.body_markdown).join('\n'),
      dedupMaxSimilarity: Math.max(...variants.map((variant) => variant.dedup_max_similarity)),
      dedupThreshold: threshold,
    });
    let modelRisks: Awaited<ReturnType<NonNullable<RewriteEngine['review']>>> = [];
    let modelReviewed = false;
    if (engine.review !== undefined) {
      try {
        modelRisks = await engine.review({
          accountId,
          sheetId: options.sheetId,
          text: primary.body_markdown,
          systemPrompt,
          ...(options.signal === undefined ? {} : { signal: options.signal }),
        });
        modelReviewed = true;
      } catch (error) {
        throw new MdeskError('MD_REWRITE_REVIEW_FAILED', '模型复核失败', {
          cause: error,
          remediation: '稍后重试或关闭模型复核',
        });
      }
    }
    const risks = [...local.risks, ...modelRisks];

    const metadata = await engine.metadata({
      accountId,
      sheetId: options.sheetId,
      sixPoint,
      systemPrompt,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    const titles = metadata.titles.length > 0 ? metadata.titles : buildTitleCandidates(sixPoint);
    const topics = metadata.topics.length > 0 ? metadata.topics : buildTopicCandidates(source.text);

    const report: RewriteReport = parseRewriteReport({
      schema_version: 1,
      account_id: accountId,
      sheet_id: options.sheetId,
      source_kind: options.sourceText === undefined ? 'sheet' : 'authorized_text',
      comments_used: source.comments.length,
      six_point: sixPoint,
      variants,
      review: {
        passed: risks.length === 0,
        risks,
        disclaimer: REVIEW_DISCLAIMER,
        model_reviewed: modelReviewed,
        checked_at: now().toISOString(),
      },
      score: scoreRewrite({ sixPoint, body: primary.body_markdown }),
      titles,
      topics,
      cache_hit: false,
      created_at: now().toISOString(),
    });

    const reportPath = rewriteReportPath(options.root, accountId, options.sheetId);
    await mkdir(dirname(reportPath), { recursive: true });
    const variantsDir = resolveSheetPath(
      options.root,
      accountId,
      options.sheetId,
      'rewrite_variants',
      'rewrite_variants',
    );
    await mkdir(variantsDir, { recursive: true });
    for (const variant of variants) {
      await atomicWriteFile(
        resolveSheetPath(
          options.root,
          accountId,
          options.sheetId,
          `rewrite_variants/${variant.style}.md`,
          'rewrite_variant',
        ),
        markdownFor(variant),
      );
    }
    await atomicWriteJson(reportPath, report);
    if (options.cache !== undefined) {
      await options.cache.set(key, { ...report, cache_hit: false });
    }
    if (options.credits !== undefined && reservation !== undefined) {
      await options.credits.commit(reservation);
      committed = true;
    }
    return { reportPath, report };
  } finally {
    if (!committed && options.credits !== undefined && reservation !== undefined) {
      await options.credits.rollback(reservation).catch(() => undefined);
    }
  }
}

/** 人工定稿：只写选定 style 的正文与 title 到 sheet（2_scripted）；失败恢复旧稿。 */
export async function finalizeRewrite(options: FinalizeRewriteOptions): Promise<FinalizeRewriteResult> {
  if (!isAccountId(options.accountId) || !isSheetId(options.sheetId)) {
    throw new MdeskError('MD_REWRITE_INVALID', 'account_id/sheet_id 非法', {
      details: { field: 'account_id/sheet_id' },
    });
  }
  const reportPath = rewriteReportPath(options.root, options.accountId, options.sheetId);
  const report = parseRewriteReport(JSON.parse(await readFile(reportPath, 'utf8')) as unknown);
  const variant = report.variants.find((entry) => entry.style === options.style);
  if (variant === undefined) {
    throw new MdeskError('MD_REWRITE_INVALID', `rewrite_report 缺少 ${options.style} 版本`, {
      details: { style: options.style },
    });
  }
  const titleIndex = options.titleIndex ?? 0;
  const title = report.titles[titleIndex];
  if (title === undefined) {
    throw new MdeskError('MD_REWRITE_INVALID', '标题下标越界', {
      details: { title_index: titleIndex },
    });
  }
  const now = options.now ?? (() => new Date());
  const lock = await acquireAccountLock({
    root: options.root,
    accountId: options.accountId,
    command: 'sheet rewrite finalize',
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  try {
    const sheetPath = resolveAccountPath(
      options.root,
      options.accountId,
      `sheets/${options.sheetId}/sheet.json`,
      'sheet',
    );
    const sheet = parseSheet(JSON.parse(await readFile(sheetPath, 'utf8')) as unknown);
    const scriptFinalPath = resolveSheetPath(
      options.root,
      options.accountId,
      options.sheetId,
      'script_final.md',
      'script_final',
    );
    const markdown = [
      `# ${title.title}`,
      '',
      '## 钩子',
      '',
      variant.six_point.hook,
      '',
      '## 正文',
      '',
      variant.body_markdown.trim(),
      '',
      '## 行动',
      '',
      variant.six_point.action,
      '',
    ].join('\n');
    await mkdir(dirname(scriptFinalPath), { recursive: true });
    const previousScript = await readFile(scriptFinalPath, 'utf8').catch(() => undefined);
    const previousSheet = await readFile(sheetPath, 'utf8').catch(() => undefined);
    try {
      await atomicWriteFile(scriptFinalPath, markdown);
      const updated = parseSheet({
        ...sheet,
        updated_at: now().toISOString(),
        step2_script: {
          ...(sheet.step2_script ?? {}),
          selected_final: 'script_final.md',
          deai_passed: variant.deai_passed,
          variants_generated: report.variants.map((entry) => `rewrite_variants/${entry.style}.md`),
        },
      });
      await atomicWriteJson(sheetPath, updated);
    } catch (error) {
      if (previousScript !== undefined) {
        await atomicWriteFile(scriptFinalPath, previousScript).catch(() => undefined);
      }
      if (previousSheet !== undefined) {
        await atomicWriteFile(sheetPath, previousSheet).catch(() => undefined);
      }
      throw error;
    }
    return {
      accountId: options.accountId,
      sheetId: options.sheetId,
      style: options.style,
      title: title.title,
      scriptFinalPath,
      status: sheet.status,
    };
  } finally {
    await lock.release().catch(() => undefined);
  }
}

export { REWRITE_STYLES, REWRITE_STYLE_LABELS, SCORE_DISCLAIMER, REVIEW_DISCLAIMER };
