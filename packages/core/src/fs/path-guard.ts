import { lstatSync, readlinkSync } from 'node:fs';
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
 * parent/child 必须是已 resolve 的同一命名空间路径。
 */
export function isPathStrictlyInside(parent: string, child: string): boolean {
  if (child === parent) {
    return false;
  }
  const prefix = parent.endsWith(sep) ? parent : `${parent}${sep}`;
  return child.startsWith(prefix);
}

/** 包含或相等判断；跨盘/跨命名空间返回 false。 */
export function isPathInsideOrEqual(parent: string, child: string): boolean {
  const normalizedParent = resolve(parent);
  const normalizedChild = resolve(child);
  if (normalizedChild === normalizedParent) {
    return true;
  }
  const prefix = normalizedParent.endsWith(sep)
    ? normalizedParent
    : `${normalizedParent}${sep}`;
  return normalizedChild.startsWith(prefix);
}

function escapeError(label: string, message: string, reason: string): MdeskError {
  return new MdeskError('MD_PATH_ESCAPE', message, {
    remediation: '不要使用指向根/账号之外的符号链接、junction 或悬空链接',
    details: { field: label, reason },
  });
}

function assertRootDirectoryNotLink(rootAbs: string, label: string): void {
  const rootStat = lstatSync(rootAbs, { throwIfNoEntry: false });
  if (rootStat === undefined) {
    throw new MdeskError('MD_PATH_INVALID', `工作区根不存在（${label}）`, {
      details: { field: label },
    });
  }
  if (rootStat.isSymbolicLink()) {
    throw escapeError(label, '工作区根不得是符号链接或 junction', 'root_symlink');
  }
}

/**
 * 逐段 lstat/readlink 解析候选路径，不信 existsSync。
 * 悬空链接同样解析目标并做包含性校验；任何逃逸链接（含悬空）即 MD_PATH_ESCAPE。
 */
function assertNoEscapingLinks(
  anchorAbs: string,
  targetAbs: string,
  label: string,
  seen: Set<string> = new Set<string>(),
): void {
  if (!isPathInsideOrEqual(anchorAbs, targetAbs)) {
    throw escapeError(label, '路径链表目标逃逸账号/工作区根', 'link_target_outside');
  }
  const relativeTarget = targetAbs.slice(anchorAbs.length).replace(/^[\\/]+/, '');
  if (relativeTarget.length === 0) {
    return;
  }
  const segments = relativeTarget.split(sep).filter((segment) => segment.length > 0);
  let current = anchorAbs;
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index] as string;
    const next = join(current, segment);
    const metadata = lstatSync(next, { throwIfNoEntry: false });
    if (metadata === undefined) {
      return;
    }
    if (!metadata.isSymbolicLink()) {
      current = next;
      continue;
    }
    const linkTarget = readlinkSync(next);
    const resolvedTarget = resolve(dirname(next), linkTarget);
    if (seen.has(next)) {
      throw escapeError(label, '检测到循环符号链接', 'link_cycle');
    }
    seen.add(next);
    const remaining = segments.slice(index + 1);
    const substituted =
      remaining.length === 0 ? resolvedTarget : resolve(resolvedTarget, ...remaining);
    assertNoEscapingLinks(anchorAbs, substituted, label, seen);
    return;
  }
}

function accountAnchor(
  rootAbs: string,
  accountId: string,
  label: string,
): { anchorAbs: string; exists: boolean } {
  const expectedAccount = join(rootAbs, 'workspaces', accountId);
  const accountStat = lstatSync(expectedAccount, { throwIfNoEntry: false });
  if (accountStat === undefined) {
    return { anchorAbs: rootAbs, exists: false };
  }
  if (accountStat.isSymbolicLink()) {
    throw escapeError(label, '账号目录不得是符号链接或 junction', 'account_symlink');
  }
  return { anchorAbs: expectedAccount, exists: true };
}

/** 解析工作区根内路径（不含账号级隔离）。 */
export function resolveWorkspacePath(root: string, relativePath: string, label = 'path'): string {
  validateRelativePath(relativePath, label);
  const rootAbs = resolve(root);
  assertRootDirectoryNotLink(rootAbs, label);
  const candidateAbs = resolve(rootAbs, ...relativePath.split('/'));
  assertNoEscapingLinks(rootAbs, candidateAbs, label);
  return candidateAbs;
}

/**
 * 账号内路径唯一入口：字符串规则 + 逐段链接解析 + 账号/根包含性。
 * `relativePath` 不得包含 `..`；符号链接/junction 指向账号或根之外一律拒绝（含悬空）。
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
  assertRootDirectoryNotLink(rootAbs, label);
  const accountRootAbs = join(rootAbs, 'workspaces', accountId);
  const account = accountAnchor(rootAbs, accountId, label);
  const candidateAbs = resolve(accountRootAbs, ...relativePath.split('/'));
  assertNoEscapingLinks(rootAbs, candidateAbs, label);
  if (account.exists) {
    assertNoEscapingLinks(account.anchorAbs, candidateAbs, label);
  }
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