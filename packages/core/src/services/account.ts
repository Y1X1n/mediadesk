import { existsSync } from 'node:fs';
import { lstat, mkdir, readFile, readdir, rmdir, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { MdeskError } from '../errors.js';
import { atomicWriteJson } from '../fs/atomic-write.js';
import { acquireAccountLock, type LockHandle } from '../fs/lock.js';
import { resolveAccountPath, resolveWorkspacePath } from '../fs/path-guard.js';
import { assertAccountId, isAccountId } from '../ids.js';
import { redactText } from '../logger.js';
import { parseHandbook, type Handbook } from '../schema/handbook.js';

export const PERSONA_PLACEHOLDER = '（待补充）';

export type AccountMode = 1 | 2 | 3;

export const MODE_LABELS: Record<AccountMode, string> = {
  1: '创始人/门店IP引流',
  2: '个人垂直博主',
  3: '多账号矩阵起号',
};

export interface AccountPaths {
  account: string;
  handbook: string;
  corpus: string;
  sheets: string;
}

export interface AccountInitOptions {
  root: string;
  id: string;
  mode: number;
  name?: string;
  role?: string;
  audience?: string;
  cta?: string;
  matrixGroup?: string;
  /** 故障注入：目录创建后、handbook 原子写之前执行（测试回滚用）。 */
  hooks?: AccountInitHooks;
}

export interface AccountInitHooks {
  beforeHandbookWrite?: () => Promise<void> | void;
}

export interface AccountInitResult {
  accountId: string;
  mode: AccountMode;
  paths: AccountPaths;
  warnings: string[];
}

export interface AccountSummary {
  id: string;
  displayName: string;
  mode: AccountMode | null;
  modeLabel: string | null;
  matrixGroupId: string | null;
  sheetCount: number;
  valid: boolean;
  errors: string[];
}

export interface AccountListResult {
  accounts: AccountSummary[];
  invalid: number;
  errors: string[];
}

function rootError(message: string, cause?: unknown): MdeskError {
  return new MdeskError('MD_ROOT_NOT_WRITABLE', message, {
    cause,
    remediation: '检查 --root 及其父目录权限后重试',
  });
}

function describeError(error: unknown): string {
  if (error instanceof MdeskError) {
    return redactText(`${error.code}: ${error.message}`);
  }
  return redactText(error instanceof Error ? error.message : String(error));
}

function pathEscapeError(field: string, message: string): MdeskError {
  return new MdeskError('MD_PATH_ESCAPE', message, {
    remediation: '将目录恢复为账号内的真实目录，不要使用符号链接或 junction',
    details: { field },
  });
}

function assertMode(mode: number): asserts mode is AccountMode {
  if (mode !== 1 && mode !== 2 && mode !== 3) {
    throw new MdeskError('MD_SCHEMA_INVALID', '账号 mode 必须为 1、2 或 3', {
      remediation: '使用 --mode 1|2|3',
      details: { field: 'mode' },
    });
  }
}

function buildHandbook(options: AccountInitOptions & { mode: AccountMode }): Handbook {
  const matrixGroupId =
    options.mode === 3 ? (options.matrixGroup ?? options.id) : undefined;
  const input = {
    schema_version: 1,
    account_id: options.id,
    display_name: options.name ?? options.id,
    mode: options.mode,
    mode_label: MODE_LABELS[options.mode],
    ...(matrixGroupId === undefined ? {} : { matrix_group_id: matrixGroupId }),
    persona: {
      role: options.role ?? PERSONA_PLACEHOLDER,
      target_audience: options.audience ?? PERSONA_PLACEHOLDER,
      catchphrases: [],
      conversion_cta: options.cta ?? '',
      taboo_words: [],
    },
    editing_rules: {
      master_template: `templates/${options.id}_master`,
      hook_strategy: 'pull_climax_to_front',
      max_hook_sec: 3.5,
      target_duration_sec: [40, 85],
      max_static_shot_sec: 5,
      jump_cut_scale: 1.12,
      max_silence_ms: 350,
      keep_ambient_real_sound: true,
      subtitle_max_chars_per_line: 11,
      sfx_policy: 'minimal_realistic',
    },
    learned_patterns: [],
  };
  return parseHandbook(input);
}

interface PreparedRoot {
  rootAbs: string;
  workspacesAbs: string;
  createdRoot: boolean;
  createdWorkspaces: boolean;
}

async function ensureDirectory(path: string): Promise<void> {
  const metadata = await stat(path).catch(() => undefined);
  if (metadata !== undefined && !metadata.isDirectory()) {
    throw rootError('工作区根或 workspaces 路径不是目录');
  }
}

async function prepareRoot(root: string): Promise<PreparedRoot> {
  const rootAbs = resolve(root);
  const createdRoot = !existsSync(rootAbs);
  if (createdRoot) {
    try {
      await mkdir(rootAbs, { recursive: true });
    } catch (error) {
      throw rootError('无法创建工作区根目录', error);
    }
  } else {
    await ensureDirectory(rootAbs).catch((error) => {
      throw error instanceof MdeskError ? error : rootError('无法访问工作区根目录', error);
    });
  }

  const workspacesAbs = join(rootAbs, 'workspaces');
  const createdWorkspaces = !existsSync(workspacesAbs);
  if (createdWorkspaces) {
    try {
      await mkdir(workspacesAbs, { recursive: true });
    } catch (error) {
      if (createdRoot) {
        await rmdir(rootAbs).catch(() => undefined);
      }
      throw rootError('无法创建 workspaces 目录', error);
    }
  } else {
    await ensureDirectory(workspacesAbs).catch((error) => {
      throw error instanceof MdeskError ? error : rootError('无法访问 workspaces 目录', error);
    });
  }
  return { rootAbs, workspacesAbs, createdRoot, createdWorkspaces };
}

async function cleanupFailedInit(
  accountDir: string,
  prepared: PreparedRoot,
): Promise<void> {
  await rm(accountDir, { recursive: true, force: true }).catch(() => undefined);
  if (prepared.createdWorkspaces) {
    await rmdir(prepared.workspacesAbs).catch(() => undefined);
  }
  if (prepared.createdRoot) {
    await rmdir(prepared.rootAbs).catch(() => undefined);
  }
}

/**
 * 创建账号物理目录、handbook 与 corpus/sheets；失败时回滚本次新建目录。
 */
export async function initAccount(options: AccountInitOptions): Promise<AccountInitResult> {
  assertAccountId(options.id);
  const mode = options.mode;
  assertMode(mode);
  const handbook = buildHandbook({ ...options, mode });
  const prepared = await prepareRoot(options.root);
  const accountRelative = `workspaces/${options.id}`;
  const accountDir = join(prepared.workspacesAbs, options.id);

  let lock: LockHandle | undefined;
  let accountDirCreated = false;
  try {
    try {
      await mkdir(accountDir, { recursive: false });
      accountDirCreated = true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'EEXIST') {
        throw new MdeskError('MD_ACC_EXISTS', `账号 ${options.id} 已存在`, {
          remediation: '使用其他账号 ID 或先备份/移除现有账号目录',
          details: { accountId: options.id },
        });
      }
      throw rootError('无法创建账号目录', error);
    }

    lock = await acquireAccountLock({
      root: prepared.rootAbs,
      accountId: options.id,
      command: 'account init',
    });
    await mkdir(join(accountDir, 'corpus'), { recursive: false });
    await mkdir(join(accountDir, 'sheets'), { recursive: false });
    await options.hooks?.beforeHandbookWrite?.();
    const handbookPath = resolveAccountPath(
      prepared.rootAbs,
      options.id,
      'handbook.json',
      'handbook',
    );
    await atomicWriteJson(handbookPath, handbook);
    await lock.release().catch(() => undefined);
    lock = undefined;

    const warnings: string[] = [];
    const masterTemplate = join(prepared.rootAbs, 'templates', `${options.id}_master`);
    const templateMetadata = await stat(masterTemplate).catch(() => undefined);
    if (templateMetadata?.isDirectory() !== true) {
      warnings.push(
        `master_template 目录不存在：templates/${options.id}_master（S3 前可为空）`,
      );
    }

    return {
      accountId: options.id,
      mode,
      paths: {
        account: accountRelative,
        handbook: `${accountRelative}/handbook.json`,
        corpus: `${accountRelative}/corpus`,
        sheets: `${accountRelative}/sheets`,
      },
      warnings,
    };
  } catch (error) {
    if (lock !== undefined) {
      await lock.release().catch(() => undefined);
    }
    if (accountDirCreated) {
      await cleanupFailedInit(accountDir, prepared);
    } else if (prepared.createdWorkspaces || prepared.createdRoot) {
      await cleanupFailedInit(accountDir, prepared);
    }
    if (error instanceof MdeskError) {
      throw error;
    }
    throw new MdeskError('MD_IO_ATOMIC', '账号初始化失败', {
      cause: error,
      remediation: '检查目录权限后重试',
    });
  }
}

async function countSheets(rootAbs: string, accountId: string): Promise<number> {
  const sheetsPath = resolveAccountPath(rootAbs, accountId, 'sheets', 'sheets');
  let metadata;
  try {
    metadata = await lstat(sheetsPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return 0;
    }
    throw error;
  }
  if (metadata.isSymbolicLink()) {
    throw pathEscapeError('sheets', 'sheets 目录不得是符号链接或 junction');
  }
  if (!metadata.isDirectory()) {
    throw new MdeskError('MD_PATH_INVALID', 'sheets 路径不是目录', {
      remediation: '将 sheets 恢复为账号内的普通目录',
      details: { field: 'sheets' },
    });
  }
  const entries = await readdir(sheetsPath, { withFileTypes: true });
  return entries.filter((entry) => entry.isDirectory()).length;
}

function invalidSummary(id: string, errors: string[]): AccountSummary {
  return {
    id,
    displayName: id,
    mode: null,
    modeLabel: null,
    matrixGroupId: null,
    sheetCount: 0,
    valid: false,
    errors,
  };
}

/**
 * 只读读取单个账号：缺目录/非法 handbook 返回 valid=false + errors，不崩溃。
 */
export async function getAccount(root: string, id: string): Promise<AccountSummary> {
  assertAccountId(id);
  const rootAbs = resolve(root);
  const accountDir = join(rootAbs, 'workspaces', id);
  if (!existsSync(accountDir)) {
    return invalidSummary(id, ['账号目录不存在']);
  }
  let handbook: Handbook;
  try {
    const handbookPath = resolveAccountPath(rootAbs, id, 'handbook.json', 'handbook');
    const text = await readFile(handbookPath, 'utf8');
    let value: unknown;
    try {
      value = JSON.parse(text) as unknown;
    } catch {
      return invalidSummary(id, ['MD_SCHEMA_INVALID: handbook.json 不是合法 JSON']);
    }
    handbook = parseHandbook(value);
  } catch (error) {
    return invalidSummary(id, [describeError(error)]);
  }
  if (handbook.account_id !== id) {
    return invalidSummary(id, ['handbook.account_id 与账号目录不一致']);
  }
  let sheetCount: number;
  try {
    sheetCount = await countSheets(rootAbs, id);
  } catch (error) {
    return invalidSummary(id, [describeError(error)]);
  }
  return {
    id,
    displayName: handbook.display_name ?? id,
    mode: handbook.mode,
    modeLabel: handbook.mode_label ?? null,
    matrixGroupId: handbook.matrix_group_id ?? null,
    sheetCount,
    valid: true,
    errors: [],
  };
}

/**
 * 只读列出 workspaces 下账号；非法 ID/handbook 标记为 invalid，不写文件。
 */
export async function listAccounts(root: string): Promise<AccountListResult> {
  const rootAbs = resolve(root);
  const workspacesAbs = join(rootAbs, 'workspaces');
  let workspacesMetadata;
  try {
    workspacesMetadata = await lstat(workspacesAbs);
  } catch (error) {
    return {
      accounts: [],
      invalid: 0,
      errors: (error as NodeJS.ErrnoException).code === 'ENOENT' ? [] : [describeError(error)],
    };
  }
  if (workspacesMetadata.isSymbolicLink()) {
    return {
      accounts: [],
      invalid: 0,
      errors: [
        describeError(
          pathEscapeError('workspaces', 'workspaces 目录不得是符号链接或 junction'),
        ),
      ],
    };
  }
  try {
    resolveWorkspacePath(rootAbs, 'workspaces', 'workspaces');
  } catch (error) {
    return { accounts: [], invalid: 0, errors: [describeError(error)] };
  }

  let entries;
  try {
    entries = await readdir(workspacesAbs, { withFileTypes: true });
  } catch (error) {
    return {
      accounts: [],
      invalid: 0,
      errors: [describeError(error)],
    };
  }
  const accounts: AccountSummary[] = [];
  let invalid = 0;
  for (const entry of entries) {
    if (entry.isSymbolicLink()) {
      if (isAccountId(entry.name)) {
        accounts.push(
          invalidSummary(entry.name, [
            describeError(
              pathEscapeError('account', '账号目录不得是符号链接或 junction'),
            ),
          ]),
        );
        invalid += 1;
      }
      continue;
    }
    if (!entry.isDirectory()) {
      continue;
    }
    if (!isAccountId(entry.name)) {
      accounts.push(invalidSummary(entry.name, ['账号 ID 非法']));
      invalid += 1;
      continue;
    }
    const summary = await getAccount(rootAbs, entry.name);
    if (!summary.valid) {
      invalid += 1;
    }
    accounts.push(summary);
  }
  accounts.sort((left, right) => left.id.localeCompare(right.id, 'en'));
  return { accounts, invalid, errors: [] };
}