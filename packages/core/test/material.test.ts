import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { MdeskError } from '../src/errors.js';
import {
  assertMaterialUsable,
  parseMaterialItem,
  type MaterialItem,
} from '../src/schema/material.js';

function fixture(name: string): unknown {
  return JSON.parse(
    readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'),
  ) as unknown;
}

function catchMdesk(fn: () => unknown): MdeskError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError，但未抛出');
}

describe('material_item（§7.2）', () => {
  it('合法元数据素材通过', () => {
    const item = parseMaterialItem(fixture('material.valid.json'));
    expect(item).toMatchObject({
      material_id: 'm_1a2b3c4d',
      license: 'public_domain',
      status: 'metadata_only',
    });
    expect(item.local_asset_path).toBeUndefined();
    assertMaterialUsable(item);
  });

  it('非法夹具：unknown + 本地资产被拒绝', () => {
    const error = catchMdesk(() => parseMaterialItem(fixture('material.invalid.json')));
    expect(error.code).toBe('MD_SCHEMA_INVALID');
    expect(JSON.stringify(error.details)).not.toContain('raw.mp4');
  });

  it('unknown 许可证不得进入成片', () => {
    const item = parseMaterialItem(fixture('material.valid.json')) as MaterialItem;
    const unknown: MaterialItem = { ...item, license: 'unknown' };
    const error = catchMdesk(() => assertMaterialUsable(unknown));
    expect(error.code).toBe('MD_MATERIAL_LICENSE_UNKNOWN');
    expect(error.exitCode).toBe(1);
  });

  it('本地资产仅允许自有/明确授权并必须带 authorization', () => {
    const item = parseMaterialItem(fixture('material.valid.json'));
    const candidate = {
      ...item,
      status: 'authorized_asset',
      license: 'user_authorized',
      local_asset_path: 'public_pool/materials/assets/m_1a2b3c4d/raw.mp4',
      authorization: {
        type: 'user_owned',
        evidence_path: 'public_pool/materials/evidence/owner.txt',
        confirmed_at: '2026-01-02T03:04:05.000Z',
      },
    };
    const parsed = parseMaterialItem(candidate);
    expect(parsed.status).toBe('authorized_asset');
    expect(parsed.local_asset_path).toContain('public_pool/materials/assets/');
    assertMaterialUsable(parsed);

    const missingAuth = structuredClone(candidate) as Record<string, unknown>;
    delete missingAuth['authorization'];
    expect(catchMdesk(() => parseMaterialItem(missingAuth)).code).toBe('MD_SCHEMA_INVALID');
  });

  it('local_asset_path 逃逸 public_pool/materials/assets 被拒绝', () => {
    const item = parseMaterialItem(fixture('material.valid.json'));
    const candidate = {
      ...item,
      status: 'authorized_asset',
      license: 'user_authorized',
      local_asset_path: 'public_pool/materials/cache/x.mp4',
      authorization: {
        type: 'user_owned',
        evidence_path: 'public_pool/materials/evidence/owner.txt',
        confirmed_at: '2026-01-02T03:04:05.000Z',
      },
    };
    expect(catchMdesk(() => parseMaterialItem(candidate)).code).toBe('MD_SCHEMA_INVALID');
  });
});