import { readFile } from 'node:fs/promises';
import { MdeskError, formatZodIssues } from '@mediadesk/core';
import { z } from 'zod';
import { JIANYING_EXPORT_INVALID, JIANYING_VERSION_UNSUPPORTED, renderError } from '../errors.js';

export const JIANYING_VERSION_FILE = 'config/jianying_versions.json';

export const jianyingVersionEntrySchema = z
  .object({
    /** `draft_content.json` 的 `version`（转字符串比较）。 */
    version: z.string().min(1).max(64),
    /** 可选的 `app_version`；提供时必须同时匹配。 */
    app_version: z.string().min(1).max(64).optional(),
    notes: z.string().min(1).max(500).optional(),
  })
  .strict();

export const jianyingVersionsFileSchema = z
  .object({
    schema_version: z.literal(1).default(1),
    jianying: z
      .object({
        enabled: z.boolean().default(false),
        versions: z.array(jianyingVersionEntrySchema).default([]),
      })
      .strict(),
  })
  .strict();

export type JianyingVersionsFile = z.infer<typeof jianyingVersionsFileSchema>;
export type JianyingVersionEntry = z.infer<typeof jianyingVersionEntrySchema>;

export interface JianyingVersionInfo {
  version: string;
  appVersion?: string;
}

export interface JianyingCapabilities {
  draftExport: boolean;
  /** 仅 draftExport=true 时提供（与 adapter.capabilities() 一致）。 */
  version?: string;
  supportedVersions: string[];
}

export function parseJianyingVersions(value: unknown): JianyingVersionsFile {
  const result = jianyingVersionsFileSchema.safeParse(value);
  if (!result.success) {
    throw renderError(JIANYING_EXPORT_INVALID, 'jianying_versions 配置非法', {
      remediation: '按 config/jianying_versions.example.json 修正版本白名单',
      details: { issues: formatZodIssues(result.error) },
    });
  }
  return result.data;
}

export async function loadJianyingVersions(path: string): Promise<JianyingVersionsFile> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    throw renderError(JIANYING_EXPORT_INVALID, 'jianying_versions 配置不存在', {
      cause: error,
      remediation: '创建 config/jianying_versions.json（可复制 example）',
      details: { file: path },
    });
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch (error) {
    throw renderError(JIANYING_EXPORT_INVALID, 'jianying_versions 不是合法 JSON', {
      cause: error,
      remediation: '修正 JSON 语法后重试',
      details: { file: path },
    });
  }
  return parseJianyingVersions(raw);
}

function unsupported(info: JianyingVersionInfo, supported: string[], detail: string): MdeskError {
  return renderError(JIANYING_VERSION_UNSUPPORTED, detail, {
    remediation: '仅输出 MP4；在 config/jianying_versions.json 登记实测通过的剪映版本后再导出草稿',
    details: {
      detected_version: info.version,
      ...(info.appVersion === undefined ? {} : { detected_app_version: info.appVersion }),
      supported_versions: supported,
      mp4_retained: true,
    },
  });
}

/** 校验草稿版本是否在白名单内；未登记/缺版本 → MD_JIANYING_VERSION_UNSUPPORTED（仅出 MP4）。 */
export function assertSupportedVersion(
  info: JianyingVersionInfo,
  versions: JianyingVersionsFile,
): JianyingVersionEntry {
  const supported = versions.jianying.versions.map((entry) => entry.version);
  if (info.version.trim() === '') {
    throw unsupported(info, supported, '草稿缺少 version，无法确认剪映版本');
  }
  const match = versions.jianying.versions.find(
    (entry) =>
      entry.version === info.version &&
      (entry.app_version === undefined || entry.app_version === info.appVersion),
  );
  if (match === undefined) {
    throw unsupported(info, supported, '剪映版本未登记，拒绝导出草稿');
  }
  return match;
}

function readVersionField(content: Record<string, unknown>): JianyingVersionInfo {
  const rawVersion = content['version'];
  const version =
    typeof rawVersion === 'string'
      ? rawVersion
      : typeof rawVersion === 'number' && Number.isFinite(rawVersion)
        ? String(rawVersion)
        : '';
  const rawApp = content['app_version'];
  const appVersion =
    typeof rawApp === 'string' && rawApp.trim() !== ''
      ? rawApp
      : typeof rawApp === 'number' && Number.isFinite(rawApp)
        ? String(rawApp)
        : undefined;
  return { version, ...(appVersion === undefined ? {} : { appVersion }) };
}

/** 读取母版/草稿 `draft_content.json` 的 version/app_version（只读）。 */
export async function detectDraftVersion(draftContentPath: string): Promise<JianyingVersionInfo> {
  let text: string;
  try {
    text = await readFile(draftContentPath, 'utf8');
  } catch (error) {
    throw renderError(JIANYING_VERSION_UNSUPPORTED, '无法读取 draft_content.json，无法确认剪映版本', {
      cause: error,
      remediation: '仅输出 MP4；确认母版为剪映草稿目录且包含 draft_content.json',
      details: { mp4_retained: true },
    });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch (error) {
    throw renderError(JIANYING_VERSION_UNSUPPORTED, 'draft_content.json 不是合法 JSON，无法确认剪映版本', {
      cause: error,
      remediation: '仅输出 MP4；修复母版或改用 MP4',
      details: { mp4_retained: true },
    });
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw unsupported({ version: '' }, [], 'draft_content.json 结构非法，无法确认剪映版本');
  }
  const info = readVersionField(parsed as Record<string, unknown>);
  if (info.version === '') {
    throw unsupported(info, [], '草稿缺少 version，无法确认剪映版本');
  }
  return info;
}
