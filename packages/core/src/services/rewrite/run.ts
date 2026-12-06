import { createHash, randomBytes } from 'node:crypto';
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
/** 与 #38 默认成本表 tasks.rewrite 一致；桌面可通过 creditUnits 覆盖。 */
export const REWRITE_DEFAULT_CREDIT_UNITS = 2;

function cacheKey(input: {
  accountId: string;
  sheetId: string;
  modelVersion: string;
  text: string;
  commentText: string;
}): string {
  // 与 #38 约定一致：sha256(task_type + content_hash + params_version)；
  // 账号/制片单/模型版本全部进入键，避免跨账号或换模型串号。
  const contentHash = createHash('sha256')
    .update(`${input.text}
${input.commentText}`)
    .digest('hex');
  return createHash('sha256')
    .update(
      `rewrite
${input.accountId}
${input.sheetId}
${input.modelVersion}
${contentHash}
${REWRITE_CACHE_VERSION}`,
    )
    .digest('hex');
}

const FACT_UNIT = /^(?:小时|分钟|天|秒|周|月|年|日|份|元|块|人|次|单|个|倍|点|岁|家|台|件|条|张|米|公里|斤|克|升|万|亿)/;
const GENERIC_UNITS = new Set(['天', '年', '次', '点', '个', '些', '下', '起', '样', '位', '名', '种']);
const CN_NUMERAL = /[零一二三四五六七八九十百千万亿两]+/g;
const UNIT_PUNCT = /[\s，。！？；：、,.!?;:…—–\-“”‘’（）()【】《》「」『』〈〉·~～]/g;

export interface FactToken {
  index: number;
  /** 归一后的数值：中文数词与阿拉伯数字统一为 number，避免「三」与「3」误判。 */
  value: number;
  unit: string | null;
  raw: string;
}

const TWO_CHAR_UNITS = new Set(['小时', '分钟', '公里', '公斤', '厘米', '毫米']);
const ARABIC_NUMERAL = /\d+(?:[.,]\d+)?/g;

function normalizeUnit(value: string): string {
  const cleaned = value.replace(UNIT_PUNCT, '');
  const pair = cleaned.slice(0, 2);
  if (TWO_CHAR_UNITS.has(pair)) {
    return pair;
  }
  return cleaned.slice(0, 1);
}

const CN_DIGITS: Record<string, number> = {
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};
const CN_SCALES: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 万: 10_000, 亿: 100_000_000 };

/** 解析中文数词为数值（三十→30、五万→50000、两→2）；非纯数词返回 null。 */
export function parseCnNumeral(text: string): number | null {
  let total = 0;
  let section = 0;
  let number = 0;
  let has = false;
  for (const char of text) {
    if (Object.hasOwn(CN_DIGITS, char)) {
      number = CN_DIGITS[char] as number;
      has = true;
      continue;
    }
    const scale = CN_SCALES[char];
    if (scale === undefined) {
      return null;
    }
    has = true;
    if (scale < 10_000) {
      section += (number === 0 ? 1 : number) * scale;
    } else {
      section = (section + number) * scale;
      total += section;
      section = 0;
    }
    number = 0;
  }
  return has ? total + section + number : null;
}

/**
 * 事实 token：阿拉伯数字与中文数词统一归一为数值 + 可选单位，保序。
 * - 有单位：中英文数字都收（「三小时」「3 小时」等价）。
 * - 无单位：中文数词仅收 ≥10（「播放五万」「出餐三百」），排除「一起/一样」等口语词。
 * - 序数（第X）、「十分/百分」作副词时不入 token，避免误报。
 */
export function factTokens(text: string): FactToken[] {
  const tokens: FactToken[] = [];
  for (const match of text.matchAll(ARABIC_NUMERAL)) {
    const raw = match[0];
    let value = Number(raw.replace(/,/g, ''));
    if (!Number.isFinite(value)) {
      continue;
    }
    let rest = text.slice(match.index + raw.length);
    // 「5万」「3亿」与「五万」等价：把量级后缀并入数值。
    const scaleMatch = /^(万|亿)/.exec(rest);
    if (scaleMatch !== null) {
      value *= CN_SCALES[scaleMatch[1] as string] as number;
      rest = rest.slice(1);
    }
    const unit = rest.startsWith('%') ? '%' : (FACT_UNIT.exec(rest)?.[0] ?? null);
    tokens.push({
      index: match.index,
      value,
      unit: unit === null ? null : normalizeUnit(unit),
      raw,
    });
  }
  for (const match of text.matchAll(CN_NUMERAL)) {
    const raw = match[0];
    const value = parseCnNumeral(raw);
    if (value === null) {
      continue;
    }
    if (match.index > 0 && text[match.index - 1] === '第') {
      continue;
    }
    // 「十分」作副词时 CN_NUMERAL 只匹配「十」，且后接「分」而非「分钟」。
    // 「二十分钟/三分钟」等仍是正常时间单位，不能误杀。
    if (raw === '十分' || raw === '百分') {
      continue;
    }
    if (raw === '十' && text.startsWith('分', match.index + raw.length) && !text.startsWith('分钟', match.index + raw.length)) {
      continue;
    }
    // 「千万」「百忙」「万一」等是固定词，不是数量。
    if (raw === '千万' || raw === '万一' || raw === '百忙') {
      continue;
    }
    if (raw === '千' && text.startsWith('万', match.index + raw.length)) {
      continue;
    }
    if (raw === '百' && text.startsWith('忙', match.index + raw.length)) {
      continue;
    }
    // 「百分之」中的「百」是比例前缀，不是 100。
    if (text.slice(match.index + raw.length, match.index + raw.length + 2) === '分之') {
      continue;
    }
    const rest = text.slice(match.index + raw.length);
    if (rest.startsWith('%') || text.slice(Math.max(0, match.index - 3), match.index) === '百分之') {
      tokens.push({ index: match.index, value, unit: '%', raw });
      continue;
    }
    const unitMatch = FACT_UNIT.exec(rest);
    if (unitMatch === null) {
      if (value < 10) {
        continue;
      }
      tokens.push({ index: match.index, value, unit: null, raw });
      continue;
    }
    const unit = normalizeUnit(unitMatch[0]);
    // 「一天/一次/一些」等泛用量词不是事实；三/百等仍按事实校验。
    if (raw === '一' && GENERIC_UNITS.has(unit)) {
      continue;
    }
    tokens.push({ index: match.index, value, unit, raw });
  }
  return tokens.sort((left, right) => left.index - right.index);
}

/** 输出中的事实 token 必须是源基线 token 的有序子序列：可省略，不可新增/改写/重排。 */
export function numbersGrounded(baseline: string, output: string): boolean {
  const source = factTokens(baseline);
  const produced = factTokens(output);
  let cursor = 0;
  for (const token of produced) {
    let matched = false;
    while (cursor < source.length) {
      const candidate = source[cursor] as FactToken;
      cursor += 1;
      if (candidate.value === token.value && candidate.unit === token.unit) {
        matched = true;
        break;
      }
    }
    if (!matched) {
      return false;
    }
  }
  return true;
}

function factSections(sixPoint: RewriteSixPoint): string[] {
  return [sixPoint.hook, sixPoint.pain, sixPoint.solution, sixPoint.evidence, sixPoint.turn, sixPoint.action];
}

/** 事实数字硬闸门：最终正文/六点/标题不得新增、删改或重排源数字。 */
function assertFactsIntact(
  baseline: string,
  sections: { body: string; sixPoint: RewriteSixPoint; titles: string[] },
): void {
  if (!numbersGrounded(baseline, sections.body)) {
    throw new MdeskError('MD_REWRITE_ENGINE_FAILED', '改写正文与源事实数字不一致', {
      remediation: '保持源 core_story 的数字/单位与顺序；不得编造或改动事实',
      details: { field: 'body_markdown' },
    });
  }
  for (const text of factSections(sections.sixPoint)) {
    if (!numbersGrounded(baseline, text)) {
      throw new MdeskError('MD_REWRITE_ENGINE_FAILED', '六点结构与源事实数字不一致', {
        remediation: '六点必须复用源事实，不得改动数字/单位',
        details: { field: 'six_point' },
      });
    }
  }
  for (const title of sections.titles) {
    if (!numbersGrounded(baseline, title)) {
      throw new MdeskError('MD_REWRITE_ENGINE_FAILED', '标题与源事实数字不一致', {
        remediation: '标题不得编造或改动事实数字',
        details: { field: 'titles' },
      });
    }
  }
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
  const modelVersion = options.modelVersion ?? 'fixture-v1';
  const key = cacheKey({
    accountId,
    sheetId: options.sheetId,
    modelVersion,
    text: source.text,
    commentText,
  });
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

  // 预扣单位来自成本表（桌面注入 creditUnits）；缺省与 #38 默认成本表 rewrite:2 对齐。
  const creditUnits = options.creditUnits ?? REWRITE_DEFAULT_CREDIT_UNITS;
  const runNonce = randomBytes(4).toString('hex');
  const reservation =
    options.credits === undefined
      ? undefined
      : await options.credits.reserve({
          // 每次 run 使用唯一 nonce：缓存过期后重新生成会真实扣费；同 run 内重试幂等。
          taskId: `rewrite_${accountId}_${options.sheetId}_${key.slice(0, 12)}_${runNonce}`,
          units: creditUnits,
        });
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
    for (const text of factSections(sixPoint)) {
      if (!numbersGrounded(source.text, text)) {
        throw new MdeskError('MD_REWRITE_ENGINE_FAILED', '六点结构与源事实数字不一致', {
          remediation: '六点必须复用源事实，不得改动数字/单位',
          details: { field: 'six_point' },
        });
      }
    }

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
    for (const variant of variants) {
      assertFactsIntact(source.text, {
        body: variant.body_markdown,
        sixPoint: variant.six_point,
        titles: titles.map((entry) => entry.title),
      });
    }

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
  const rawReport = await readFile(reportPath, 'utf8').catch((error: unknown) => {
    throw new MdeskError('MD_REWRITE_REPORT_INVALID', 'rewrite_report 不存在或不可读', {
      cause: error,
      remediation: '先运行 mdesk sheet rewrite 生成报告',
      details: { field: 'rewrite_report' },
    });
  });
  let report: RewriteReport;
  try {
    report = parseRewriteReport(JSON.parse(rawReport) as unknown);
  } catch (error) {
    throw new MdeskError('MD_REWRITE_REPORT_INVALID', 'rewrite_report 非法', {
      cause: error,
      remediation: '重新生成 rewrite_report',
      details: { field: 'rewrite_report' },
    });
  }
  if (report.account_id !== options.accountId || report.sheet_id !== options.sheetId) {
    throw new MdeskError('MD_REWRITE_REPORT_INVALID', 'rewrite_report 归属与目标不一致', {
      remediation: '不要跨账号/跨制片单复用报告',
      details: {
        report_account_id: report.account_id,
        report_sheet_id: report.sheet_id,
        target_account_id: options.accountId,
        target_sheet_id: options.sheetId,
      },
    });
  }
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
    // 已推进（非 1_brief）后再次定稿且内容不同：默认拒绝，需显式 force。
    if (
      sheet.status !== '1_brief' &&
      previousScript !== undefined &&
      previousScript !== markdown &&
      options.force !== true
    ) {
      throw new MdeskError('MD_REWRITE_FINALIZE_LOCKED', '制片单已定稿，禁止覆盖 script_final.md', {
        remediation: '确认要覆盖已推进的定稿时使用 --force',
        details: {
          sheet_id: options.sheetId,
          status: sheet.status,
          style: options.style,
        },
      });
    }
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
