import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  atomicWriteFile,
  atomicWriteJson,
  parseScriptVersionIndex,
  resolveSheetPath,
  type ScriptVersion,
  type ScriptVersionIndex,
} from '../../index.js';
import { MdeskError } from '../../errors.js';
import { acquireLock, type LockHandle } from '../../fs/lock.js';
import { sheetLockPath } from '../../fs/path-guard.js';
import { factTokens } from '../rewrite/run.js';
import type {
  RecordScriptVersionInput,
  RecordScriptVersionResult,
  FactChange,
  SelectVersionResult,
} from './types.js';

export const SCRIPT_VERSIONS_DIR = 'script_versions';
export const SCRIPT_VERSIONS_INDEX = 'script_versions/index.json';
export const SCRIPT_STALE_VERSION = 'MD_SCRIPT_STALE_VERSION';
export const SCRIPT_VERSION_INVALID = 'MD_SCRIPT_VERSION_INVALID';
export const SCRIPT_FACT_REVIEW_REQUIRED = 'MD_SCRIPT_FACT_REVIEW_REQUIRED';

const LOCK_WAIT_ATTEMPTS = 100;
const LOCK_WAIT_MS = 20;

/**
 * 版本索引 read-modify-write 必须串行化：并发人工稿 + 迟到模型结果否则会互相覆盖。
 * 与 Step 1/3 一致使用 sheet 锁（`.lock`），短暂等待后重试（≤100×20ms）。
 */
async function withVersionLock<T>(
  root: string,
  accountId: string,
  sheetId: string,
  command: string,
  now: () => Date,
  run: () => Promise<T>,
): Promise<T> {
  const path = sheetLockPath(root, accountId, sheetId);
  // 锁文件位于 sheets/{id}/.lock；旧测试/新单可能尚未建目录，先补齐。
  await mkdir(dirname(path), { recursive: true });
  let lock: LockHandle | undefined;
  for (let attempt = 0; attempt < LOCK_WAIT_ATTEMPTS; attempt += 1) {
    try {
      lock = await acquireLock({ path, command, now });
      break;
    } catch (error) {
      const busy = error instanceof MdeskError && error.code === 'MD_LOCK_BUSY';
      if (!busy || attempt === LOCK_WAIT_ATTEMPTS - 1) {
        throw error;
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, LOCK_WAIT_MS));
    }
  }
  const held = lock as LockHandle;
  try {
    return await run();
  } finally {
    await held.release().catch(() => undefined);
  }
}

function sha8(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 8);
}

function versionIdFor(
  accountId: string,
  sheetId: string,
  revision: number,
  origin: string,
  content: string,
): string {
  return `sv_${sha8(`${accountId}\n${sheetId}\n${String(revision)}\n${origin}\n${content}`)}`;
}

function emptyIndex(accountId: string, sheetId: string, stamp: string): ScriptVersionIndex {
  return parseScriptVersionIndex({
    schema_version: 1,
    sheet_id: sheetId,
    account_id: accountId,
    revision: 0,
    selected_version_id: null,
    finalized: false,
    versions: [],
    updated_at: stamp,
  });
}

/** 读取版本索引；不存在时返回空索引（revision=0）。 */
export async function readScriptVersionIndex(
  root: string,
  accountId: string,
  sheetId: string,
  now: () => Date = () => new Date(),
): Promise<ScriptVersionIndex> {
  const path = resolveSheetPath(root, accountId, sheetId, SCRIPT_VERSIONS_INDEX, 'script_versions');
  try {
    return parseScriptVersionIndex(JSON.parse(await readFile(path, 'utf8')) as unknown);
  } catch {
    return emptyIndex(accountId, sheetId, now().toISOString());
  }
}

function contentPath(root: string, accountId: string, sheetId: string, versionId: string): string {
  return resolveSheetPath(
    root,
    accountId,
    sheetId,
    `${SCRIPT_VERSIONS_DIR}/${versionId}.md`,
    'script_version_content',
  );
}

/** 读取某版本正文；不存在抛稳定错误码。 */
export async function readScriptVersionContent(
  root: string,
  accountId: string,
  sheetId: string,
  versionId: string,
): Promise<string> {
  try {
    return await readFile(contentPath(root, accountId, sheetId, versionId), 'utf8');
  } catch (error) {
    throw new MdeskError(SCRIPT_VERSION_INVALID, '脚本版本正文不存在或不可读', {
      cause: error,
      remediation: '重新生成或选择已有版本',
      details: { version_id: versionId },
    });
  }
}

/**
 * 记录一个新版本（模型初稿或人工修改）。
 *
 * 迟到闸门：调用方在后台任务开始时捕获当时的 revision（expectedRevision）。
 * 若索引已有更新的人工版本（revision > expectedRevision 且 origin=human），
 * 本次结果视为迟到，直接丢弃（不覆盖人工稿），返回 dropped=true。
 *
 * 并发安全：整个 read-modify-write 在 sheet 锁内执行，锁内重读索引、重算 revision、
 * 再校验迟到闸门，避免并发人工稿 + 迟到模型结果互相覆盖。
 */
export async function recordScriptVersion(
  options: RecordScriptVersionInput,
): Promise<RecordScriptVersionResult> {
  const now = options.now ?? (() => new Date());
  return withVersionLock(
    options.root,
    options.accountId,
    options.sheetId,
    'script version record',
    now,
    async () => {
      const stamp = now().toISOString();
      // 锁内重读：拿到最新 revision 与全部版本，迟到判定与编号都基于此。
      const index = await readScriptVersionIndex(options.root, options.accountId, options.sheetId, now);

      if (options.origin === 'model' && options.expectedRevision !== undefined) {
        const humanAfter = index.versions.some(
          (version) => version.origin === 'human' && version.revision > options.expectedRevision!,
        );
        if (humanAfter) {
          return { dropped: true, reason: '后台迟到结果不覆盖人工修改', index, version: null };
        }
      }

      const revision = index.revision + 1;
      const versionId = versionIdFor(
        options.accountId,
        options.sheetId,
        revision,
        options.origin,
        options.content,
      );
      // 事实引用兜底：显式传入优先；模型稿按正文派生（供后续人工改动复核），
      // 人工稿继承上一版本已确认事实（不自我派生，否则永远无改动）。
      const factRefs =
        options.factRefs ??
        (options.origin === 'model'
          ? deriveFactRefs(options.content)
          : (index.versions.at(-1)?.fact_refs ?? []));
      const version: ScriptVersion = {
        schema_version: 1,
        version_id: versionId,
        sheet_id: options.sheetId,
        account_id: options.accountId,
        // 父版本：显式传入 > 上一选定 > 上一版本（线性历史）。
        parent_version_id:
          options.parentVersionId ??
          index.selected_version_id ??
          index.versions.at(-1)?.version_id ??
          null,
        origin: options.origin,
        author: options.author,
        content_ref: `${SCRIPT_VERSIONS_DIR}/${versionId}.md`,
        fact_refs: factRefs,
        revision,
        finalized: false,
        created_at: stamp,
      };
      const target = contentPath(options.root, options.accountId, options.sheetId, versionId);
      await mkdir(dirname(target), { recursive: true });
      await atomicWriteFile(target, options.content);
      const nextIndex = parseScriptVersionIndex({
        ...index,
        revision,
        versions: [...index.versions, version],
        updated_at: stamp,
      });
      await atomicWriteJson(
        resolveSheetPath(options.root, options.accountId, options.sheetId, SCRIPT_VERSIONS_INDEX, 'script_versions'),
        nextIndex,
      );
      return { dropped: false, reason: null, index: nextIndex, version };
    },
  );
}

/**
 * 选定/定稿某版本：该版本 finalized=true，其余取消。
 * 定稿状态本身由既有 sheet 状态机守卫（2_scripted），此处只维护版本索引。
 *
 * - 与记录共用 sheet 锁，避免与并发记录互相覆盖。
 * - 已确认事实被改动时默认拒绝（SCRIPT_FACT_REVIEW_REQUIRED），
 *   调用方核对后传 confirmFacts=true 才放行，绝不静默通过。
 */
export async function selectScriptVersion(
  options: {
    root: string;
    accountId: string;
    sheetId: string;
    versionId: string;
    confirmFacts?: boolean;
    now?: () => Date;
  },
): Promise<SelectVersionResult> {
  const now = options.now ?? (() => new Date());
  return withVersionLock(
    options.root,
    options.accountId,
    options.sheetId,
    'script version select',
    now,
    async () => {
      const stamp = now().toISOString();
      const index = await readScriptVersionIndex(options.root, options.accountId, options.sheetId, now);
      const target = index.versions.find((version) => version.version_id === options.versionId);
      if (target === undefined) {
        throw new MdeskError(SCRIPT_VERSION_INVALID, '脚本版本不存在', {
          remediation: '先从版本列表中选择',
          details: { version_id: options.versionId },
        });
      }
      const content = await readScriptVersionContent(
        options.root,
        options.accountId,
        options.sheetId,
        target.version_id,
      );
      const factChanges = checkFactsChanged(target.fact_refs, content);
      if (factChanges.length > 0 && options.confirmFacts !== true) {
        throw new MdeskError(SCRIPT_FACT_REVIEW_REQUIRED, '已确认事实被改动，需人工复核', {
          remediation: '核对事实后确认复核再定稿',
          details: { version_id: target.version_id, changes: factChanges },
        });
      }
      const nextIndex = parseScriptVersionIndex({
        ...index,
        selected_version_id: target.version_id,
        finalized: true,
        versions: index.versions.map((version) => ({
          ...version,
          finalized: version.version_id === target.version_id,
        })),
        updated_at: stamp,
      });
      await atomicWriteJson(
        resolveSheetPath(options.root, options.accountId, options.sheetId, SCRIPT_VERSIONS_INDEX, 'script_versions'),
        nextIndex,
      );
      const selected = nextIndex.versions.find((version) => version.version_id === target.version_id) as ScriptVersion;
      return { index: nextIndex, version: selected };
    },
  );
}

/**
 * 事实改动检测：每个已确认事实中的数字必须仍出现在正文里（数值 + 单位）。
 * - 中文数词与阿拉伯数字统一归一（「三小时」与「3 小时」等价），
 *   否则「三小时卖出三万份 → 两小时卖出两万份」这类改动会被漏检。
 * - 返回被改动的事实及缺失的数字原文；空数组表示无改动。
 */
export function checkFactsChanged(factRefs: readonly string[], content: string): FactChange[] {
  const contentKeys = new Set(
    factTokens(content).map((token) => `${String(token.value)}|${token.unit ?? ''}`),
  );
  const changes: FactChange[] = [];
  for (const fact of factRefs) {
    const missing: string[] = [];
    for (const token of factTokens(fact)) {
      if (!contentKeys.has(`${String(token.value)}|${token.unit ?? ''}`)) {
        missing.push(token.raw);
      }
    }
    if (missing.length > 0) {
      changes.push({ fact, missing_numbers: missing });
    }
  }
  return changes;
}

/** 提词稿导出（纯文本）：去掉 markdown 标题符号，保留自然段。 */
export function toTeleprompterText(markdown: string): string {
  return markdown
    .split(/\r?\n/)
    .map((line) => line.replace(/^#{1,6}\s*/, '').trimEnd())
    .filter((line) => line.trim().length > 0)
    .join('\n');
}

/**
 * 从文本提取“含数字的句子”作为默认事实引用（供人工稿复核）。
 * 跳过 markdown 标题行（标题常含 sheet_id 等非事实数字，不应进入复核）。
 */
export function deriveFactRefs(text: string): string[] {
  return text
    .split(/[\n。！？!?；;]/)
    .map((sentence) => sentence.trim())
    .filter(
      (sentence) =>
        sentence.length > 0 && !sentence.startsWith('#') && factTokens(sentence).length > 0,
    )
    .slice(0, 50);
}
