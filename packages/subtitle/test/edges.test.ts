import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseAsr } from '@mediadesk/core';
import {
  MAX_CUE_MS,
  MIN_CUE_MS,
  buildSubtitles,
  generateSubtitles,
  packLines,
  segmentSubtitles,
  tokenize,
} from '../src/index.js';

const chars = (value: string): number => Array.from(value).length;

describe('断句边界分支', () => {
  it('行首标点挂到首 token；英文串内的符号保留', () => {
    expect(tokenize('，开头标点')[0]).toBe('，开');
    expect(tokenize('，开头标点').every((token) => !token.startsWith('，') || token.length > 1)).toBe(true);
    expect(tokenize('版本 v1.2-beta_3 发布')).toEqual(['版', '本', 'v1.2-beta_3', '发', '布']);
  });

  it('packLines 溢出换行、超长 token 硬切', () => {
    const lines = packLines(tokenize('一二三四五六七八九十甲乙丙'), 11);
    expect(lines).toEqual(['一二三四五六七八九十甲', '乙丙']);
    const hard = packLines(['ABCDEFGHIJKLMN'], 11);
    expect(hard).toEqual(['ABCDEFGHIJK', 'LMN']);
    const overflowing = packLines(['12345678901', 'x'], 11);
    expect(overflowing.every((line) => chars(line) <= 11)).toBe(true);
  });

  it('短 cue 无法合并时按前后边界扩展或收缩', () => {
    const result = segmentSubtitles([
      { start_ms: 0, end_ms: 9000, text: '甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉。' },
    ]);
    for (const cue of result.cues) {
      expect(cue.endMs - cue.startMs).toBeLessThanOrEqual(MAX_CUE_MS);
      expect(cue.endMs).toBeGreaterThan(cue.startMs);
    }
    const tiny = segmentSubtitles([
      { start_ms: 0, end_ms: 200, text: '好。' },
      { start_ms: 200, end_ms: 5000, text: '第二段内容比较长需要拆分处理一下。' },
    ]);
    for (const cue of tiny.cues) {
      expect(cue.endMs - cue.startMs).toBeGreaterThanOrEqual(MIN_CUE_MS);
      expect(cue.endMs - cue.startMs).toBeLessThanOrEqual(MAX_CUE_MS);
    }
  });

  it('两行 cue 超长时拆为单行；单字符超长保持原样', () => {
    const twoLine = segmentSubtitles([
      { start_ms: 0, end_ms: 14_000, text: '第一行内容一二三四五六七八九十。第二行内容一二三四五六七八九十。' },
    ]);
    for (const cue of twoLine.cues) {
      expect(cue.lines.length).toBeLessThanOrEqual(2);
      expect(cue.endMs - cue.startMs).toBeLessThanOrEqual(MAX_CUE_MS);
    }
    const single = segmentSubtitles([{ start_ms: 0, end_ms: 13_000, text: '这是一个非常长的句子需要反复拆分成很多段字幕才能满足时间上限要求。' }]);
    expect(single.cues.every((cue) => cue.endMs - cue.startMs <= MAX_CUE_MS)).toBe(true);
    expect(single.cues.at(-1)!.endMs).toBe(13_000);
  });
});

describe('服务边界分支', () => {
  it('未传 accountId 时自动定位账号；asr 覆盖注入', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-subtitle-edge-'));
    const accountDir = join(root, 'workspaces', 'acc_x');
    const sheetDir = join(accountDir, 'sheets', '20260101_120000_abcd');
    try {
      await mkdir(sheetDir, { recursive: true });
      await writeFile(
        join(accountDir, 'handbook.json'),
        JSON.stringify({
          schema_version: 1,
          account_id: 'acc_x',
          mode: 1,
          persona: { role: '店主', target_audience: '顾客' },
          editing_rules: { master_template: 'templates/master' },
        }),
        'utf8',
      );
      await writeFile(
        join(sheetDir, 'sheet.json'),
        JSON.stringify({
          schema_version: 1,
          sheet_id: '20260101_120000_abcd',
          account_id: 'acc_x',
          status: '3_prepped',
          created_at: '2026-01-01T12:00:00.000Z',
          updated_at: '2026-01-01T12:00:00.000Z',
          status_history: [{ from: null, to: '3_prepped', at: '2026-01-01T12:00:00.000Z' },
          ],
          step1_brief: { core_story: 'x' },
          step4_asr: { asr_segments_file: 'asr.json' },
        }),
        'utf8',
      );
      const result = await generateSubtitles({
        root,
        sheetId: '20260101_120000_abcd',
        asr: parseAsr({
          schema_version: 2,
          sheet_id: '20260101_120000_abcd',
          account_id: 'acc_x',
          duration_ms: 2000,
          segments: [{ start_ms: 0, end_ms: 2000, text: '注入的 ASR 内容。' }],
        }),
      });
      expect(result.accountId).toBe('acc_x');
      expect(result.maxCharsPerLine).toBe(11);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('非法 account_id 与非法 sheet_id 拒绝', async () => {
    await expect(
      generateSubtitles({ root: '/tmp/does-not-matter', sheetId: 'bad-id' }),
    ).rejects.toMatchObject({ code: 'MD_SCHEMA_INVALID' });
    await expect(
      generateSubtitles({
        root: '/tmp/does-not-matter',
        sheetId: '20260101_120000_abcd',
        accountId: '../bad',
      }),
    ).rejects.toMatchObject({ code: 'MD_SCHEMA_INVALID' });
  });

  it('buildSubtitles 空段返回空 SRT', () => {
    const asr = parseAsr({
      schema_version: 2,
      sheet_id: '20260101_120000_abcd',
      account_id: 'acc_a',
      duration_ms: 1000,
      segments: [{ start_ms: 0, end_ms: 1000, text: '   ' }],
    });
    const artifacts = buildSubtitles(asr);
    expect(artifacts.cues).toEqual([]);
    expect(artifacts.srt).toBe('');
    expect(artifacts.ass).toContain('[Events]');
  });
});
