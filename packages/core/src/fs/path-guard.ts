import { existsSync, realpathSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { MdeskError } from '../errors.js';
import { assertAccountId, assertSheetId } from '../ids.js';
import { findRelativePathProblem, type RelativePathProblem } from './path-rules.js';

function toPathError(problem: RelativePathProblem, label: string): MdeskError {
  const code =
    problem.kind === 'absolute'
      ? 'MD_PATH_ABSOLUTE'
      : problem.kind === 'parent-segment'
        ? 'MD_PATH_ESCAPE'
        : 'MD_PATH_INVALID';
  return new MdeskError(code, `非法相对路径（${label}）`, {
    remediation: '使用工作区根相对 POSIX 路径；禁止绝对路径、..、反斜杠与 Windows 保留名',
    details: { field: label, reason: problem.kind, segment: problem.segment },
  });
}

/** 校验工作区相对 POSIX 路径的字符串规则；失败抛 MdeskError。 */
export function validateRelativePath(value: string, label = 'path'): void {
  const problem = findRelativePathProblem(value);
  if (problem !== null) {
    throw toPathError(problem, label);
  }
}

/**
 * 严格包含判断（child 必须在 parent 之内，不含相等）。
 * parent/child 必须是已 resolve/realpath 的同一命名空间路径。
 */
export function isPathStrictlyInside(parent: string, child: string): boolean {
  if (child === parent) {
    return false;
  }
  const prefix = parent.endsWith(sep) ? parent : `${parent}${sep}`;
  return child.startsWith(prefix);
}

function realpathOrThrow(target: string, label: string): string {
  try {
    return realpathSync(target);
  } catch (error) {
    throw new MdeskError('MD_PATH_INVALID', `无法解析真实路径（${label}）`, {
      cause: error,
      details: { field: label },
    });
  }
}

interface NearestRealPath {
  realPath: string;
  existed: boolean;
}

function realpathNearestExisting(target: string): NearestRealPath {
  let current = target;
  let existed = true;
  while (!existsSync(current)) {
    current = dirname(current);
    existed = false;
  }
  return { realPath: realpathOrThrow(current, 'nearest_parent'), existed };
}

function resolveContained(
  realRoot: string,
  accountId: string | undefined,
  candidateAbs: string,
  label: string,
): void {
  let realAnchor = realRoot;
  if (accountId !== undefined) {
    const expectedAccount = join(realRoot, 'workspaces', accountId);
    if (existsSync(expectedAccount)) {
      const realAccount = realpathOrThrow(expectedAccount, 'account_root');
      if (realAccount !== expectedAccount) {
        throw new MdeskError('MD_PATH_ESCAPE', '账号目录不得是符号链接', {
          remediation: '将账号目录恢复为 workspaces 下的真实目录',
          details: { field: label },
        });
      }
      realAnchor = realAccount;
    }
  }
  const nearest = realpathNearestExisting(candidateAbs);
  const insideForNew = nearest.realPath === realAnchor || isPathStrictlyInside(realAnchor, nearest.realPath);
  const inside = nearest.existed ? isPathStrictlyInside(realAnchor, nearest.realPath) : insideForNew;
  if (!inside) {
    throw new MdeskError('MD_PATH_ESCAPE', '路径真实位置逃逸账号/工作区根', {
      remediation: '不要使用指向根外的符号链接或 junction',
      details: { field: label, existed: nearest.existed },
    });
  }
}

/** 解析工作区根内路径（不含账号级隔离）。 */
export function resolveWorkspacePath(root: string, relativePath: string, label = 'path'): string {
  validateRelativePath(relativePath, label);
  const rootAbs = resolve(root);
  const realRoot = realpathOrThrow(rootAbs, 'root');
  const candidateAbs = resolve(rootAbs, ...relativePath.split('/'));
  resolveContained(realRoot, undefined, candidateAbs, label);
  return candidateAbs;
}

/**
 * 账号内路径唯一入口：先校验 accountId 与相对路径，再做 lexical + realpath 包含性检查。
 * `relativePath` 不得包含 `..`；符号链接/junction 指向账号或根之外一律拒绝。
 */
export function resolveAccountPath(
  root: string,
  accountId: string,
  relativePath: string,
  label = 'path',
): string {
  assertAccountId(accountId);
  validateRelativePath(relativePath, label);
  const rootAbs = resolve(root);
  const realRoot = realpathOrThrow(rootAbs, 'root');
  const accountRootAbs = resolve(rootAbs, 'workspaces', accountId);
  const candidateAbs = resolve(accountRootAbs, ...relativePath.split('/'));
  resolveContained(realRoot, accountId, candidateAbs, label);
  return candidateAbs;
}

/** 构造并校验账号内 sheets/{sheetId}/... 相对路径。 */
export function sheetRelativePath(sheetId: string, relativePath: string, label = 'path'): string {
  assertSheetId(sheetId);
  validateRelativePath(relativePath, label);
  return `sheets/${sheetId}/${relativePath}`;
}

export function resolveSheetPath(
  root: string,
  accountId: string,
  sheetId: string,
  relativePath: string,
  label = 'path',
): string {
  return resolveAccountPath(root, accountId, sheetRelativePath(sheetId, relativePath, label), label);
}

export function accountLockPath(root: string, accountId: string): string {
  return resolveAccountPath(root, accountId, '.lock', '.lock');
}

export function sheetLockPath(root: string, accountId: string, sheetId: string): string {
  return resolveSheetPath(root, accountId, sheetId, '.lock', '.lock');
}