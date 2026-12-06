import { describe, expect, it } from 'vitest';
import { MdeskError } from '../src/errors.js';
import { parseAsr } from '../src/schema/asr.js';

function asr(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: 3,
    sheet_id: '20260401_000000_abcd',
    account_id: 'acc_asr_v3',
    duration_ms: 10_000,
    segments: [
      { start_ms: 0, end_ms: 4_000, text: '第一句。', timing: 'estimated' },
      { start_ms: 4_000, end_ms: 9_000, text: '第二句。', timing: 'estimated' },
    ],
    timing_mode: 'estimated',
    timing_source: 'deepseek-asr/char-weight-v1',
    timing_confidence: 'low',
    parts: [{ index: 0, offset_ms: 0, duration_ms: 10_000, chars: 8, request_id: 'req_1' }],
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

describe('asr.json v3 时间轴模式', () => {
  it('estimated 合法（含 parts 与段级 timing）', () => {
    const parsed = parseAsr(asr());
    expect(parsed.timing_mode).toBe('estimated');
    expect(parsed.parts?.[0]?.request_id).toBe('req_1');
    expect(parsed.segments[0]?.timing).toBe('estimated');
  });

  it('exact 合法；estimated 缺 timing_source 拒绝；未知 timing 拒绝', () => {
    expect(
      parseAsr(asr({ timing_mode: 'exact', timing_source: 'jianying/asr', timing_confidence: 'high' })).timing_mode,
    ).toBe('exact');
    expect(
      catchMdesk(() => parseAsr(asr({ timing_source: undefined }))).code,
    ).toBe('MD_SCHEMA_INVALID');
    expect(
      catchMdesk(() => parseAsr(asr({ timing_mode: 'guessed' }))).code,
    ).toBe('MD_SCHEMA_INVALID');
  });

  it('v2 文档仍可读（无 timing 字段）', () => {
    const parsed = parseAsr(
      asr({
        schema_version: 2,
        timing_mode: undefined,
        timing_source: undefined,
        timing_confidence: undefined,
        parts: undefined,
      }),
    );
    expect(parsed.schema_version).toBe(2);
    expect(parsed.timing_mode).toBeUndefined();
  });

  it('段级 timing 与文件级一致；非法 parts 拒绝', () => {
    expect(
      catchMdesk(() => parseAsr(asr({ segments: [{ start_ms: 0, end_ms: 100, text: 'x', timing: 'nope' }] }))).code,
    ).toBe('MD_SCHEMA_INVALID');
    expect(
      catchMdesk(() => parseAsr(asr({ parts: [{ index: -1, offset_ms: 0, duration_ms: 1, chars: 0 }] }))).code,
    ).toBe('MD_SCHEMA_INVALID');
  });
});
