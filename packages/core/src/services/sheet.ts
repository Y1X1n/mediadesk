import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, mkdir, readFile, realpath, rmdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { MdeskError, isMdeskError } from '../errors.js';
import { atomicWriteJson } from '../fs/atomic-write.js';
import { acquireAccountLock, type LockHandle } from '../fs/lock.js';
import {
  isPathStrictlyInside,
  resolveAccountPath,
  resolveWorkspacePath,
} from '../fs/path-guard.js';
import { CORPUS_ID_PATTERN, isSheetId } from '../ids.js';
import { parseCorpusMeta } from '../schema/corpus.js';
import { parseSheet, type GoalType, type Sheet } from '../schema/sheet.js';
import { getAccount } from './account.js';

export const FRAMEWORK_PREFIX = 'public_pool/frameworks/';
export const MAX_IDEA_LENGTH = 2000;
const MAX_SHEET_ID_ATTEMPTS = 10;
const MAX_CORPUS_REFS = 10;
const LOCK_WAIT_ATTEMPTS = 50;
const LOCK_WAIT_MS = 10;

export interface CreateSheetOptions {
  root: string;
  accountId: string;
  idea: string;
  goal?: GoalType | undefined;
  framework?: string | undefined;
  corpusIds?: string[] | undefined;
  now?: (() => Date) | undefined;
  sheetIdFactory?: ((date: Date) => string) | undefined;
  hooks?: CreateSheetHooks | undefined;
}

export interface CreateSheetHooks {
  /** 故障注入：sheet 目录创建后、sheet.json 原子写之前执行（测试回滚用）。 */
  beforeSheetWrite?: () => Promise<void> | void;
}

export interface CreateSheetResult {
  sheetId: string;
  accountId: string;
  status: '1_brief';
  path: string;
  sheet: Sheet;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function defaultSheetId(date: Date): string {
  const stamp = [
    String(date.getFullYear()).padStart(4, '0'),
    pad2(date.getMonth() + 1),
    pad2(date.getDate()),
    pad2(date.getHours()),
    pad2(date.getMinutes()),
    pad2(date.getSeconds()),
  ].join('');
  return `${stamp.slice(0, 8)}_${stamp.slice(8)}_${randomBytes(2).toString('hex')}`;
}

function ideaError(message: string): MdeskError {
  return new MdeskError('MD_SHEET_INVALID_IDEA', message, {
    remediation: '提供 1–2000 字的真实素材',
  });
}

function frameworkNotFound(framework: string, cause?: unknown): MdeskError {
  return new MdeskError('MD_SHEET_FRAMEWORK_NOT_FOUND', 'framework 不存在或不在公海框架目录下', {
    cause,
    remediation: `提供 ${FRAMEWORK_PREFIX} 下真实存在的相对路径`,
    details: { framework },
  });
}

function corpusNotFound(corpusId: string, cause?: unknown): MdeskError {
  return new MdeskError('MD_SHEET_CORPUS_NOT_FOUND', '语料不存在或不属于当前账号', {
    cause,
    remediation: '先运行 mdesk corpus add 并确认 --corpus 属于当前账号',
    details: { corpusId },
  });
}

function stableAccountErrorCodes(errors: string[]): string[] {
  return [
    ...new Set(
      errors.map((entry) => /^MD_[A-Z0-9_]+/.exec(entry)?.[0] ?? 'MD_ACC_INVALID'),
    ),
  ];
}

function normalizeIdea(idea: string): string {
  const trimmed = idea.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_IDEA_LENGTH) {
    throw ideaError(
      trimmed.length === 0 ? 'idea 不能为空' : `idea 超过 ${MAX_IDEA_LENGTH} 字`,
    );
  }
  return trimmed;
}

function normalizeGoal(goal: GoalType | undefined): GoalType | null {
  if (goal === undefined) {
    return null;
  }
  if (goal !== 'traffic' && goal !== 'persona' && goal !== 'conversion') {
    throw new MdeskError('MD_SCHEMA_INVALID', 'goal 必须为 traffic/persona/conversion', {
      remediation: '使用 --goal traffic|persona|conversion',
      details: { field: 'goal' },
    });
  }
  return goal;
}

async function validateFramework(root: string, framework: string | undefined): Promise<string | null> {
  if (framework === undefined) {
    return null;
  }
  if (!framework.startsWith(FRAMEWORK_PREFIX) || framework.length === FRAMEWORK_PREFIX.length) {
    throw frameworkNotFound(framework);
  }
  let absolute: string;
  try {
    absolute = resolveWorkspacePath(root, framework, 'framework');
  } catch (error) {
    throw frameworkNotFound(framework, error);
  }

  try {
    const rootAbs = resolve(root);
    const segments = framework.split('/');
    let current = rootAbs;
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index] as string;
      const next = join(current, segment);
      const metadata = await lstat(next);
      if (metadata.isSymbolicLink()) {
        throw new Error('framework 路径包含符号链接或 junction');
      }
      const isLast = index === segments.length - 1;
      if (isLast ? !metadata.isFile() : !metadata.isDirectory()) {
        throw new Error('framework 必须是 frameworks 下的真实文件');
      }
      current = next;
    }

    const realRoot = await realpath(rootAbs);
    const realFrameworkRoot = await realpath(join(rootAbs, 'public_pool', 'frameworks'));
    if (!isPathStrictlyInside(realRoot, realFrameworkRoot)) {
      throw new Error('frameworks 真实路径不在工作区根内');
    }
    const realCandidate = await realpath(absolute);
    if (!isPathStrictlyInside(realFrameworkRoot, realCandidate)) {
      throw new Error('framework 真实路径不在 frameworks 目录内');
    }
  } catch (error) {
    throw frameworkNotFound(framework, error);
  }
  return framework;
}

async function validateCorpusIds(
  root: string,
  accountId: string,
  corpusIds: string[] | undefined,
): Promise<string[]> {
  if (corpusIds === undefined) {
    return [];
  }
  const unique: string[] = [];
  for (const corpusId of corpusIds) {
    if (!unique.includes(corpusId)) {
      unique.push(corpusId);
    }
  }
  if (unique.length > MAX_CORPUS_REFS) {
    throw new MdeskError('MD_SCHEMA_INVALID', `--corpus 最多 ${MAX_CORPUS_REFS} 个`, {
      remediation: '减少引用的语料数量',
      details: { field: 'hit_corpus_ids' },
    });
  }
  for (const corpusId of unique) {
    if (!CORPUS_ID_PATTERN.test(corpusId)) {
      throw corpusNotFound(corpusId);
    }
    try {
      const metaPath = resolveAccountPath(
        root,
        accountId,
        `corpus/${corpusId}.meta.json`,
        'corpus_meta',
      );
      const meta = parseCorpusMeta(JSON.parse(await readFile(metaPath, 'utf8')) as unknown);
      if (meta.account_id !== accountId || meta.corpus_id !== corpusId) {
        throw corpusNotFound(corpusId);
      }
    } catch (error) {
      if (isMdeskError(error) && error.code === 'MD_SHEET_CORPUS_NOT_FOUND') {
        throw error;
      }
      throw corpusNotFound(corpusId, error);
    }
  }
  return unique;
}

function buildSheet(
  sheetId: string,
  accountId: string,
  idea: string,
  goal: GoalType | null,
  framework: string | null,
  corpusIds: string[],
  now: Date,
): Sheet {
  const iso = now.toISOString();
  return parseSheet({
    schema_version: 1,
    sheet_id: sheetId,
    account_id: accountId,
    status: '1_brief',
    created_at: iso,
    updated_at: iso,
    status_history: [{ from: null, to: '1_brief', at: iso }],
    step1_brief: {
      goal_type: goal,
      core_story: idea,
      framework_ref: framework,
      hit_corpus_ids: corpusIds,
      confirmed_at: null,
    },
  });
}

async function reserveSheetDirectory(
  root: string,
  accountId: string,
  sheetsDir: string,
  now: Date,
  factory: (date: Date) => string,
): Promise<{ sheetId: string; sheetDir: string }> {
  for (let attempt = 0; attempt < MAX_SHEET_ID_ATTEMPTS; attempt += 1) {
    const sheetId = factory(now);
    if (!isSheetId(sheetId)) {
      continue;
    }
    const sheetDir = resolveAccountPath(
      root,
      accountId,
      `sheets/${sheetId}`,
      'sheet_dir',
    );
    if (sheetDir === sheetsDir) {
      continue;
    }
    try {
      await mkdir(sheetDir, { recursive: false });
      return { sheetId, sheetDir };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        continue;
      }
      throw new MdeskError('MD_IO_ATOMIC', '无法创建制片单目录', {
        cause: error,
        remediation: '检查 sheets 目录权限后重试',
      });
    }
  }
  throw new MdeskError('MD_IO_ATOMIC', '无法生成唯一 sheet_id', {
    remediation: '稍后重试或清理冲突目录',
  });
}

async function acquireSheetLock(
  root: string,
  accountId: string,
): Promise<LockHandle> {
  for (let attempt = 0; attempt < LOCK_WAIT_ATTEMPTS; attempt += 1) {
    try {
      return await acquireAccountLock({
        root,
        accountId,
        command: 'sheet new',
      });
    } catch (error) {
      const busy = isMdeskError(error) && error.code === 'MD_LOCK_BUSY';
      if (!busy || attempt === LOCK_WAIT_ATTEMPTS - 1) {
        throw error;
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, LOCK_WAIT_MS));
    }
  }
  throw new MdeskError('MD_LOCK_BUSY', '锁被占用', {
    remediation: '等待其他进程释放锁后重试',
  });
}

/**
 * 创建 1_brief 制片单：账号锁 + sheets/{id} 排他创建 + 原子写 sheet.json。
 */
export async function createSheet(options: CreateSheetOptions): Promise<CreateSheetResult> {
  const idea = normalizeIdea(options.idea);
  const goal = normalizeGoal(options.goal);
  const account = await getAccount(options.root, options.accountId);
  if (!account.valid) {
    throw new MdeskError(
      'MD_ACC_NOT_FOUND',
      `账号 ${options.accountId} 不存在或 handbook 非法`,
      {
        remediation: '先运行 mdesk account init',
        details: { errors: stableAccountErrorCodes(account.errors) },
      },
    );
  }
  const framework = await validateFramework(options.root, options.framework);
  const now = options.now?.() ?? new Date();
  const factory = options.sheetIdFactory ?? defaultSheetId;

  let lock: LockHandle | undefined;
  let sheetDir: string | undefined;
  let sheetsDirCreated = false;
  try {
    lock = await acquireSheetLock(options.root, options.accountId);
    const corpusIds = await validateCorpusIds(options.root, options.accountId, options.corpusIds);
    const sheetsDir = resolveAccountPath(options.root, options.accountId, 'sheets', 'sheets_dir');
    sheetsDirCreated = !existsSync(sheetsDir);
    await mkdir(sheetsDir, { recursive: true });

    const reserved = await reserveSheetDirectory(
      options.root,
      options.accountId,
      sheetsDir,
      now,
      factory,
    );
    sheetDir = reserved.sheetDir;
    const sheet = buildSheet(
      reserved.sheetId,
      options.accountId,
      idea,
      goal,
      framework,
      corpusIds,
      now,
    );
    const sheetPath = resolveAccountPath(
      options.root,
      options.accountId,
      `sheets/${reserved.sheetId}/sheet.json`,
      'sheet',
    );
    await options.hooks?.beforeSheetWrite?.();
    await atomicWriteJson(sheetPath, sheet);
    await lock.release().catch(() => undefined);
    lock = undefined;

    return {
      sheetId: reserved.sheetId,
      accountId: options.accountId,
      status: '1_brief',
      path: `workspaces/${options.accountId}/sheets/${reserved.sheetId}`,
      sheet,
    };
  } catch (error) {
    if (sheetDir !== undefined) {
      await rm(sheetDir, { recursive: true, force: true }).catch(() => undefined);
    }
    if (sheetsDirCreated) {
      await rmdir(join(options.root, 'workspaces', options.accountId, 'sheets')).catch(
        () => undefined,
      );
    }
    if (isMdeskError(error)) {
      throw error;
    }
    throw new MdeskError('MD_IO_ATOMIC', '制片单创建失败', {
      cause: error,
      remediation: '检查目录权限后重试',
    });
  } finally {
    if (lock !== undefined) {
      await lock.release().catch(() => undefined);
    }
  }
}