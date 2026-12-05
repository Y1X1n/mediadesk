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

/** 事实/数字守卫：比较去重排序后的数字 token 多重集。 */
export function extractNumberTokens(text: string): string[] {
  return (text.match(/[-+]?\d+(?:[.,]\d+)?%?/g) ?? []).sort();
}

function sameNumbers(before: string, after: string): boolean {
  const left = extractNumberTokens(before);
  const right = extractNumberTokens(after);
  return left.length === right.length && left.every((value, index) => value === right[index]);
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