import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const ACCOUNT = 'acc_sub';
const SHEET = '20260101_120000_abcd';

function runCli(args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    encoding: 'utf8',
    env: { ...process.env, MEDIADESK_OFFLINE: '1', ...env },
  });
}

async function seed(root: string): Promise<string> {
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
      editing_rules: { master_template: 'templates/master', subtitle_max_chars_per_line: 11 },
    }),
    'utf8',
  );
  await writeFile(
    join(sheetDir, 'sheet.json'),
    JSON.stringify({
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
    'utf8',
  );
  await writeFile(
    join(sheetDir, 'asr.json'),
    JSON.stringify({
      schema_version: 2,
      sheet_id: SHEET,
      account_id: ACCOUNT,
      duration_ms: 4000,
      segments: [
        { start_ms: 0, end_ms: 2000, text: '开场就抛结果，三小时卖出三十份。' },
        { start_ms: 2000, end_ms: 4000, text: '再补冲突背景与行动建议。' },
      ],
    }),
    'utf8',
  );
  return sheetDir;
}

describe('mdesk sheet subtitle（S3-3）', () => {
  it('生成 SRT/ASS、JSON 单行、行宽与 segmentation', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-subtitle-cli-'));
    try {
      const sheetDir = await seed(root);
      const result = runCli(['sheet', 'subtitle', '--account', ACCOUNT, '--sheet', SHEET, '--root', root, '--json']);
      expect(result.status, result.stderr).toBe(0);
      const lines = result.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      const payload = JSON.parse(lines[0]!) as {
        ok: boolean;
        data: { srtFile: string; assFile: string; maxLineWidth: number; maxCharsPerLine: number };
      };
      expect(payload.ok).toBe(true);
      expect(payload.data).toMatchObject({ srtFile: 'asr.srt', assFile: 'asr.ass', maxCharsPerLine: 11 });
      expect(payload.data.maxLineWidth).toBeLessThanOrEqual(11);
      expect(await readFile(join(sheetDir, 'asr.srt'), 'utf8')).toContain('-->');
      expect(await readFile(join(sheetDir, 'asr.ass'), 'utf8')).toContain('[V4+ Styles]');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('human 摘要标注时间轴：精确；estimated 输入标注估算并写侧车', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-subtitle-cli-'));
    try {
      const sheetDir = await seed(root);
      const exact = runCli(['sheet', 'subtitle', '--account', ACCOUNT, '--sheet', SHEET, '--root', root]);
      expect(exact.status, exact.stderr).toBe(0);
      expect(exact.stdout).toContain('时间轴：精确');

      await writeFile(
        join(sheetDir, 'asr.json'),
        JSON.stringify({
          schema_version: 3,
          sheet_id: SHEET,
          account_id: ACCOUNT,
          duration_ms: 4000,
          timing_mode: 'estimated',
          timing_source: 'deepseek-asr/char-weight-v1',
          segments: [
            { start_ms: 0, end_ms: 2000, text: '开场就抛结果，三小时卖出三十份。', timing: 'estimated' },
            { start_ms: 2000, end_ms: 4000, text: '再补冲突背景与行动建议。', timing: 'estimated' },
          ],
        }),
        'utf8',
      );
      const estimated = runCli([
        'sheet', 'subtitle', '--account', ACCOUNT, '--sheet', SHEET, '--force', '--root', root, '--json',
      ]);
      expect(estimated.status, estimated.stderr).toBe(0);
      const payload = JSON.parse(estimated.stdout.trim()) as {
        data: { timingMode: string; metaFile: string | null };
      };
      expect(payload.data.timingMode).toBe('estimated');
      expect(payload.data.metaFile).toBe('asr.srt.meta.json');
      expect(await readFile(join(sheetDir, 'asr.srt.meta.json'), 'utf8')).toContain('estimated');

      const human = runCli([
        'sheet', 'subtitle', '--account', ACCOUNT, '--sheet', SHEET, '--force', '--root', root,
      ]);
      expect(human.status, human.stderr).toBe(0);
      expect(human.stdout).toContain('时间轴：估算');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('缺 --sheet 用法错误 2；不存在 sheet 退出非 0 且稳定码', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-subtitle-cli-'));
    try {
      await seed(root);
      const missingFlag = runCli(['sheet', 'subtitle', '--root', root, '--json']);
      expect(missingFlag.status).toBe(2);
      const notFound = runCli(['sheet', 'subtitle', '--sheet', '20260101_120000_ffff', '--root', root, '--json']);
      expect(notFound.status).not.toBe(0);
      const payload = JSON.parse(notFound.stdout.trim()) as { ok: boolean; error: { code: string } };
      expect(payload.ok).toBe(false);
      expect(payload.error.code).toBe('MD_SUBTITLE_OUTPUT');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});


describe('mdesk sheet subtitle --force', () => {
  it('默认保护人工微调，--force 覆盖', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-subtitle-cli-'));
    try {
      const sheetDir = await seed(root);
      await writeFile(join(sheetDir, 'asr.srt'), '人工字幕' + String.fromCharCode(10), 'utf8');
      const skipped = runCli(['sheet', 'subtitle', '--account', ACCOUNT, '--sheet', SHEET, '--root', root, '--json']);
      expect(skipped.status, skipped.stderr).toBe(0);
      const skippedPayload = JSON.parse(skipped.stdout.trim()) as { data: { skipped: boolean } };
      expect(skippedPayload.data.skipped).toBe(true);
      expect(await readFile(join(sheetDir, 'asr.srt'), 'utf8')).toBe('人工字幕' + String.fromCharCode(10));

      const forced = runCli(['sheet', 'subtitle', '--account', ACCOUNT, '--sheet', SHEET, '--force', '--root', root, '--json']);
      expect(forced.status, forced.stderr).toBe(0);
      const forcedPayload = JSON.parse(forced.stdout.trim()) as { data: { skipped: boolean } };
      expect(forcedPayload.data.skipped).toBe(false);
      expect(await readFile(join(sheetDir, 'asr.srt'), 'utf8')).not.toBe('人工字幕' + String.fromCharCode(10));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
