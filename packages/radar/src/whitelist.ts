import { readFile } from 'node:fs/promises';
import { MdeskError, RADAR_SOURCE_KINDS, formatZodIssues } from '@mediadesk/core';
import { z } from 'zod';
import {
  RADAR_CONFIG,
  RADAR_SOURCE_DENIED,
  radarError,
} from './errors.js';
import type { RadarConfig, RadarLicense, RadarSourceConfig } from './types.js';

const SOURCE_ID_PATTERN = /^[a-z][a-z0-9_]{2,31}$/;
const licenseSchema = z.enum([
  'public_domain',
  'licensed_api',
  'user_owned',
  'user_authorized',
  'unknown',
]);

export const radarSourceConfigSchema = z
  .object({
    id: z.string().regex(SOURCE_ID_PATTERN, { message: '源 ID 必须匹配 ^[a-z][a-z0-9_]{2,31}$' }),
    enabled: z.boolean().default(true),
    source_kind: z.enum(RADAR_SOURCE_KINDS),
    license: licenseSchema,
    rate_limit: z
      .object({
        per_minute: z.number().int().min(1).max(600),
        daily: z.number().int().min(1).max(100_000),
      })
      .strict(),
    requires_user_key: z.boolean().default(false),
  })
  .strict();

export const radarSourcesFileSchema = z
  .object({
    schema_version: z.literal(1).default(1),
    radar: z
      .object({
        enabled: z.boolean().default(true),
        low_fan_threshold: z.number().int().min(0).max(1_000_000_000).default(5_000),
        sources: z.array(radarSourceConfigSchema).default([]),
      })
      .strict(),
  })
  .strict()
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    file.radar.sources.forEach((source, index) => {
      if (
        (source.source_kind === 'youtube' ||
          source.source_kind === 'github' ||
          source.source_kind === 'commercial_api') &&
        source.license !== 'licensed_api'
      ) {
        ctx.addIssue({
          code: 'custom',
          message: 'YouTube/GitHub/商业 API 必须声明 licensed_api（ToS）',
          path: ['radar', 'sources', index, 'license'],
        });
      }
      if (source.source_kind === 'rss' && source.license === 'public_domain') {
        ctx.addIssue({
          code: 'custom',
          message: 'RSS 源不得声明 public_domain，使用 unknown 或逐源授权',
          path: ['radar', 'sources', index, 'license'],
        });
      }
      if (
        source.source_kind !== 'user_import' &&
        (source.license === 'user_owned' || source.license === 'user_authorized')
      ) {
        ctx.addIssue({
          code: 'custom',
          message: '用户自有/授权许可只能用于 user_import',
          path: ['radar', 'sources', index, 'license'],
        });
      }
      if (seen.has(source.id)) {
        ctx.addIssue({
          code: 'custom',
          message: `源 ID 重复: ${source.id}`,
          path: ['radar', 'sources', index, 'id'],
        });
      }
      seen.add(source.id);
    });
  });

export type RadarSourcesFile = z.infer<typeof radarSourcesFileSchema>;

function toConfig(value: RadarSourcesFile): RadarConfig {
  return {
    enabled: value.radar.enabled,
    lowFanThreshold: value.radar.low_fan_threshold,
    sources: value.radar.sources.map((source) => ({
      id: source.id,
      enabled: source.enabled,
      sourceKind: source.source_kind,
      license: source.license as RadarLicense,
      rateLimit: { perMinute: source.rate_limit.per_minute, daily: source.rate_limit.daily },
      requiresUserKey: source.requires_user_key,
    })),
  };
}

export function parseRadarSources(value: unknown): RadarConfig {
  const result = radarSourcesFileSchema.safeParse(value);
  if (!result.success) {
    throw new MdeskError(RADAR_CONFIG, 'radar_sources 配置非法', {
      remediation: '按 config/radar_sources.example.json 修正白名单',
      details: { issues: formatZodIssues(result.error) },
    });
  }
  return toConfig(result.data);
}

export async function loadRadarSourcesFile(path: string): Promise<RadarConfig> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    throw radarError(RADAR_CONFIG, 'radar_sources 配置不存在', {
      cause: error,
      remediation: '提供 config/radar_sources.json 或路径参数',
    });
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch (error) {
    throw radarError(RADAR_CONFIG, 'radar_sources 不是合法 JSON', {
      cause: error,
      remediation: '修正 JSON 语法后重试',
    });
  }
  return parseRadarSources(raw);
}

export function isRadarDisabled(
  config: RadarConfig,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return !config.enabled || env['MEDIADESK_RADAR_DISABLED'] === '1';
}

export function findRadarSource(
  config: RadarConfig,
  sourceId: string,
): RadarSourceConfig | undefined {
  return config.sources.find((source) => source.id === sourceId);
}

export function assertRadarSourceAllowed(
  config: RadarConfig,
  sourceId: string,
): RadarSourceConfig {
  const source = findRadarSource(config, sourceId);
  if (source === undefined || !source.enabled) {
    throw radarError(RADAR_SOURCE_DENIED, '雷达源未登记或已关闭', {
      remediation: '仅在 config/radar_sources.json 登记已评审源',
      details: { sourceId },
    });
  }
  return source;
}
