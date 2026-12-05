import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { MdeskError } from '../../errors.js';
import type { DeaiReport } from '../../schema/script-variant.js';
import type { DeaiQaInput, ScriptGenerationEngine } from './types.js';

const DEFAULT_BLACKLIST_PATH = fileURLToPath(
  new URL('../../../../../config/deai_blacklist.json', import.meta.url),
);

export interface DeaiBlacklist {
  schema_version: 1;
  terms: string[];
  patterns: string[];
}

export interface DeaiStageOptions {
  accountId: string;
  sheetId: string;
  text: string;
  catchphrases: string[];
  blacklist: DeaiBlacklist;
  engine: ScriptGenerationEngine;
  systemPrompt: string;
  now?: () => Date;
  signal?: AbortSignal;
}

export interface DeaiStageResult {
  text: string;
  report: DeaiReport;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateBlacklist(value: unknown): DeaiBlacklist {
  if (!isRecord(value)) {
    throw new MdeskError('MD_CFG_INVALID', 'deai_blacklist 配置非法', {
      exitCode: 3,
      remediation: '提供 { schema_version, terms, patterns } JSON',
    });
  }
  const terms = value['terms'];
  const patterns = value['patterns'] ?? [];
  if (
    !Array.isArray(terms) ||
    terms.some((term) => typeof term !== 'string' || term.trim().length === 0) ||
    !Array.isArray(patterns) ||
    patterns.some((pattern) => typeof pattern !== 'string' || pattern.trim().length === 0)
  ) {
    throw new MdeskError('MD_CFG_INVALID', 'deai_blacklist 配置非法', {
      exitCode: 3,
      remediation: 'terms/patterns 必须为非空字符串数组',
    });
  }
  for (const pattern of patterns) {
    try {
      new RegExp(pattern, 'g');
    } catch {
      throw new MdeskError('MD_CFG_INVALID', 'deai_blacklist 正则非法', {
        exitCode: 3,
        remediation: '修正 patterns 中的正则表达式',
        details: { pattern },
      });
    }
  }
  return {
    schema_version: 1,
    terms: terms as string[],
    patterns: patterns as string[],
  };
}

export async function loadDeaiBlacklist(path = DEFAULT_BLACKLIST_PATH): Promise<DeaiBlacklist> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    throw new MdeskError('MD_CFG_MISSING', 'deai_blacklist 配置不存在', {
      cause: error,
      exitCode: 3,
      remediation: '补齐 config/deai_blacklist.json',
    });
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch {
    throw new MdeskError('MD_CFG_INVALID', 'deai_blacklist 不是合法 JSON', {
      exitCode: 3,
      remediation: '修正 JSON 语法',
    });
  }
  return validateBlacklist(raw);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function scanBlacklist(text: string, blacklist: DeaiBlacklist): string[] {
  const hits = new Set<string>();
  for (const term of blacklist.terms) {
    if (text.includes(term)) {
      hits.add(term);
    }
  }
  for (const pattern of blacklist.patterns) {
    const match = new RegExp(pattern, 'g').exec(text);
    if (match !== null) {
      hits.add(match[0]);
    }
  }
  return [...hits];
}

function stripBlacklist(text: string, blacklist: DeaiBlacklist): string {
  let next = text;
  for (const term of blacklist.terms) {
    next = next.replace(new RegExp(escapeRegExp(term), 'g'), '');
  }
  for (const pattern of blacklist.patterns) {
    next = next.replace(new RegExp(pattern, 'g'), '');
  }
  return next.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

export interface NumberOccurrence {
  value: string;
  /** 数字后紧跟的 1–2 个非空白、非数字字符（单位/量词），用于上下文一致性。 */
  unit: string;
}

/** 保序提取数字及其紧跟单位，不排序、不去重。 */
export function extractNumberOccurrences(text: string): NumberOccurrence[] {
  const pattern = /([-+]?\d+(?:[.,]\d+)?%?)\s*([^\s\d]{0,2})/g;
  const occurrences: NumberOccurrence[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    occurrences.push({ value: match[1] as string, unit: match[2] ?? '' });
  }
  return occurrences;
}

/** 兼容旧接口：保序返回数字 token（不排序）。 */
export function extractNumberTokens(text: string): string[] {
  return extractNumberOccurrences(text).map((occurrence) => occurrence.value);
}

/**
 * 事实/数字守卫：数字必须按原顺序出现，且紧跟单位/上下文一致。
 * 交换、挪位或改动单位都会失败。
 */
export function sameNumbers(before: string, after: string): boolean {
  const left = extractNumberOccurrences(before);
  const right = extractNumberOccurrences(after);
  return (
    left.length === right.length &&
    left.every(
      (occurrence, index) =>
        occurrence.value === right[index]?.value &&
        occurrence.unit === right[index]?.unit,
    )
  );
}

export interface DeaiFieldInput {
  field: string;
  text: string;
}

export interface DeaiFieldsResult {
  texts: Record<string, string>;
  report: DeaiReport;
}

/**
 * 对所有对外字段（title/hook/body/cta）分别执行黑名单+QA+复检；
 * 任一字段残留黑名单、数字/上下文变化或 QA 为空都使 deai_passed=false。
 */
export async function runDeaiForFields(options: {
  accountId: string;
  sheetId: string;
  fields: DeaiFieldInput[];
  catchphrases: string[];
  blacklist: DeaiBlacklist;
  engine: ScriptGenerationEngine;
  systemPrompt: string;
  now?: () => Date;
  signal?: AbortSignal;
}): Promise<DeaiFieldsResult> {
  const texts: Record<string, string> = {};
  const hits = new Set<string>();
  const rewrites = new Set<string>();
  let passed = true;
  for (const field of options.fields) {
    const result = await runDeaiStages({
      accountId: options.accountId,
      sheetId: options.sheetId,
      text: field.text,
      catchphrases: options.catchphrases,
      blacklist: options.blacklist,
      engine: options.engine,
      systemPrompt: options.systemPrompt,
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    texts[field.field] = result.text;
    for (const hit of result.report.blacklist_hits) {
      hits.add(hit);
    }
    for (const rewrite of result.report.rewrites) {
      rewrites.add(rewrite);
    }
    if (!result.report.passed) {
      passed = false;
    }
  }
  return {
    texts,
    report: {
      passed,
      blacklist_hits: [...hits],
      rewrites: [...rewrites],
      checked_at: (options.now?.() ?? new Date()).toISOString(),
    },
  };
}

/** 本地黑名单粗洗 + 独立 QA Agent 重写 + 复检。 */
export async function runDeaiStages(options: DeaiStageOptions): Promise<DeaiStageResult> {
  const initialHits = scanBlacklist(options.text, options.blacklist);
  const localText = stripBlacklist(options.text, options.blacklist);
  const qaInput: DeaiQaInput = {
    accountId: options.accountId,
    sheetId: options.sheetId,
    text: localText,
    blacklistHits: initialHits,
    catchphrases: options.catchphrases,
    systemPrompt: options.systemPrompt,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  };
  const qaText = (await options.engine.deaiQa(qaInput)).trim();
  const finalHits = scanBlacklist(qaText, options.blacklist);
  const rewrites = ['local_blacklist', 'qa_rewrite'];
  if (!sameNumbers(options.text, qaText)) {
    rewrites.push('number_guard_failed');
  }
  const checkedAt = (options.now?.() ?? new Date()).toISOString();
  const report: DeaiReport = {
    passed: qaText.length > 0 && finalHits.length === 0 && sameNumbers(options.text, qaText),
    blacklist_hits: [...new Set([...initialHits, ...finalHits])],
    rewrites,
    checked_at: checkedAt,
  };
  return { text: qaText, report };
}