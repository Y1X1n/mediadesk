import { z } from 'zod';
import { MdeskError } from '../errors.js';
import {
  accountIdSchema,
  isoUtcSchema,
  parseContract,
  relativePathSchema,
  schemaVersionSchema,
} from './common.js';

export const MATERIAL_ID_PATTERN = /^m_[a-f0-9]{8}$/;

const SOURCE_ID_PATTERN = /^[a-z][a-z0-9_]{2,31}$/;
const HTTP_URL = /^https?:\/\/[^\s]+$/;

const authorizationSchema = z
  .object({
    type: z.string().min(1),
    evidence_path: relativePathSchema,
    confirmed_at: isoUtcSchema,
  })
  .strict();

export const materialItemSchema = z
  .object({
    schema_version: schemaVersionSchema,
    material_id: z.string().regex(MATERIAL_ID_PATTERN, {
      message: 'material_id 必须匹配 ^m_[a-f0-9]{8}$',
    }),
    account_id: accountIdSchema.optional(),
    source_id: z.string().regex(SOURCE_ID_PATTERN, {
      message: 'source_id 必须匹配 ^[a-z][a-z0-9_]{2,31}$',
    }),
    source_kind: z.enum(['hotspot', 'benchmark', 'user_export']),
    canonical_url: z.string().regex(HTTP_URL).optional(),
    title: z.string().min(1).max(200),
    summary: z.string().min(1).max(2000),
    captured_at: isoUtcSchema,
    ttl_expires_at: isoUtcSchema,
    license: z.enum([
      'public_domain',
      'licensed_api',
      'user_owned',
      'user_authorized',
      'unknown',
    ]),
    authorization: authorizationSchema.optional(),
    content_hash: z.string().regex(/^[a-f0-9]{64}$/),
    tags: z.array(z.string().min(1).max(40)).max(20).default([]),
    pinned: z.boolean().default(false),
    local_asset_path: relativePathSchema.optional(),
    status: z.enum(['metadata_only', 'authorized_asset']),
  })
  .strict()
  .superRefine((item, ctx) => {
    if (item.local_asset_path !== undefined) {
      if (!item.local_asset_path.startsWith('public_pool/materials/assets/')) {
        ctx.addIssue({
          code: 'custom',
          message: 'local_asset_path 必须在 public_pool/materials/assets/ 下',
          path: ['local_asset_path'],
        });
      }
      if (item.status !== 'authorized_asset') {
        ctx.addIssue({
          code: 'custom',
          message: '本地素材状态必须为 authorized_asset',
          path: ['status'],
        });
      }
      if (item.authorization === undefined) {
        ctx.addIssue({
          code: 'custom',
          message: '本地素材必须提供 authorization',
          path: ['authorization'],
        });
      }
      if (item.license !== 'user_owned' && item.license !== 'user_authorized') {
        ctx.addIssue({
          code: 'custom',
          message: '仅自有/明确授权素材允许本地资产',
          path: ['license'],
        });
      }
    }
    if (item.status === 'authorized_asset' && item.local_asset_path === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'authorized_asset 必须提供 local_asset_path',
        path: ['local_asset_path'],
      });
    }
  });

export type MaterialItem = z.infer<typeof materialItemSchema>;
export type MaterialLicense = MaterialItem['license'];
export type MaterialSourceKind = MaterialItem['source_kind'];

/** 解析 material_item；失败统一 MD_SCHEMA_INVALID。 */
export function parseMaterialItem(value: unknown): MaterialItem {
  return parseContract(materialItemSchema, value, 'material_item');
}

/**
 * 成片/分发守卫：unknown 许可证只能作参考，不得进入成片。
 */
export function assertMaterialUsable(item: MaterialItem): void {
  if (item.license === 'unknown') {
    throw new MdeskError('MD_MATERIAL_LICENSE_UNKNOWN', 'unknown 许可证素材不得进入成片', {
      exitCode: 1,
      remediation: '仅使用 public_domain/licensed_api/user_owned/user_authorized 素材',
      details: { material_id: item.material_id, license: item.license },
    });
  }
}