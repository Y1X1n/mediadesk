import { existsSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, normalize, relative, resolve, sep } from 'node:path';
import { PathTraversalError } from './errors.js';

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
}

/**
 * 路径守卫：所有项目内相对路径读写必须经过它，阻止 `..` 逃逸与 symlink 逃逸。
 */
export class PathGuard {
  private readonly root: string;
  private readonly rootReal: string;

  constructor(root: string) {
    this.root = resolve(root);
    this.rootReal = existsSync(this.root) ? realpathSync(this.root) : this.root;
  }

  get rootPath(): string {
    return this.root;
  }

  resolve(relPath: string): string {
    if (typeof relPath !== 'string' || relPath.length === 0 || relPath.includes('\0')) {
      throw new PathTraversalError('非法路径：路径为空或包含非法字符。');
    }
    if (isAbsolute(relPath) || /^[a-zA-Z]:/.test(relPath) || relPath.startsWith('\\\\')) {
      throw new PathTraversalError(`拒绝绝对路径：${relPath}`);
    }
    const normalized = normalize(relPath);
    if (normalized === '..' || normalized.startsWith(`..${sep}`)) {
      throw new PathTraversalError(`检测到路径穿越：${relPath}`);
    }
    const target = resolve(this.root, normalized);
    if (!isInside(this.root, target)) {
      throw new PathTraversalError(`路径越界：${relPath}`);
    }
    this.assertNoSymlinkEscape(target);
    return target;
  }

  private assertNoSymlinkEscape(target: string): void {
    let cursor = target;
    while (!existsSync(cursor)) {
      const parent = resolve(cursor, '..');
      if (parent === cursor) {
        return;
      }
      cursor = parent;
    }
    const real = realpathSync(cursor);
    const compareRoot = existsSync(this.root) ? this.rootReal : this.root;
    if (real !== compareRoot && !isInside(compareRoot, real)) {
      throw new PathTraversalError(`检测到符号链接逃逸：${target}`);
    }
    if (statSync(cursor).isDirectory() && !isInside(compareRoot, real)) {
      throw new PathTraversalError(`目录越界：${target}`);
    }
  }

  assertInside(absPath: string): void {
    const resolved = resolve(absPath);
    if (!isInside(this.root, resolved)) {
      throw new PathTraversalError(`路径不在允许的根目录内：${absPath}`);
    }
  }
}

export function createPathGuard(root: string): PathGuard {
  return new PathGuard(root);
}
