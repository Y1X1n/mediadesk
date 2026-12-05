import { readdir, readFile } from 'node:fs/promises';
import {
  isAccountId,
  isSheetId,
  parseSheet,
  resolveAccountPath,
  resolveWorkspacePath,
  type Sheet,
} from '@mediadesk/core';
import { asrError, ASR_INPUT, ASR_SHEET_NOT_FOUND } from './errors.js';

export interface SheetReference {
  accountId: string;
  sheet: Sheet;
  sheetDir: string;
  sheetPath: string;
  sheetRelativeDir: string;
}

/** 按 sheet_id 扫描工作区账号；路径经 resolveAccountPath 守卫。 */
export async function findSheetForAsr(root: string, sheetId: string): Promise<SheetReference> {
  if (!isSheetId(sheetId)) {
    throw asrError(ASR_INPUT, 'sheet_id 格式非法', {
      remediation: '使用 YYYYMMDD_HHmmss_<4hex> 形式的制片单 ID',
      details: { field: 'sheet_id' },
    });
  }
  let entries;
  try {
    // 先经 core path-guard 解析 workspaces，再扫描账号目录。
    const workspaces = resolveWorkspacePath(root, 'workspaces', 'workspaces');
    entries = await readdir(workspaces, { withFileTypes: true });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'MD_PATH_ESCAPE') {
      throw error;
    }
    throw asrError(ASR_SHEET_NOT_FOUND, `制片单不存在: ${sheetId}`, {
      details: { sheet_id: sheetId },
    });
  }
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name, 'en'))) {
    if (!entry.isDirectory() || !isAccountId(entry.name)) {
      continue;
    }
    const sheetDir = resolveAccountPath(root, entry.name, `sheets/${sheetId}`, 'sheet_dir');
    const sheetPath = resolveAccountPath(
      root,
      entry.name,
      `sheets/${sheetId}/sheet.json`,
      'sheet',
    );
    let text: string;
    try {
      text = await readFile(sheetPath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        continue;
      }
      throw asrError(ASR_INPUT, '制片单文件不可读', {
        cause: error,
        remediation: '检查 sheet.json 权限',
        details: { sheet_id: sheetId },
      });
    }
    let sheet: Sheet;
    try {
      sheet = parseSheet(JSON.parse(text) as unknown);
    } catch (error) {
      throw asrError(ASR_INPUT, 'sheet.json 非法', {
        cause: error,
        remediation: '修复制片单契约后重试',
        details: { sheet_id: sheetId },
      });
    }
    if (sheet.sheet_id !== sheetId || sheet.account_id !== entry.name) {
      continue;
    }
    return {
      accountId: entry.name,
      sheet,
      sheetDir,
      sheetPath,
      sheetRelativeDir: `workspaces/${entry.name}/sheets/${sheetId}`,
    };
  }
  throw asrError(ASR_SHEET_NOT_FOUND, `制片单不存在: ${sheetId}`, {
    details: { sheet_id: sheetId },
  });
}
