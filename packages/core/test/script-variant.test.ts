import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { MdeskError } from '../src/errors.js';
import {
  parseScriptVariant,
  scriptVariantSchema,
} from '../src/schema/script-variant.js';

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

describe('script_variant（§7.1）', () => {
  it('合法夹具通过', () => {
    const variant = parseScriptVariant(fixture('script_variant.valid.json'));
    expect(variant).toMatchObject({
      variant_id: 'v1',
      angle: 'conflict',
      estimated_duration_sec: 42,
    });
    expect(variant.deai?.passed).toBe(true);
    expect(variant.dedup?.max_similarity).toBe(0.34);
  });

  it('非法夹具返回 MD_SCHEMA_INVALID；未知字段 strict 拒绝', () => {
    const error = catchMdesk(() => parseScriptVariant(fixture('script_variant.invalid.json')));
    expect(error.code).toBe('MD_SCHEMA_INVALID');
    expect(error.exitCode).toBe(1);

    const valid = fixture('script_variant.valid.json') as Record<string, unknown>;
    valid['extra'] = true;
    expect(scriptVariantSchema.safeParse(valid).success).toBe(false);
  });
});