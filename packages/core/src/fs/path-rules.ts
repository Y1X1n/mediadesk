import { posix, win32 } from 'node:path';

export const MAX_RELATIVE_PATH_LENGTH = 240;

// eslint-disable-next-line no-control-regex -- 路径规则必须显式拒绝控制字符
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;
const DRIVE_PREFIX = /^[A-Za-z]:/;
const WINDOWS_RESERVED = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
]);

export type RelativePathProblemKind =
  | 'empty'
  | 'too-long'
  | 'absolute'
  | 'backslash'
  | 'control-character'
  | 'empty-segment'
  | 'dot-segment'
  | 'parent-segment'
  | 'trailing-dot-or-space'
  | 'windows-reserved-name';

export interface RelativePathProblem {
  kind: RelativePathProblemKind;
  segment?: string;
}

function isWindowsReservedName(segment: string): boolean {
  const base = segment.split('.')[0]?.toUpperCase();
  return base !== undefined && WINDOWS_RESERVED.has(base);
}

/**
 * 纯字符串规则（DEV_SPEC §4.9），供 Schema 与 path-guard 共用。
 * 真正的根包含性/符号链接校验在 path-guard 中完成。
 */
export function findRelativePathProblem(value: string): RelativePathProblem | null {
  if (value.length === 0) {
    return { kind: 'empty' };
  }
  if (value.length > MAX_RELATIVE_PATH_LENGTH) {
    return { kind: 'too-long' };
  }
  if (posix.isAbsolute(value) || win32.isAbsolute(value) || DRIVE_PREFIX.test(value)) {
    return { kind: 'absolute' };
  }
  if (value.includes('\\')) {
    return { kind: 'backslash' };
  }
  if (CONTROL_CHARACTER.test(value)) {
    return { kind: 'control-character' };
  }
  for (const segment of value.split('/')) {
    if (segment.length === 0) {
      return { kind: 'empty-segment' };
    }
    if (segment === '.') {
      return { kind: 'dot-segment' };
    }
    if (segment === '..') {
      return { kind: 'parent-segment', segment };
    }
    if (segment.endsWith('.') || segment.endsWith(' ')) {
      return { kind: 'trailing-dot-or-space', segment };
    }
    if (isWindowsReservedName(segment)) {
      return { kind: 'windows-reserved-name', segment };
    }
  }
  return null;
}

/**
 * 家目录相对路径（唯一例外：providers.token_cache_path），必须形如 ~/...
 */
export function findHomeRelativePathProblem(value: string): RelativePathProblem | null {
  if (!value.startsWith('~/')) {
    return { kind: 'absolute' };
  }
  return findRelativePathProblem(value.slice(2));
}