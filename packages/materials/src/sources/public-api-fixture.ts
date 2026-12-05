import { isoUtcSchema } from '@mediadesk/core';
import { z } from 'zod';
import type { MaterialRateLimit, MaterialSourceAdapter, RawMaterial } from '../types.js';

const rawSchema = z
  .object({
    canonical_url: z.string().regex(/^https?:\/\/[^\s]+$/).optional(),
    title: z.string().min(1).max(200),
    summary: z.string().min(1).max(2000),
    content_hash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    captured_at: isoUtcSchema.optional(),
    license: z.enum(['public_domain', 'unknown']).optional(),
    tags: z.array(z.string().min(1).max(40)).max(20).optional(),
  })
  .strict();

const fixtureSchema = z.union([
  z.array(rawSchema),
  z.object({ items: z.array(rawSchema) }).strict(),
]);

export type PublicApiFixture = z.infer<typeof rawSchema>;

export function parsePublicApiFixture(value: unknown): PublicApiFixture[] {
  const result = fixtureSchema.safeParse(value);
  if (!result.success) {
    throw new Error('public_api_fixture 格式非法');
  }
  return Array.isArray(result.data) ? result.data : result.data.items;
}

export interface PublicApiFixtureAdapterOptions {
  fixture: unknown;
  id?: string;
  license?: 'public' | 'commercial_api' | 'user_authorized' | 'unknown';
  rateLimit?: MaterialRateLimit;
}

/** 录制响应适配器：完全离线，可替换为公开 API 的真实录制结果。 */
export function createPublicApiFixtureAdapter(
  options: PublicApiFixtureAdapterOptions,
): MaterialSourceAdapter {
  const items = parsePublicApiFixture(options.fixture);
  return {
    id: options.id ?? 'public_api_fixture',
    capabilities: ['hotspot', 'metadata'],
    license: options.license ?? 'public',
    rateLimit: options.rateLimit ?? { perMinute: 6, daily: 60 },
    requiresUserKey: false,
    requiresAuthorization: false,
    allowsDownload: false,
    async fetch(query) {
      const byUrl =
        query.url === undefined
          ? undefined
          : items.find((item) => item.canonical_url === query.url);
      if (byUrl !== undefined) {
        return [{ ...byUrl }];
      }
      const keyword = query.keyword?.toLowerCase();
      return items
        .filter(
          (item) =>
            keyword === undefined ||
            item.title.toLowerCase().includes(keyword) ||
            item.summary.toLowerCase().includes(keyword),
        )
        .slice(0, query.limit)
        .map((item) => ({ ...item }));
    },
  };
}

/** 用户导出适配器骨架；真实导入由 MaterialsStore.importUserExport 完成。 */
export function createUserExportAdapter(
  fixture: RawMaterial[],
  rateLimit: MaterialRateLimit = { perMinute: 60, daily: 1000 },
): MaterialSourceAdapter {
  return {
    id: 'user_export',
    capabilities: ['metadata'],
    license: 'user_authorized',
    rateLimit,
    requiresUserKey: false,
    requiresAuthorization: true,
    allowsDownload: false,
    async fetch(query) {
      return fixture.slice(0, query.limit);
    },
  };
}

export interface CommercialApiSkeletonOptions {
  id: string;
  apiKeyEnv: string;
  termsUrl: string;
}

/**
 * 商业 API 仅骨架：需要用户 key/ToS/费用确认；本 Issue 不发起任何真实请求。
 */
export function createCommercialApiSkeletonAdapter(
  options: CommercialApiSkeletonOptions,
): MaterialSourceAdapter {
  return {
    id: options.id,
    capabilities: ['benchmark', 'metadata'],
    license: 'commercial_api',
    rateLimit: { perMinute: 2, daily: 20 },
    requiresUserKey: true,
    requiresAuthorization: true,
    allowsDownload: false,
    async fetch() {
      throw new Error(
        `商业 API 未接入（需要 ${options.apiKeyEnv}、ToS 与费用确认，terms=${options.termsUrl}）`,
      );
    },
  };
}