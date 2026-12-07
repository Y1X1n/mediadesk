import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseAsr, parseSheet } from '@mediadesk/core';
import { buildSubtitles, generateSubtitles } from '../src/index.js';

const ACCOUNT = 'acc_a';
const SHEET = '20260101_120000_abcd';

const ASR = {
  schema_version: 2,
  sheet_id: SHEET,
  account_id: ACCOUNT,
  duration_ms: 6000,
  segments: [
    { start_ms: 0, end_ms: 2200, text: '开场就抛结果，三小时卖出三十份。' },
    { start_ms: 2200, end_ms: 4500, text: '再补冲突背景，老客带新客排队。' },
    { start_ms: 4500, end_ms: 6000, text: '最后给行动建议，评论区聊聊。' },
  ],
};

async function makeRoot(maxChars = 11): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-subtitle-'));
  const accountDir = join(root, 'workspaces', ACCOUNT);
  const sheetDir = join(accountDir, 'sheets', SHEET);
  await mkdir(sheetDir, { recursive: true });
  await writeFile(
    join(accountDir, 'handbook.json'),
    JSON.stringify({
      schema_version: 1,
      account_id: ACCOUNT,
      mode: 1,
      persona: { role: '店主', target_audience: '本地顾客' },
      editing_rules: {
        master_template: 'templates/master',
        subtitle_max_chars_per_line: maxChars,
      },
    }),
    'utf8',
  );
  await writeFile(
    join(sheetDir, 'sheet.json'),
    JSON.stringify(
      parseSheet({
        schema_version: 1,
        sheet_id: SHEET,
        account_id: ACCOUNT,
        status: '3_prepped',
        created_at: '2026-01-01T12:00:00.000Z',
        updated_at: '2026-01-01T12:00:00.000Z',
        status_history: [{ from: null, to: '3_prepped', at: '2026-01-01T12:00:00.000Z' }],
        step1_brief: { core_story: '测试素材' },
        step4_asr: { raw_video_path: 'media/raw.mp4', asr_segments_file: 'asr.json' },
      }),
    ),
    'utf8',
  );
  await writeFile(join(sheetDir, 'asr.json'), JSON.stringify(parseAsr(ASR)), 'utf8');
  return root;
}

describe('字幕服务：写盘、segmentation 与人工微调保护', () => {
  it('生成 asr.srt/asr.ass 并写 segmentation；行宽来自 handbook', async () => {
    const root = await makeRoot(11);
    try {
      const result = await generateSubtitles({ root, sheetId: SHEET });
      expect(result).toMatchObject({
        accountId: ACCOUNT,
        sheetId: SHEET,
        srtFile: 'asr.srt',
        assFile: 'asr.ass',
        maxCharsPerLine: 11,
        rulesVersion: 'v1',
        skipped: false,
      });
      const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET);
      const srt = await readFile(join(sheetDir, 'asr.srt'), 'utf8');
      const ass = await readFile(join(sheetDir, 'asr.ass'), 'utf8');
      expect(srt).toContain('开场就抛结果');
      expect(ass).toContain('PlayResX: 1080');
      const asr = parseAsr(JSON.parse(await readFile(join(sheetDir, 'asr.json'), 'utf8')) as unknown);
      expect(asr.schema_version).toBe(2);
      expect(asr.srt_file).toBe('asr.srt');
      expect(asr.ass_file).toBe('asr.ass');
      expect(asr.segmentation).toMatchObject({ rules_version: 'v1', max_chars_per_line: 11 });
      expect(asr.segmentation?.unsplittable_count).toBe(0);
      for (const line of srt.split('\n').filter((value) => value.length > 0 && !/^\d+$/.test(value) && !value.includes('-->'))) {
        expect(Array.from(line).length).toBeLessThanOrEqual(11);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('幂等：同输入二次生成输出字节一致', async () => {
    const root = await makeRoot();
    try {
      await generateSubtitles({ root, sheetId: SHEET });
      const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET);
      const srt1 = await readFile(join(sheetDir, 'asr.srt'), 'utf8');
      const ass1 = await readFile(join(sheetDir, 'asr.ass'), 'utf8');
      await generateSubtitles({ root, sheetId: SHEET, force: true });
      expect(await readFile(join(sheetDir, 'asr.srt'), 'utf8')).toBe(srt1);
      expect(await readFile(join(sheetDir, 'asr.ass'), 'utf8')).toBe(ass1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('人工微调不被覆盖：仅 SRT 或仅 ASS 存在也默认跳过；--force 才覆盖', async () => {
    for (const only of ['srt', 'ass'] as const) {
      const root = await makeRoot();
      try {
        const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET);
        const manual = `人工校对后的 ${only.toUpperCase()}
`;
        await writeFile(join(sheetDir, `asr.${only}`), manual, 'utf8');
        const result = await generateSubtitles({ root, sheetId: SHEET });
        expect(result.skipped).toBe(true);
        expect(await readFile(join(sheetDir, `asr.${only}`), 'utf8')).toBe(manual);
        const asr = parseAsr(JSON.parse(await readFile(join(sheetDir, 'asr.json'), 'utf8')) as unknown);
        expect(asr.segmentation?.rules_version).toBe('v1');

        const forced = await generateSubtitles({ root, sheetId: SHEET, force: true });
        expect(forced.skipped).toBe(false);
        expect(await readFile(join(sheetDir, `asr.${only}`), 'utf8')).not.toBe(manual);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
  });

  it('非法行宽/非法 ASR 先校验后写：失败零落盘', async () => {
    const root = await makeRoot();
    try {
      const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET);
      await expect(
        generateSubtitles({ root, sheetId: SHEET, maxCharsPerLine: 3 }),
      ).rejects.toMatchObject({
        code: 'MD_SUBTITLE_INVALID',
      });
      expect(await readFile(join(sheetDir, 'asr.srt'), 'utf8').catch(() => undefined)).toBeUndefined();
      expect(await readFile(join(sheetDir, 'asr.ass'), 'utf8').catch(() => undefined)).toBeUndefined();
      const asr = JSON.parse(await readFile(join(sheetDir, 'asr.json'), 'utf8')) as Record<string, unknown>;
      expect(asr['segmentation']).toBeUndefined();

      const broken = JSON.parse(await readFile(join(sheetDir, 'asr.json'), 'utf8')) as Record<string, unknown>;
      broken['segments'] = [];
      await writeFile(join(sheetDir, 'asr.json'), JSON.stringify(broken), 'utf8');
      await expect(generateSubtitles({ root, sheetId: SHEET })).rejects.toMatchObject({
        code: 'MD_SCHEMA_INVALID',
      });
      expect(await readFile(join(sheetDir, 'asr.srt'), 'utf8').catch(() => undefined)).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('缺少 asr_segments_file / sheet 不存在给出稳定错误', async () => {
    const root = await makeRoot();
    try {
      await expect(
        generateSubtitles({ root, sheetId: '20260101_120000_ffff' }),
      ).rejects.toMatchObject({ code: 'MD_SUBTITLE_OUTPUT' });
      const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET);
      const sheet = JSON.parse(await readFile(join(sheetDir, 'sheet.json'), 'utf8')) as Record<string, unknown>;
      sheet['step4_asr'] = { raw_video_path: 'media/raw.mp4' };
      await writeFile(join(sheetDir, 'sheet.json'), JSON.stringify(sheet), 'utf8');
      await expect(generateSubtitles({ root, sheetId: SHEET })).rejects.toMatchObject({
        code: 'MD_SUBTITLE_OUTPUT',
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('buildSubtitles 纯函数：行宽与时间断言', () => {
    const artifacts = buildSubtitles(parseAsr(ASR));
    expect(artifacts.cues.length).toBeGreaterThan(0);
    expect(artifacts.segmentation.lineWidths.every((width) => width <= 11)).toBe(true);
    for (let index = 1; index < artifacts.cues.length; index += 1) {
      expect(artifacts.cues[index]!.startMs).toBeGreaterThanOrEqual(artifacts.cues[index - 1]!.endMs);
    }
  });

  it('精确时间轴：timingMode=exact、不写侧车、ASS 无估算注释（回归）', async () => {
    const root = await makeRoot();
    try {
      const result = await generateSubtitles({ root, sheetId: SHEET });
      expect(result.timingMode).toBe('exact');
      expect(result.metaFile).toBeNull();
      const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET);
      expect(await readFile(join(sheetDir, 'asr.srt.meta.json'), 'utf8').catch(() => undefined)).toBeUndefined();
      const ass = await readFile(join(sheetDir, 'asr.ass'), 'utf8');
      expect(ass).not.toContain('估算');
      expect(buildSubtitles(parseAsr(ASR)).timingMode).toBe('exact');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('估算时间轴：timingMode=estimated、写 SRT 侧车、ASS Comment 标注、SRT 仍合法', async () => {
    const root = await makeRoot();
    try {
      const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET);
      const estimatedAsr = {
        ...ASR,
        schema_version: 3,
        timing_mode: 'estimated',
        timing_source: 'deepseek-asr/char-weight-v1',
        segments: ASR.segments.map((segment) => ({ ...segment, timing: 'estimated' })),
      };
      await writeFile(join(sheetDir, 'asr.json'), JSON.stringify(parseAsr(estimatedAsr)), 'utf8');

      const result = await generateSubtitles({ root, sheetId: SHEET });
      expect(result.timingMode).toBe('estimated');
      expect(result.metaFile).toBe('asr.srt.meta.json');

      // 侧车元数据写出。
      const meta = JSON.parse(
        await readFile(join(sheetDir, 'asr.srt.meta.json'), 'utf8'),
      ) as { schema_version: number; timing_mode: string; timing_source: string | null };
      expect(meta).toMatchObject({
        schema_version: 1,
        timing_mode: 'estimated',
        timing_source: 'deepseek-asr/char-weight-v1',
      });

      // SRT 本体仍是合法格式：序号/时间轴/文本，无非标准行。
      const srt = await readFile(join(sheetDir, 'asr.srt'), 'utf8');
      const blocks = srt.trim().split('\n\n');
      expect(blocks).toHaveLength(result.cues);
      for (const [index, block] of blocks.entries()) {
        const lines = block.split('\n');
        expect(lines[0]).toBe(String(index + 1));
        expect(lines[1]).toMatch(/^\d{2}:\d{2}:\d{2},\d{3} --> \d{2}:\d{2}:\d{2},\d{3}$/);
        expect(lines.length).toBeGreaterThanOrEqual(3);
      }
      expect(srt).not.toContain('估算');

      // ASS 用标准 Comment 行标注，Dialogue 不受污染。
      const ass = await readFile(join(sheetDir, 'asr.ass'), 'utf8');
      expect(ass).toContain('Comment:');
      expect(ass).toContain('时间轴为估算');
      const dialogueLines = ass.split('\n').filter((line) => line.startsWith('Dialogue:'));
      expect(dialogueLines.length).toBe(result.cues);
      expect(dialogueLines.every((line) => !line.includes('估算'))).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
