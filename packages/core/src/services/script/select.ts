import { readdir, readFile, rm, stat } from 'node:fs/promises';
import { MdeskError } from '../../errors.js';
import { atomicWriteFile, atomicWriteJson } from '../../fs/atomic-write.js';
import { acquireAccountLock } from '../../fs/lock.js';
import {
  resolveAccountPath,
  resolveSheetPath,
  resolveWorkspacePath,
} from '../../fs/path-guard.js';
import { isAccountId, isSheetId } from '../../ids.js';
import { parseHandbook } from '../../schema/handbook.js';
import {
  parseScriptVariant,
  type ScriptVariant,
  type ScriptVariantId,
} from '../../schema/script-variant.js';
import { parseSheet } from '../../schema/sheet.js';
import { transitionSheet } from '../../state/transitions.js';
import type { SelectScriptOptions, SelectScriptResult } from './types.js';

export const SCRIPT_VARIANT_NOT_FOUND = 'MD_SCRIPT_VARIANT_NOT_FOUND';
export const SCRIPT_DEAI_FAILED = 'MD_SCRIPT_DEAI_FAILED';
export const SCRIPT_ACCOUNT_AMBIGUOUS = 'MD_SCRIPT_ACCOUNT_AMBIGUOUS';

async function findAccountForSheet(root: string, sheetId: string): Promise<string> {
  if (!isSheetId(sheetId)) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'sheet_id 非法', {
      details: { field: 'sheet_id' },
    });
  }
  const directory = resolveWorkspacePath(root, 'workspaces', 'workspaces');
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    throw new MdeskError('MD_ACC_NOT_FOUND', '无法读取 workspaces', {
      cause: error,
      remediation: '检查工作区根',
    });
  }
  const matches: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !isAccountId(entry.name)) {
      continue;
    }
    const sheetPath = resolveAccountPath(
      root,
      entry.name,
      `sheets/${sheetId}/sheet.json`,
      'sheet',
    );
    const metadata = await stat(sheetPath).catch(() => undefined);
    if (metadata?.isFile() === true) {
      matches.push(entry.name);
    }
  }
  if (matches.length === 0) {
    throw new MdeskError('MD_ACC_NOT_FOUND', `找不到 sheet ${sheetId}`, {
      remediation: '确认 --sheet 与账号目录',
      details: { sheetId },
    });
  }
  if (matches.length > 1) {
    throw new MdeskError(SCRIPT_ACCOUNT_AMBIGUOUS, `sheet ${sheetId} 属于多个账号`, {
      exitCode: 1,
      remediation: '使用 --account 指定账号',
      details: { sheetId, accounts: matches },
    });
  }
  return matches[0] as string;
}

async function findVariant(
  root: string,
  accountId: string,
  sheetId: string,
  variantId: ScriptVariantId,
): Promise<{ variant: ScriptVariant; markdownPath: string; markdown: string; variantPath: string }> {
  const variantsDir = resolveSheetPath(root, accountId, sheetId, 'variants', 'variants');
  let entries;
  try {
    entries = await readdir(variantsDir, { withFileTypes: true });
  } catch (error) {
    throw new MdeskError(SCRIPT_VARIANT_NOT_FOUND, `缺少 variants 目录或 ${variantId}`, {
      cause: error,
      exitCode: 1,
      remediation: '先运行 mdesk sheet script 生成 3 版',
      details: { variantId },
    });
  }
  const candidates = entries
    .filter((entry) => entry.isFile() && new RegExp(`^${variantId}_[a-z]+\\.json$`).test(entry.name))
    .map((entry) => entry.name)
    .sort();
  for (const name of candidates) {
    const variantPath = resolveSheetPath(root, accountId, sheetId, `variants/${name}`, 'script_variant');
    let variant: ScriptVariant;
    try {
      variant = parseScriptVariant(JSON.parse(await readFile(variantPath, 'utf8')) as unknown);
    } catch {
      continue;
    }
    if (
      variant.variant_id === variantId &&
      variant.sheet_id === sheetId &&
      variant.account_id === accountId
    ) {
      const markdownName = name.replace(/\.json$/, '.md');
      const markdownPath = resolveSheetPath(
        root,
        accountId,
        sheetId,
        `variants/${markdownName}`,
        'variant_markdown',
      );
      const markdown = await readFile(markdownPath, 'utf8');
      return { variant, markdownPath, markdown, variantPath };
    }
  }
  throw new MdeskError(SCRIPT_VARIANT_NOT_FOUND, `未找到合法变体 ${variantId}`, {
    exitCode: 1,
    remediation: '重新生成或选择 v1/v2/v3',
    details: { variantId },
  });
}

async function listVariantFiles(
  root: string,
  accountId: string,
  sheetId: string,
): Promise<string[]> {
  const dir = resolveSheetPath(root, accountId, sheetId, 'variants', 'variants');
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isFile() && /^v[1-3]_[a-z]+\.md$/.test(entry.name))
    .map((entry) => `variants/${entry.name}`)
    .sort();
}

export async function selectScriptVariant(
  options: SelectScriptOptions,
): Promise<SelectScriptResult> {
  const accountId =
    options.accountId ?? (await findAccountForSheet(options.root, options.sheetId));
  if (!isAccountId(accountId)) {
    throw new MdeskError('MD_ACC_INVALID_ID', 'account_id 非法', {
      details: { field: 'account_id' },
    });
  }
  const lock = await acquireAccountLock({
    root: options.root,
    accountId,
    command: 'sheet select',
  });
  try {
    const sheetPath = resolveAccountPath(
      options.root,
      accountId,
      `sheets/${options.sheetId}/sheet.json`,
      'sheet',
    );
    let sheet;
    try {
      sheet = parseSheet(JSON.parse(await readFile(sheetPath, 'utf8')) as unknown);
    } catch (error) {
      throw new MdeskError('MD_SCHEMA_INVALID', 'sheet.json 读取或解析失败', {
        cause: error,
        remediation: '确认 --account 与 --sheet 属于同一账号，并修复 sheet.json',
        details: { accountId, sheetId: options.sheetId },
      });
    }
    const handbookPath = resolveAccountPath(options.root, accountId, 'handbook.json', 'handbook');
    let handbook;
    try {
      handbook = parseHandbook(
        JSON.parse(await readFile(handbookPath, 'utf8')) as unknown,
      );
    } catch (error) {
      throw new MdeskError('MD_SCHEMA_INVALID', 'handbook.json 读取或解析失败', {
        cause: error,
        remediation: '修复账号 handbook 后重试',
        details: { accountId },
      });
    }
    const selected = await findVariant(
      options.root,
      accountId,
      options.sheetId,
      options.variantId,
    );
    if (selected.variant.deai?.passed !== true) {
      throw new MdeskError(SCRIPT_DEAI_FAILED, `变体 ${options.variantId} 未通过去 AI 味`, {
        exitCode: 1,
        remediation: '重新生成或修改变体后重试',
        details: { variantId: options.variantId },
      });
    }

    const finalPath = resolveSheetPath(
      options.root,
      accountId,
      options.sheetId,
      'script_final.md',
      'script_final',
    );
    const previousFinal = await readFile(finalPath, 'utf8').catch(() => undefined);
    const variantFiles = await listVariantFiles(
      options.root,
      accountId,
      options.sheetId,
    );
    const candidateSheet = {
      ...sheet,
      step2_script: {
        ...(sheet.step2_script ?? {}),
        variants_generated: variantFiles,
        selected_final: 'script_final.md',
        deai_passed: true,
      },
    };
    const now = options.now ?? (() => new Date());
    let updatedSheet;
    try {
      await atomicWriteFile(finalPath, selected.markdown);
      updatedSheet = await transitionSheet({
        root: options.root,
        sheet: candidateSheet,
        handbook,
        target: '2_scripted',
        now,
      });
      await atomicWriteJson(sheetPath, updatedSheet);
    } catch (error) {
      if (previousFinal === undefined) {
        await rm(finalPath, { force: true }).catch(() => undefined);
      } else {
        await atomicWriteFile(finalPath, previousFinal).catch(() => undefined);
      }
      throw error;
    }

    return {
      accountId,
      sheetId: options.sheetId,
      variantId: options.variantId,
      scriptFinalPath: `workspaces/${accountId}/sheets/${options.sheetId}/script_final.md`,
      status: '2_scripted',
    };
  } finally {
    await lock.release().catch(() => undefined);
  }
}