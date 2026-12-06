import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { defaultJianyingDir } from '@mediadesk/core';
import { JIANYING_DIR_NOT_FOUND, renderError } from '../errors.js';

export const JIANYING_DIR_ENV = 'JIANYING_DRAFT_DIR';

export interface DraftLocatorOptions {
  /** 配置覆盖（最高优先级）；相对路径按 cwd 解析。 */
  overrideDir?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  homeDir?: string;
}

export interface DraftLocatorResult {
  dir: string;
  source: 'override' | 'env' | 'default';
}

function homeDirOf(options: DraftLocatorOptions): string {
  return (
    options.homeDir ??
    (options.env?.['USERPROFILE'] ?? options.env?.['HOME'] ?? process.env['USERPROFILE'] ?? process.env['HOME'] ?? '')
  );
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * 定位剪映草稿根目录：配置覆盖 > JIANYING_DRAFT_DIR > 平台默认。
 * 只读探测，不创建/修改目录；找不到返回 MD_JIANYING_DIR_NOT_FOUND。
 */
export async function locateDraftRoot(options: DraftLocatorOptions = {}): Promise<DraftLocatorResult> {
  const candidates: Array<{ dir: string; source: DraftLocatorResult['source'] }> = [];
  if (options.overrideDir !== undefined && options.overrideDir.trim() !== '') {
    candidates.push({ dir: options.overrideDir, source: 'override' });
  }
  const envDir = (options.env ?? process.env)[JIANYING_DIR_ENV];
  if (envDir !== undefined && envDir.trim() !== '') {
    candidates.push({ dir: envDir, source: 'env' });
  }
  const platform = options.platform ?? process.platform;
  const defaultDir = defaultJianyingDir(homeDirOf(options), platform);
  if (defaultDir !== undefined) {
    candidates.push({ dir: defaultDir, source: 'default' });
  }
  for (const candidate of candidates) {
    if (await isDirectory(candidate.dir)) {
      return candidate;
    }
  }
  throw renderError(JIANYING_DIR_NOT_FOUND, '未找到剪映草稿目录', {
    remediation: `安装剪映，或通过配置/环境变量 ${JIANYING_DIR_ENV} 指定草稿根目录；仍不可用时仅输出 MP4`,
    details: {
      tried: candidates.map((candidate) => candidate.source),
      mp4_retained: true,
    },
  });
}

export interface DraftSummary {
  name: string;
  dir: string;
  hasDraftContent: boolean;
}

/** 只读枚举草稿目录（子目录 + 是否含 draft_content.json）。 */
export async function listDrafts(rootDir: string): Promise<DraftSummary[]> {
  let entries;
  try {
    entries = await readdir(rootDir, { withFileTypes: true });
  } catch (error) {
    throw renderError(JIANYING_DIR_NOT_FOUND, '剪映草稿目录不可读', {
      cause: error,
      remediation: '检查目录权限或改用其他草稿目录',
      details: { dir: rootDir, mp4_retained: true },
    });
  }
  const drafts: DraftSummary[] = [];
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name, 'en'))) {
    if (!entry.isDirectory()) {
      continue;
    }
    const dir = join(rootDir, entry.name);
    drafts.push({ name: entry.name, dir, hasDraftContent: await fileExists(join(dir, 'draft_content.json')) });
  }
  return drafts;
}

async function fileExists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/** 在草稿根目录中按名称查找草稿目录（只读）。 */
export async function findDraftByName(rootDir: string, name: string): Promise<DraftSummary | undefined> {
  const drafts = await listDrafts(rootDir);
  return drafts.find((draft) => draft.name === name);
}
