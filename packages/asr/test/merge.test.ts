import { describe, expect, it } from 'vitest';
import { mergeSegments } from '../src/index.js';

describe('分段合并：偏移、重叠裁剪与去重', () => {
  it('叠加每段偏移并保持顺序', () => {
    const merged = mergeSegments([
      {
        offsetMs: 0,
        segments: [
          { startMs: 0, endMs: 2000, text: '开场' },
          { startMs: 2000, endMs: 4000, text: '冲突' },
        ],
      },
      {
        offsetMs: 300_000,
        segments: [{ startMs: 0, endMs: 2500, text: '结论' }],
      },
    ]);
    expect(merged).toEqual([
      { startMs: 0, endMs: 2000, text: '开场' },
      { startMs: 2000, endMs: 4000, text: '冲突' },
      { startMs: 300_000, endMs: 302_500, text: '结论' },
    ]);
  });

  it('重叠窗口内同文本去重，保留唯一一段', () => {
    const merged = mergeSegments([
      {
        offsetMs: 0,
        segments: [{ startMs: 580_000, endMs: 600_000, text: '这里是重叠句' }],
      },
      {
        offsetMs: 599_800,
        segments: [{ startMs: 0, endMs: 200, text: '这里是重叠句' }],
      },
    ]);
    expect(merged).toEqual([{ startMs: 580_000, endMs: 600_000, text: '这里是重叠句' }]);
  });

  it('非重复重叠裁剪到上一段末尾，跳过无效段', () => {
    const merged = mergeSegments([
      {
        offsetMs: 0,
        segments: [{ startMs: 0, endMs: 5000, text: '前句' }],
      },
      {
        offsetMs: 4800,
        segments: [
          { startMs: 0, endMs: 4200, text: '后句' },
          { startMs: 5000, endMs: 5000, text: '零长度' },
        ],
      },
    ]);
    expect(merged).toEqual([
      { startMs: 0, endMs: 5000, text: '前句' },
      { startMs: 5000, endMs: 9000, text: '后句' },
    ]);
  });
});
