import { describe, expect, it } from 'vitest';
import { MdeskError } from '../src/errors.js';
import {
  fansUnknown,
  parseReferenceItem,
  referenceItemSchema,
} from '../src/schema/workbench.js';

function base(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: 1,
    reference_id: 'ref_1234abcd',
    source: 'user_import',
    source_item_id: 'v1',
    canonical_url: 'https://example.com/v1',
    author: '小王',
    title: '标题 A',
    published_at: '2026-01-01T00:00:00.000Z',
    observed_at: '2026-01-05T00:00:00.000Z',
    metrics: { followers: 1000, likes: 120, saves: 30, plays: 5000 },
    license: 'user_authorized',
    usage_scope: 'internal_reference',
    import_batch_id: 'imp_1234abcd',
    status: 'active',
    account_id: 'acc_ref',
    created_at: '2026-01-05T00:00:00.000Z',
    updated_at: '2026-01-05T00:00:00.000Z',
    ...overrides,
  };
}

function catchMdesk(fn: () => unknown): MdeskError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError');
}

describe('reference_item 契约', () => {
  it('合法条目通过；指标缺省为 null 而非 0', () => {
    const item = parseReferenceItem(base());
    expect(item.metrics).toEqual({ followers: 1000, likes: 120, saves: 30, plays: 5000 });
    expect(item.observed_at).toBe('2026-01-05T00:00:00.000Z');

    const missing = parseReferenceItem(base({ metrics: {} }));
    expect(missing.metrics).toEqual({ followers: null, likes: null, saves: null, plays: null });
    expect(fansUnknown(missing)).toBe(true);
    expect(fansUnknown(item)).toBe(false);

    const zero = parseReferenceItem(base({ metrics: { followers: 0 } }));
    expect(zero.metrics.followers).toBe(0);
    expect(fansUnknown(zero)).toBe(false);
  });

  it('source_item_id 与 canonical_url 至少一个；未知许可不得 publish_allowed', () => {
    expect(
      catchMdesk(() => parseReferenceItem(base({ source_item_id: null, canonical_url: null }))).code,
    ).toBe('MD_SCHEMA_INVALID');
    // 只有 URL 也可。
    expect(parseReferenceItem(base({ source_item_id: null })).canonical_url).toBe(
      'https://example.com/v1',
    );
    expect(parseReferenceItem(base({ canonical_url: null })).source_item_id).toBe('v1');

    expect(
      catchMdesk(() =>
        parseReferenceItem(base({ license: 'unknown', usage_scope: 'publish_allowed' })),
      ).code,
    ).toBe('MD_SCHEMA_INVALID');
  });

  it('非法 id/时间/未知字段/负指标被拒绝', () => {
    for (const overrides of [
      { reference_id: 'ref_zzzz' },
      { observed_at: '2026-01-05 00:00:00' },
      { import_batch_id: 'batch_1' },
      { metrics: { likes: -1 } },
      { unexpected: true },
      { title: '' },
    ]) {
      expect(catchMdesk(() => parseReferenceItem(base(overrides))).code).toBe('MD_SCHEMA_INVALID');
    }
    expect(referenceItemSchema.safeParse(base()).success).toBe(true);
  });
});
