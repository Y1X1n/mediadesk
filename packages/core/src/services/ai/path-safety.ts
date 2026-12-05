import { lstat, realpath } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { MdeskError } from '../../errors.js';
import { isPathStrictlyInside } from '../../fs/path-guard.js';

function escapeError(label: string, message: string, reason: string): MdeskError {
  return new MdeskError('MD_PATH_ESCAPE', message, {
    remediation: '移除非期望的符号链接/junction，使用真实目录与文件',
    details: { field: label, reason },
  });
}

async function realDirectoryNotLink(path: string, label: string): Promise<string> {
  let metadata;
  try {
    metadata = await lstat(path);
  } catch (error) {
    throw new MdeskError('MD_PATH_INVALID', `${label} 不存在`, {
      cause: error,
      details: { field: label },
    });
  }
  if (metadata.isSymbolicLink()) {
    throw escapeError(label, `${label} 不得是符号链接或 junction`, 'base_symlink');
  }
  if (!metadata.isDirectory()) {
    throw new MdeskError('MD_PATH_INVALID', `${label} 不是目录`, {
      details: { field: label },
    });
  }
  return realpath(path);
}

/**
 * 逐段 lstat 拒绝 base 与 target 之间的链接（含悬空），
 * 并要求 target 是真实文件（默认）。
 */
async function assertNoLinksUnderBase(
  baseAbs: string,
  targetAbs: string,
  label: string,
  requireFile: boolean,
): Promise<void> {
  if (!isPathStrictlyInside(baseAbs, targetAbs)) {
    throw escapeError(label, '候选路径不在安全根内', 'outside_base');
  }
  const rel = relative(baseAbs, targetAbs);
  const segments = rel.split(sep).filter((segment) => segment.length > 0);
  if (segments.length === 0) {
    throw escapeError(label, '候选路径不能等于安全根', 'equals_base');
  }
  let current = baseAbs;
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index] as string;
    const next = join(current, segment);
    const metadata = await lstat(next).catch(() => undefined);
    if (metadata === undefined) {
      throw new MdeskError('MD_PATH_INVALID', '候选路径不存在', {
        details: { field: label },
      });
    }
    if (metadata.isSymbolicLink()) {
      throw escapeError(label, '候选路径包含符号链接或 junction', 'candidate_symlink');
    }
    const isLast = index === segments.length - 1;
    if (isLast) {
      if (requireFile && !metadata.isFile()) {
        throw new MdeskError('MD_PATH_INVALID', '候选必须是真实文件', {
          details: { field: label },
        });
      }
      if (!requireFile && !metadata.isDirectory()) {
        throw new MdeskError('MD_PATH_INVALID', '候选必须是真实目录', {
          details: { field: label },
        });
      }
    } else if (!metadata.isDirectory()) {
      throw new MdeskError('MD_PATH_INVALID', '候选父路径必须是真实目录', {
        details: { field: label },
      });
    }
    current = next;
  }
}

export interface AssertRealFileOptions {
  baseAbs: string;
  targetAbs: string;
  label: string;
  /** 可选的工作区根；要求 base 真实路径严格位于其中。 */
  rootAbs?: string;
  requireFile?: boolean;
}

/** base/target 真实路径包含性 + 逐段 lstat 拒绝链接。 */
export async function assertRealPathWithin(options: AssertRealFileOptions): Promise<void> {
  const baseAbs = resolve(options.baseAbs);
  const targetAbs = resolve(options.targetAbs);
  const realBase = await realDirectoryNotLink(baseAbs, options.label);
  if (options.rootAbs !== undefined) {
    const realRoot = await realpath(resolve(options.rootAbs));
    if (!isPathStrictlyInside(realRoot, realBase)) {
      throw escapeError(options.label, '安全根真实路径不在工作区根内', 'base_outside_root');
    }
  }
  await assertNoLinksUnderBase(baseAbs, targetAbs, options.label, options.requireFile ?? true);
  const realTarget = await realpath(targetAbs);
  if (!isPathStrictlyInside(realBase, realTarget)) {
    throw escapeError(options.label, '候选真实路径不在安全根内', 'target_outside_base');
  }
}

export function publicPoolRoot(rootAbs: string): string {
  return join(rootAbs, 'public_pool');
}