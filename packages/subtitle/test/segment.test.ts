import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAX_CHARS_PER_LINE,
  MAX_CUE_MS,
  MIN_CUE_MS,
  buildSubtitles,
  packLines,
  renderAss,
  renderSrt,
  segmentSubtitles,
  tokenize,
  type SubtitleSourceSegment,
} from '../src/index.js';
import { parseAsr } from '@mediadesk/core';

const chars = (value: string): number => Array.from(value).length;

function segments(list: Array<[number, number, string]>): SubtitleSourceSegment[] {
  return list.map(([start, end, text]) => ({ start_ms: start, end_ms: end, text }));
}

function assertInvariants(result: ReturnType<typeof segmentSubtitles>, max: number): void {
  for (const cue of result.cues) {
    expect(cue.lines.length).toBeGreaterThanOrEqual(1);
    expect(cue.lines.length).toBeLessThanOrEqual(2);
    for (const line of cue.lines) {
      expect(chars(line)).toBeLessThanOrEqual(max);
      expect(line.trim()).toBe(line);
      expect(line.length).toBeGreaterThan(0);
    }
    expect(cue.endMs).toBeGreaterThan(cue.startMs);
    expect(cue.endMs - cue.startMs).toBeLessThanOrEqual(MAX_CUE_MS);
    expect(cue.endMs - cue.startMs).toBeGreaterThanOrEqual(MIN_CUE_MS);
  }
  for (let index = 1; index < result.cues.length; index += 1) {
    expect(result.cues[index]!.startMs).toBeGreaterThanOrEqual(result.cues[index - 1]!.endMs);
  }
}

describe('字幕断句：行宽、标点与两行', () => {
  it('11 字限制下所有行 ≤11，标点不落行首、不吞标点', () => {
    const result = segmentSubtitles(
      segments([[0, 6000, '今天早上七点开门，三小时卖出三十份，老客带新客，晚上复盘发现排队的人反而更多。']]),
    );
    assertInvariants(result, 11);
    const joined = result.cues.flatMap((cue) => cue.lines).join('');
    expect(joined).toContain('，');
    expect(joined).toContain('。');
    for (const line of result.cues.flatMap((cue) => cue.lines)) {
      expect('，。！？；：、,.!?;:'.includes(line[0] as string)).toBe(false);
    }
    expect(result.maxCharsPerLine).toBe(11);
    expect(result.rulesVersion).toBe('v1');
  });

  it('token 化保留英文/数字专名，不拆词；标点附前一个 token', () => {
    const tokens = tokenize('用 ChatGPT-4o 生成 3.5 万播放，OK！');
    expect(tokens).toContain('ChatGPT-4o');
    expect(tokens).toContain('3.5');
    expect(tokens).toContain('放，');
    expect(tokens.at(-1)).toBe('OK！');
    expect(tokens.filter((token) => token === 'ChatGPT-4o')).toHaveLength(1);
    expect(tokens.some((token) => token.startsWith('，'))).toBe(false);
    const packed = packLines(tokenize('用 ChatGPT-4o 生成 3.5 万播放'), 11);
    for (const line of packed) {
      expect(chars(line)).toBeLessThanOrEqual(11);
    }
    expect(packed.join(' ')).toContain('ChatGPT-4o');
    expect(packed.some((line) => line.startsWith('放'))).toBe(false);
  });

  it('长句拆成多个 cue，每 cue 最多 2 行且时间不重叠', () => {
    const result = segmentSubtitles(
      segments([[0, 12_000, '第一句先抛结果。第二句补冲突背景。第三句给行动建议。第四句补充细节。']]),
    );
    assertInvariants(result, 11);
    expect(result.cues.length).toBeGreaterThan(1);
    expect(result.cues.every((cue) => cue.lines.length <= 2)).toBe(true);
    expect(result.cues.at(-1)!.endMs).toBe(12_000);
    expect(result.cues[0]!.startMs).toBe(0);
  });

  it('连续空白/换行归一，空段跳过', () => {
    const result = segmentSubtitles(
      segments([
        [0, 1000, '  多   个\n\n空白  '],
        [1000, 1200, '   '],
        [1200, 3000, '第二段'],
      ]),
    );
    assertInvariants(result, 11);
    expect(result.cues.flatMap((cue) => cue.lines).join('')).toBe('多个空白第二段');
    expect(result.cues.some((cue) => cue.segmentIndex === 1)).toBe(false);
  });
});

describe('字幕断句：时间约束与异常输入', () => {
  it('短 cue 合并、长 cue 拆分，保持 0.8–6s 与不重叠', () => {
    const result = segmentSubtitles(
      segments([
        [0, 400, '好'],
        [400, 800, '的'],
        [800, 9000, '这一段很长需要在六秒内拆分并且继续保证每行不超过十一个字。'],
      ]),
    );
    assertInvariants(result, 11);
    expect(result.cues[0]!.lines.join('')).toContain('好');
    expect(result.cues.some((cue) => cue.endMs - cue.startMs > MAX_CUE_MS)).toBe(false);
  });

  it('异常时间戳：非整数/倒置/重叠均 MD_SUBTITLE_INVALID', () => {
    for (const input of [
      [{ start_ms: 0.5, end_ms: 1000, text: 'x' }],
      [{ start_ms: 1000, end_ms: 1000, text: 'x' }],
      [{ start_ms: 0, end_ms: 2000, text: 'a' }, { start_ms: 1500, end_ms: 3000, text: 'b' }],
    ]) {
      expect(() => segmentSubtitles(input)).toThrow(
        expect.objectContaining({ code: 'MD_SUBTITLE_INVALID' }),
      );
    }
  });

  it('非法行宽拒绝；默认 11', () => {
    expect(DEFAULT_MAX_CHARS_PER_LINE).toBe(11);
    expect(() => segmentSubtitles(segments([[0, 1000, 'x']]), { maxCharsPerLine: 0 })).toThrow(
      expect.objectContaining({ code: 'MD_SUBTITLE_INVALID' }),
    );
  });

  it('跨段在约束内合并；超出 2 行则保持独立且边界不重叠', () => {
    const merged = segmentSubtitles(
      segments([
        [0, 400, '第一段'],
        [400, 800, '第二段'],
      ]),
    );
    assertInvariants(merged, 11);
    expect(merged.cues).toHaveLength(1);
    // 合并后按行宽重排：6 字可压成 1 行，文本与顺序不得改变
    expect(merged.cues[0]!.lines.join('')).toBe('第一段第二段');
    expect(merged.cues[0]!.lines.length).toBeLessThanOrEqual(2);
    for (const line of merged.cues[0]!.lines) {
      expect(Array.from(line).length).toBeLessThanOrEqual(11);
    }
    expect(merged.cues[0]!.startMs).toBe(0);
    expect(merged.cues[0]!.endMs).toBe(800);

    const separate = segmentSubtitles(
      segments([
        [0, 1000, '第一段有六字'],
        [1000, 2000, '第二段有六字'],
        [2000, 3000, '第三段有六字'],
      ]),
    );
    assertInvariants(separate, 11);
    expect(separate.cues.length).toBeGreaterThan(1);
    for (let index = 1; index < separate.cues.length; index += 1) {
      expect(separate.cues[index]!.startMs).toBeGreaterThanOrEqual(separate.cues[index - 1]!.endMs);
    }
  });
});

describe('SRT/ASS 输出', () => {
  it('SRT 序号/时间格式/文本正确，可被解析', () => {
    const asr = parseAsr({
      schema_version: 2,
      sheet_id: '20260101_120000_abcd',
      account_id: 'acc_a',
      duration_ms: 5000,
      segments: [
        { start_ms: 0, end_ms: 2000, text: '第一句，带标点。' },
        { start_ms: 2500, end_ms: 5000, text: '第二句 English 3.5' },
      ],
    });
    const artifacts = buildSubtitles(asr);
    const srt = artifacts.srt;
    expect(srt.startsWith('1\n00:00:00,000 --> ')).toBe(true);
    expect(srt).toContain('第一句，带标点。');
    expect(srt).toContain('第二句');
    expect(srt).toContain('English');
    expect(srt).toContain('3.5');
    const blocks = srt.trim().split('\n\n');
    expect(blocks).toHaveLength(artifacts.cues.length);
    for (const [index, block] of blocks.entries()) {
      const lines = block.split('\n');
      expect(lines[0]).toBe(String(index + 1));
      expect(lines[1]).toMatch(/^\d{2}:\d{2}:\d{2},\d{3} --> \d{2}:\d{2}:\d{2},\d{3}$/);
      expect(lines.length).toBeGreaterThanOrEqual(3);
    }
    expect(artifacts.segmentation.lineWidths.every((width) => width <= 11)).toBe(true);
  });

  it('ASS 模板样式固定，文本转义防注入', () => {
    const ass = renderAss([
      { startMs: 0, endMs: 2000, lines: ['正常', '{\\pos(0,0)}注入'], segmentIndex: 0 },
    ]);
    expect(ass).toContain('[Script Info]');
    expect(ass).toContain('PlayResX: 1080');
    expect(ass).toContain('PlayResY: 1920');
    expect(ass).toContain('Style: Default,Noto Sans SC,56');
    expect(ass).toContain('Dialogue: 0,0:00:00.00,0:00:02.00,Default');
    expect(ass).toContain('正常\\N');
    expect(ass).not.toContain('{\\pos');
    expect(ass).toContain('｛');
    const empty = renderSrt([]);
    expect(empty).toBe('');
  });
});


describe('V8 验收：11 字全行、时间不重叠、跨段', () => {
  it('多段混合输入所有行 ≤11，cue ≤2 行，0.8–6s，不重叠，不超 duration', () => {
    const result = segmentSubtitles(
      segments([
        [0, 1500, '早上七点开门，老客带新客。'],
        [1500, 3000, '三小时卖出三十份，排队到门口。'],
        [3000, 4200, '用 ChatGPT-4o 生成 3.5 万播放的标题。'],
        [4200, 9000, '最后给行动建议，评论区聊聊你的看法，关注我继续看下一步。'],
      ]),
    );
    expect(result.cues.length).toBeGreaterThan(4);
    let unsplittable = 0;
    for (const cue of result.cues) {
      expect(cue.lines.length).toBeLessThanOrEqual(2);
      for (const line of cue.lines) {
        expect(Array.from(line).length).toBeLessThanOrEqual(11);
        expect(line.startsWith('，')).toBe(false);
        expect(line.startsWith('。')).toBe(false);
      }
      expect(cue.endMs - cue.startMs).toBeLessThanOrEqual(6000);
      expect(cue.endMs).toBeLessThanOrEqual(9000);
      if (cue.unsplittable === true) {
        // 不可切分（如 1200ms 内 23 字，2 行×11 字放不下、3 行超上限）必须显式标记
        unsplittable += 1;
        expect(cue.endMs - cue.startMs).toBeGreaterThan(0);
      } else {
        expect(cue.endMs - cue.startMs).toBeGreaterThanOrEqual(800);
      }
    }
    // 只有 [3000,4200] 的 23 字段在 11 字/行约束下不可分；其余必须满足 0.8s 下限
    expect(unsplittable).toBeLessThanOrEqual(1);
    expect(result.unsplittableCount).toBe(unsplittable);
    for (let index = 1; index < result.cues.length; index += 1) {
      expect(result.cues[index]!.startMs).toBeGreaterThanOrEqual(result.cues[index - 1]!.endMs);
    }
  });

  it('种子化 fuzz 3000 例：无非标记违规、无重叠、不越界、行宽合规', () => {
    let seed = 20261206;
    const rand = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const pick = <T>(values: readonly T[]): T => values[Math.floor(rand() * values.length)] as T;
    const phrases = [
      '早上七点开门，老客带新客。',
      '三小时卖出三十份，排队到门口。',
      '用 ChatGPT-4o 生成标题。',
      '对。',
      '好',
      '最后给行动建议，评论区聊聊你的看法，关注我继续看下一步。',
      '三小时卖出三十份，老客带新客。对。',
      'ABCDEFGHIJK，然后继续讲。',
    ];
    for (let round = 0; round < 3000; round += 1) {
      const count = 1 + Math.floor(rand() * 5);
      const input: SubtitleSourceSegment[] = [];
      let cursor = 0;
      for (let index = 0; index < count; index += 1) {
        const span = 200 + Math.floor(rand() * 7000);
        input.push({ start_ms: cursor, end_ms: cursor + span, text: pick(phrases) });
        cursor += span + Math.floor(rand() * 500);
      }
      const duration = cursor;
      const max = pick([8, 11, 15, 20]);
      const result = segmentSubtitles(input, { maxCharsPerLine: max });
      let marked = 0;
      for (const cue of result.cues) {
        expect(cue.lines.length).toBeGreaterThanOrEqual(1);
        expect(cue.lines.length).toBeLessThanOrEqual(2);
        for (const line of cue.lines) {
          expect(Array.from(line).length).toBeLessThanOrEqual(max);
        }
        expect(cue.endMs).toBeLessThanOrEqual(duration);
        expect(cue.endMs).toBeGreaterThan(cue.startMs);
        if (cue.unsplittable === true) {
          marked += 1;
          continue;
        }
        expect(cue.endMs - cue.startMs).toBeGreaterThanOrEqual(MIN_CUE_MS);
        expect(cue.endMs - cue.startMs).toBeLessThanOrEqual(MAX_CUE_MS);
      }
      expect(result.unsplittableCount).toBe(marked);
      for (let index = 1; index < result.cues.length; index += 1) {
        expect(result.cues[index]!.startMs).toBeGreaterThanOrEqual(result.cues[index - 1]!.endMs);
      }
    }
  });
});

describe('B1 时间约束：任何 cue 0.8–6s 且不越 duration', () => {
  function assertTime(cues: Array<{ startMs: number; endMs: number }>, duration: number): void {
    for (const cue of cues) {
      expect(cue.endMs).toBeGreaterThan(cue.startMs);
      expect(cue.endMs).toBeLessThanOrEqual(duration);
      expect(cue.endMs - cue.startMs).toBeGreaterThanOrEqual(MIN_CUE_MS);
      expect(cue.endMs - cue.startMs).toBeLessThanOrEqual(MAX_CUE_MS);
    }
    for (let index = 1; index < cues.length; index += 1) {
      expect(cues[index]!.startMs).toBeGreaterThanOrEqual(cues[index - 1]!.endMs);
    }
  }

  it('末尾 300ms 短段不越 duration', () => {
    const result = segmentSubtitles([
      { start_ms: 0, end_ms: 3000, text: '第一句内容比较长需要两行显示。' },
      { start_ms: 3000, end_ms: 3300, text: '尾。' },
    ]);
    assertTime(result.cues, 3300);
  });

  it('2 行后 581ms 残余不产生 <0.8s cue', () => {
    const result = segmentSubtitles([
      { start_ms: 0, end_ms: 3000, text: '两行内容先填满第一行和第二行的文字。' },
      { start_ms: 3000, end_ms: 3581, text: '残句' },
    ]);
    assertTime(result.cues, 3581);
  });

  it('单字符 9s 段截断到 6s 且标记 unsplittable', () => {
    const result = segmentSubtitles([{ start_ms: 0, end_ms: 9000, text: '好' }]);
    assertTime(result.cues, 9000);
    expect(result.cues[0]?.unsplittable).toBe(true);
    expect(result.cues[0]?.endMs - result.cues[0]?.startMs).toBe(MAX_CUE_MS);
  });

  it('总段长不足 0.8s 时保持原区间（不越界）', () => {
    const result = segmentSubtitles([{ start_ms: 0, end_ms: 500, text: '短' }]);
    for (const cue of result.cues) {
      expect(cue.endMs).toBeLessThanOrEqual(500);
      expect(cue.endMs).toBeGreaterThan(cue.startMs);
    }
  });
});

describe('B2 标点不落行首（中英混排）', () => {
  it('Programming， 不在逗号处切行', () => {
    const lines = packLines(tokenize('我用 Programming，然后复盘。'), 11);
    for (const line of lines) {
      expect('，。！？；：、,.!?;:'.includes(line[0] as string)).toBe(false);
    }
    expect(lines.join('')).toContain('Programming，');
  });

  it('长英文 token 硬切也不让标点开头', () => {
    const lines = packLines(['Programming，然后复盘'], 11);
    for (const line of lines) {
      expect(Array.from(line).length).toBeLessThanOrEqual(11);
      expect(line.startsWith('，')).toBe(false);
    }
  });
});

describe('边界补充：借时间与切分点', () => {
  it('中间短 cue 向邻居借时间，仍满足 0.8–6s', () => {
    const result = segmentSubtitles([
      { start_ms: 0, end_ms: 3000, text: '前半段内容较长需要多行显示。' },
      { start_ms: 3000, end_ms: 3400, text: '中。' },
      { start_ms: 3400, end_ms: 6400, text: '后半段内容同样较长需要多行显示。' },
    ]);
    for (const cue of result.cues) {
      expect(cue.endMs).toBeLessThanOrEqual(6400);
      expect(cue.endMs - cue.startMs).toBeGreaterThanOrEqual(MIN_CUE_MS);
      expect(cue.endMs - cue.startMs).toBeLessThanOrEqual(MAX_CUE_MS);
    }
    for (let index = 1; index < result.cues.length; index += 1) {
      expect(result.cues[index]!.startMs).toBeGreaterThanOrEqual(result.cues[index - 1]!.endMs);
    }
  });

  it('超长单行切分点跳过标点，行首无标点', () => {
    const result = segmentSubtitles([
      { start_ms: 0, end_ms: 9000, text: '这是一个很长的句子，需要在标点附近切开但不能让逗号出现在下一行开头。' },
    ]);
    for (const cue of result.cues) {
      for (const line of cue.lines) {
        expect(line.startsWith('，')).toBe(false);
        expect(Array.from(line).length).toBeLessThanOrEqual(11);
      }
      expect(cue.endMs - cue.startMs).toBeGreaterThanOrEqual(MIN_CUE_MS);
      expect(cue.endMs - cue.startMs).toBeLessThanOrEqual(MAX_CUE_MS);
    }
  });
});
