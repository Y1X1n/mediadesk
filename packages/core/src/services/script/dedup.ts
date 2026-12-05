import { mkdir, appendFile, readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { MdeskError } from '../../errors.js';
import { resolveAccountPath, resolveSheetPath } from '../../fs/path-guard.js';
import { isSheetId } from '../../ids.js';
import { resolveAppStateDir } from '../../paths.js';
import { parseSheet, type Sheet } from '../../schema/sheet.js';
import type { DedupReport } from '../../schema/script-variant.js';
import { getAccount, listAccounts } from '../account.js';
import type { DedupRewriteInput, ScriptGenerationEngine } from './types.js';

export const DEDUP_THRESHOLD = 0.35;
const RECENT_MS = 14 * 24 * 60 * 60 * 1000;

export interface DedupCandidate {
  accountId: string;
  sheetId: string;
  text: string;
  updatedAt: string;
}

export interface DedupAuditOptions {
  appDir?: string;
  now?: () => Date;
}

export interface FindDedupCandidatesOptions extends DedupAuditOptions {
  root: string;
  accountId: string;
  matrixGroupId: string;
  now?: () => Date;
}

export interface EvaluateDedupOptions {
  accountId: string;
  sheetId: string;
  text: string;
  candidates: DedupCandidate[];
  engine: ScriptGenerationEngine;
  systemPrompt: string;
  threshold?: number;
  audit?: DedupAuditOptions;
  signal?: AbortSignal;
}

export interface EvaluateDedupResult {
  text: string;
  report: DedupReport;
}

export const SCRIPT_DEDUP_FAILED = 'MD_SCRIPT_DEDUP_FAILED';

function normalizeForNgram(text: string): string {
  return text.replace(/[\s\p{P}\p{S}]+/gu, '');
}

export function charNgrams(text: string, size = 3): Set<string> {
  const normalized = normalizeForNgram(text);
  const chars = Array.from(normalized);
  if (chars.length === 0) {
    return new Set();
  }
  if (chars.length <= size) {
    return new Set([normalized]);
  }
  const grams = new Set<string>();
  for (let index = 0; index <= chars.length - size; index += 1) {
    grams.add(chars.slice(index, index + size).join(''));
  }
  return grams;
}

/** 字符 3-gram Jaccard。 */
export function jaccardSimilarity(left: string, right: string): number {
  const a = charNgrams(left);
  const b = charNgrams(right);
  if (a.size === 0 || b.size === 0) {
    return 0;
  }
  let intersection = 0;
  for (const gram of a) {
    if (b.has(gram)) {
      intersection += 1;
    }
  }
  return intersection / (a.size + b.size - intersection);
}

async function auditDedup(
  record: Record<string, unknown>,
  options: DedupAuditOptions,
): Promise<void> {
  const appDir = options.appDir ?? resolveAppStateDir();
  const path = join(appDir, 'logs', 'script-dedup-audit.jsonl');
  await mkdir(dirname(path), { recursive: true });
  await appendFile(
    path,
    `${JSON.stringify({ ts: (options.now?.() ?? new Date()).toISOString(), ...record })}\n`,
    { encoding: 'utf8', mode: 0o600 },
  );
}

/** 只读扫描同 matrix_group_id 其他子号近 14 天 script_final；不读其他组。 */
export async function findRecentMatrixGroupScripts(
  options: FindDedupCandidatesOptions,
): Promise<DedupCandidate[]> {
  const current = await getAccount(options.root, options.accountId);
  if (!current.valid) {
    throw new MdeskError('MD_ACC_NOT_FOUND', `账号 ${options.accountId} 不存在或非法`, {
      remediation: '修复账号 handbook 后重试',
      details: { accountId: options.accountId },
    });
  }
  if (current.matrixGroupId !== options.matrixGroupId) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'matrix_group_id 与当前账号不一致', {
      remediation: '只允许对当前账号所属矩阵组查重',
      details: {
        accountId: options.accountId,
        expected: current.matrixGroupId,
        received: options.matrixGroupId,
      },
    });
  }
  const now = options.now?.() ?? new Date();
  const cutoff = now.getTime() - RECENT_MS;
  const listed = await listAccounts(options.root);
  const candidates: DedupCandidate[] = [];
  for (const summary of listed.accounts) {
    if (
      !summary.valid ||
      summary.id === options.accountId ||
      summary.mode !== 3 ||
      summary.matrixGroupId !== options.matrixGroupId
    ) {
      continue;
    }
    const account = await getAccount(options.root, summary.id);
    if (!account.valid || account.matrixGroupId !== options.matrixGroupId) {
      continue;
    }
    const sheetsDir = resolveAccountPath(options.root, summary.id, 'sheets', 'sheets');
    let entries;
    try {
      entries = await readdir(sheetsDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || !isSheetId(entry.name)) {
        continue;
      }
      const sheetPath = resolveAccountPath(
        options.root,
        summary.id,
        `sheets/${entry.name}/sheet.json`,
        'sheet',
      );
      let sheet: Sheet;
      try {
        sheet = parseSheet(JSON.parse(await readFile(sheetPath, 'utf8')) as unknown);
      } catch {
        continue;
      }
      if (
        sheet.account_id !== summary.id ||
        sheet.sheet_id !== entry.name ||
        new Date(sheet.updated_at).getTime() < cutoff
      ) {
        continue;
      }
      const finalPath = resolveSheetPath(
        options.root,
        summary.id,
        sheet.sheet_id,
        'script_final.md',
        'script_final',
      );
      const metadata = await stat(finalPath).catch(() => undefined);
      if (metadata?.isFile() !== true) {
        continue;
      }
      const text = await readFile(finalPath, 'utf8').catch(() => '');
      if (text.trim().length === 0) {
        continue;
      }
      candidates.push({
        accountId: summary.id,
        sheetId: sheet.sheet_id,
        text,
        updatedAt: sheet.updated_at,
      });
    }
  }
  return candidates;
}

/** 本地 n-gram 查重；>阈值时调用独立重写引擎并记录 dedup_report。 */
export async function evaluateDedup(options: EvaluateDedupOptions): Promise<EvaluateDedupResult> {
  const threshold = options.threshold ?? DEDUP_THRESHOLD;
  const scored = options.candidates
    .map((candidate) => ({
      candidate,
      similarity: jaccardSimilarity(options.text, candidate.text),
    }))
    .sort((left, right) => right.similarity - left.similarity);
  const maxSimilarity = scored[0]?.similarity ?? 0;
  const matched = scored.filter((item) => item.similarity > threshold);
  const audit = options.audit ?? {};
  for (const item of scored) {
    await auditDedup(
      {
        account_id: options.accountId,
        sheet_id: options.sheetId,
        candidate_account_id: item.candidate.accountId,
        candidate_sheet_id: item.candidate.sheetId,
        similarity: Number(item.similarity.toFixed(4)),
        threshold,
        action: item.similarity > threshold ? 'rewrite' : 'pass',
      },
      audit,
    );
  }
  let text = options.text;
  let rewritten = false;
  let postRewriteSimilarity: number | undefined;
  if (matched.length > 0) {
    const matchedIds = matched.map((item) => item.candidate.sheetId);
    const matchedCandidates = matched.map((item) => item.candidate);
    let current = options.text;
    let attempt = 0;
    for (;;) {
      const input: DedupRewriteInput = {
        accountId: options.accountId,
        sheetId: options.sheetId,
        text: current,
        maxSimilarity,
        matchedSheetIds: matchedIds,
        systemPrompt: options.systemPrompt,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      };
      current = await options.engine.dedupRewrite(input);
      rewritten = true;
      postRewriteSimilarity = Math.max(
        0,
        ...matchedCandidates.map((candidate) => jaccardSimilarity(current, candidate.text)),
      );
      await auditDedup(
        {
          account_id: options.accountId,
          sheet_id: options.sheetId,
          action: 'post_rewrite',
          attempt,
          post_rewrite_similarity: Number(postRewriteSimilarity.toFixed(4)),
          threshold,
        },
        audit,
      );
      if (postRewriteSimilarity <= threshold) {
        break;
      }
      if (attempt >= 2) {
        throw new MdeskError(SCRIPT_DEDUP_FAILED, '重写后仍与同组稿高度相似', {
          exitCode: 1,
          remediation: '人工重写或调整切入角后重试',
          details: {
            sheetId: options.sheetId,
            max_similarity: maxSimilarity,
            post_rewrite_similarity: postRewriteSimilarity,
            matched_sheet_ids: matchedIds,
          },
        });
      }
      attempt += 1;
    }
    text = current;
  }
  return {
    text,
    report: {
      max_similarity: maxSimilarity,
      ...(postRewriteSimilarity === undefined
        ? {}
        : { post_rewrite_similarity: postRewriteSimilarity }),
      matched_sheet_ids: matched.map((item) => item.candidate.sheetId),
      rewritten,
    },
  };
}

export function assertDedupReport(report: DedupReport): void {
  if (report.max_similarity < 0 || report.max_similarity > 1) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'dedup_report 相似度非法', {
      details: { field: 'dedup.max_similarity' },
    });
  }
}