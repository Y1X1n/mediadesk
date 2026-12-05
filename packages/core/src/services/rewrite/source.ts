import { readFile, readdir } from 'node:fs/promises';
import { MdeskError } from '../../errors.js';
import {
  resolveAccountPath,
  resolveSheetPath,
  resolveWorkspacePath,
} from '../../fs/path-guard.js';
import { isAccountId, isSheetId } from '../../ids.js';
import { parseAuthorizedComment, type AuthorizedComment } from '../../schema/rewrite.js';
import { parseSheet } from '../../schema/sheet.js';

export interface RewriteSource {
  accountId: string;
  sheetId: string;
  text: string;
  comments: AuthorizedComment[];
}

export interface LoadRewriteSourceOptions {
  root: string;
  accountId?: string;
  sheetId: string;
  /** 直接提供原文时使用（不读 sheet），仍校验 ID 与评论授权。 */
  sourceText?: string;
  comments?: readonly unknown[];
}

function assertIds(accountId: string | undefined, sheetId: string): void {
  if (!isSheetId(sheetId)) {
    throw new MdeskError('MD_REWRITE_INVALID', 'sheet_id 格式非法', {
      remediation: '使用 YYYYMMDD_HHmmss_<4hex>',
      details: { field: 'sheet_id' },
    });
  }
  if (accountId !== undefined && !isAccountId(accountId)) {
    throw new MdeskError('MD_REWRITE_INVALID', 'account_id 格式非法', {
      details: { field: 'account_id' },
    });
  }
}

/** 只接受 official_api/user_export 且 authorized=true 的评论；其他来源直接拒绝。 */
export function assertAuthorizedComments(values: readonly unknown[] | undefined): AuthorizedComment[] {
  if (values === undefined || values.length === 0) {
    return [];
  }
  if (values.length > 50) {
    throw new MdeskError('MD_REWRITE_INVALID', '评论数量超过上限（50）', {
      details: { field: 'comments' },
    });
  }
  return values.map((value, index) => {
    try {
      return parseAuthorizedComment(value);
    } catch (error) {
      throw new MdeskError('MD_REWRITE_INVALID', '评论未授权或格式非法', {
        cause: error,
        remediation: '仅融合 official_api/user_export 且 authorized=true 的评论',
        details: { index },
      });
    }
  });
}

/** 扫描 workspaces 定位 sheet 所属账号；路径经 guard。 */
export async function findRewriteAccount(root: string, sheetId: string): Promise<string> {
  if (!isSheetId(sheetId)) {
    throw new MdeskError('MD_REWRITE_INVALID', 'sheet_id 格式非法', {
      details: { field: 'sheet_id' },
    });
  }
  return locateSheetAccount(root, sheetId);
}

async function locateSheetAccount(root: string, sheetId: string): Promise<string> {
  const directory = resolveWorkspacePath(root, 'workspaces', 'workspaces');
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    throw new MdeskError('MD_REWRITE_INVALID', '无法读取 workspaces', {
      cause: error,
      remediation: '检查工作区根',
    });
  }
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name, 'en'))) {
    if (!entry.isDirectory() || !isAccountId(entry.name)) {
      continue;
    }
    const sheetPath = resolveAccountPath(root, entry.name, `sheets/${sheetId}/sheet.json`, 'sheet');
    const text = await readFile(sheetPath, 'utf8').catch(() => undefined);
    if (text !== undefined) {
      return entry.name;
    }
  }
  throw new MdeskError('MD_REWRITE_INVALID', `找不到 sheet ${sheetId}`, {
    remediation: '确认 --sheet 与账号目录',
    details: { sheet_id: sheetId },
  });
}

/** 读取待改写原文与授权评论；未提供 sourceText 时读取 sheet 的 core_story。 */
export async function loadRewriteSource(
  options: LoadRewriteSourceOptions,
): Promise<RewriteSource> {
  assertIds(options.accountId, options.sheetId);
  const comments = assertAuthorizedComments(options.comments);
  if (options.sourceText !== undefined) {
    const text = options.sourceText.trim();
    if (text.length === 0) {
      throw new MdeskError('MD_REWRITE_INVALID', 'sourceText 不能为空', {
        details: { field: 'sourceText' },
      });
    }
    const accountId = options.accountId ?? (await locateSheetAccount(options.root, options.sheetId));
    return { accountId, sheetId: options.sheetId, text, comments };
  }
  const accountId = options.accountId ?? (await locateSheetAccount(options.root, options.sheetId));
  const sheetPath = resolveAccountPath(options.root, accountId, `sheets/${options.sheetId}/sheet.json`, 'sheet');
  const sheet = parseSheet(JSON.parse(await readFile(sheetPath, 'utf8')) as unknown);
  if (sheet.sheet_id !== options.sheetId || sheet.account_id !== accountId) {
    throw new MdeskError('MD_REWRITE_INVALID', 'sheet_id/account_id 与目录不一致', {
      details: { sheet_id: options.sheetId, account_id: accountId },
    });
  }
  const text = sheet.step1_brief.core_story.trim();
  if (text.length === 0) {
    throw new MdeskError('MD_REWRITE_INVALID', 'sheet 缺少 core_story', {
      remediation: '在 Step 1 补充真实素材后重试',
      details: { field: 'step1_brief.core_story' },
    });
  }
  return { accountId, sheetId: options.sheetId, text, comments };
}

export function rewriteReportPath(root: string, accountId: string, sheetId: string): string {
  return resolveSheetPath(root, accountId, sheetId, 'rewrite_report.json', 'rewrite_report');
}
