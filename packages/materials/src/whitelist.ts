import { readFile } from 'node:fs/promises';
import { MdeskError, formatZodIssues } from '@mediadesk/core';
import { z } from 'zod';
import {
  MATERIALS_DISABLED_ENV,
  type AdapterCapability,
  type AdapterLicense,
  type MaterialSourceConfig,
  type MaterialsConfig,
} from './types.js';

const SOURCE_ID_PATTERN = /^[a-z][a-z0-9_]{2,31}$/;
const capabilitySchema = z.enum(['hotspot', 'benchmark', 'metadata']);
const adapterLicenseSchema = z.enum([
  'public',
  'commercial_api',
  'user_authorized',
  'unknown',
]);

export const materialSourceConfigSchema = z
  .object({
    id: z.string().regex(SOURCE_ID_PATTERN, {
      message: '源 ID 必须匹配 ^[a-z][a-z0-9_]{2,31}$',
    }),
    enabled: z.boolean().default(true),
    capabilities: z.array(capabilitySchema).min(1),
    license: adapterLicenseSchema,
    rate_limit: z
      .object({
        per_minute: z.number().int().min(1).max(600),
        daily: z.number().int().min(1).max(100_000),
      })
      .strict(),
    requires_user_key: z.boolean().default(false),
    requires_authorization: z.boolean().default(false),
    allows_download: z.boolean().default(false),
  })
  .strict()
  .superRefine((source, ctx) => {
    if (new Set(source.capabilities).size !== source.capabilities.length) {
      ctx.addIssue({
        code: 'custom',
        message: 'capabilities 不得重复',
        path: ['capabilities'],
      });
    }
  });

export const materialsSourcesFileSchema = z
  .object({
    schema_version: z.literal(1).default(1),
    materials: z
      .object({
        enabled: z.boolean().default(true),
        download_authorized_only: z.boolean().default(true),
        sources: z.array(materialSourceConfigSchema).default([]),
      })
      .strict(),
  })
  .strict()
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    file.materials.sources.forEach((source, index) => {
      if (seen.has(source.id)) {
        ctx.addIssue({
          code: 'custom',
          message: `源 ID 重复: ${source.id}`,
          path: ['materials', 'sources', index, 'id'],
        });
      }
      seen.add(source.id);
    });
  });

export type MaterialsSourcesFile = z.infer<typeof materialsSourcesFileSchema>;

function toMaterialsConfig(file: MaterialsSourcesFile): MaterialsConfig {
  return {
    enabled: file.materials.enabled,
    downloadAuthorizedOnly: file.materials.download_authorized_only,
    sources: file.materials.sources.map((source) => ({
      id: source.id,
      enabled: source.enabled,
      capabilities: source.capabilities as AdapterCapability[],
      license: source.license as AdapterLicense,
      rateLimit: {
        perMinute: source.rate_limit.per_minute,
        daily: source.rate_limit.daily,
      },
      requiresUserKey: source.requires_user_key,
      requiresAuthorization: source.requires_authorization,
      allowsDownload: source.allows_download,
    })),
  };
}

/** 解析白名单；非法配置统一 MD_CFG_INVALID，不回显文件正文。 */
export function parseMaterialsSources(value: unknown): MaterialsConfig {
  const result = materialsSourcesFileSchema.safeParse(value);
  if (!result.success) {
    throw new MdeskError('MD_CFG_INVALID', 'materials_sources 配置非法', {
      exitCode: 3,
      remediation: '按 config/materials_sources.example.json 修正白名单',
      details: { issues: formatZodIssues(result.error) },
    });
  }
  return toMaterialsConfig(result.data);
}

export async function loadMaterialsSourcesFile(path: string): Promise<MaterialsConfig> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    throw new MdeskError('MD_CFG_MISSING', 'materials_sources 配置不存在', {
      cause: error,
      exitCode: 3,
      remediation: '提供 config/materials_sources.json 或路径参数',
    });
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch {
    throw new MdeskError('MD_CFG_INVALID', 'materials_sources 不是合法 JSON', {
      exitCode: 3,
      remediation: '修正 JSON 语法后重试',
    });
  }
  return parseMaterialsSources(raw);
}

/** 全局关闭：配置 enabled=false 或 MEDIADESK_MATERIALS_DISABLED=1。 */
export function isMaterialsDisabled(
  config: MaterialsConfig,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return !config.enabled || env[MATERIALS_DISABLED_ENV] === '1';
}

export function findSourceConfig(
  config: MaterialsConfig,
  sourceId: string,
): MaterialSourceConfig | undefined {
  return config.sources.find((source) => source.id === sourceId);
}