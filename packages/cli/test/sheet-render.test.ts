import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveFfmpegPath } from '@mediadesk/render';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const ACCOUNT = 'acc_render_cli';
const SHEET = '20260102_120000_abcd';

function runCli(args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    encoding: 'utf8',
    env: { ...process.env, MEDIADESK_OFFLINE: '1', MEDIADESK_VIDEO_ENABLED: '1', ...env },
  });
}

function ffmpeg(args: string[]): void {
  const result = spawnSync(args[0] as string, args.slice(1), { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`fixture 生成失败: ${result.stderr}`);
  }
}

async function seed(root: string): Promise<string> {
  const ffmpegPath = await resolveFfmpegPath({ allowPathFallback: false });
  const accountDir = join(root, 'workspaces', ACCOUNT);
  const sheetDir = join(accountDir, 'sheets', SHEET);
  await mkdir(join(sheetDir, 'media'), { recursive: true });
  await mkdir(join(sheetDir, 'plans'), { recursive: true });
  ffmpeg([
    ffmpegPath,
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=c=0x203060:s=540x960:r=30:d=3',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=3',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-crf',
    '30',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-shortest',
    join(sheetDir, 'media', 'raw.mp4'),
  ]);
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
      status: '5_edited',
      created_at: '2026-01-02T12:00:00.000Z',
      updated_at: '2026-01-02T12:00:00.000Z',
      status_history: [{ from: null, to: '5_edited', at: '2026-01-02T12:00:00.000Z' }],
      step1_brief: { core_story: '测试素材' },
      step4_asr: { raw_video_path: 'media/raw.mp4', asr_segments_file: 'asr.json' },
      step5_edit: { edit_plan_path: 'plans/edit_plan.json' },
    }),
    'utf8',
  );
  await writeFile(
    join(sheetDir, 'plans', 'edit_plan.json'),
    JSON.stringify({
      schema_version: 1,
      sheet_id: SHEET,
      account_id: ACCOUNT,
      template_draft: 'templates/master',
      source_media: { raw: 'media/raw.mp4' },
      director_summary: '硬切两段，压到 2 秒。',
      timeline: [
        { order: 1, role: 'hook_reordered', source: 'raw', start_ms: 0, end_ms: 1000 },
        { order: 2, role: 'cta', source: 'raw', start_ms: 1500, end_ms: 2500 },
      ],
    }),
    'utf8',
  );
  return sheetDir;
}

describe('mdesk sheet render（S3-5）', () => {
  it('edit_plan → manifest → 成片；JSON 单行且 ffprobe 通过', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-render-cli-'));
    try {
      const sheetDir = await seed(root);
      const result = runCli([
        'sheet',
        'render',
        '--account',
        ACCOUNT,
        '--sheet',
        SHEET,
        '--run-id',
        'run_cli1',
        '--retries',
        '0',
        '--root',
        root,
        '--json',
      ]);
      expect(result.status, result.stderr).toBe(0);
      const lines = result.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      const payload = JSON.parse(lines[0]!) as {
        ok: boolean;
        data: {
          outputFile: string;
          specPassed: boolean;
          durationMs: number;
          targetDurationMs: number;
          loudness: { measured: boolean; output_i: number | null };
          runId: string;
        };
      };
      expect(payload.ok).toBe(true);
      expect(payload.data.runId).toBe('run_cli1');
      expect(payload.data.outputFile).toBe('render/run_cli1/final.mp4');
      expect(payload.data.specPassed).toBe(true);
      expect(payload.data.targetDurationMs).toBe(2000);
      expect(payload.data.durationMs).toBeGreaterThanOrEqual(1800);
      expect(payload.data.durationMs).toBeLessThanOrEqual(2200);
      expect(payload.data.loudness.measured).toBe(true);
      expect(Math.abs((payload.data.loudness.output_i ?? 0) + 14)).toBeLessThanOrEqual(1);
      expect((await stat(join(sheetDir, 'render', 'run_cli1', 'final.mp4'))).size).toBeGreaterThan(0);
      const probe = JSON.parse(
        await readFile(join(sheetDir, 'render', 'run_cli1', 'ffprobe.json'), 'utf8'),
      ) as { streams: Array<{ codec_type?: string; width?: number; height?: number }> };
      const video = probe.streams.find((stream) => stream.codec_type === 'video');
      expect(video).toMatchObject({ width: 1080, height: 1920 });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 120_000);

  it('缺 --sheet 用法错误 2；不存在 sheet 稳定错误码', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-render-cli-'));
    try {
      await seed(root);
      const missingFlag = runCli(['sheet', 'render', '--root', root, '--json']);
      expect(missingFlag.status).toBe(2);
      const notFound = runCli([
        'sheet',
        'render',
        '--sheet',
        '20260102_120000_ffff',
        '--root',
        root,
        '--json',
      ]);
      expect(notFound.status).not.toBe(0);
      const payload = JSON.parse(notFound.stdout.trim()) as { ok: boolean; error: { code: string } };
      expect(payload.ok).toBe(false);
      expect(payload.error.code).toBe('MD_RENDER_VALIDATION');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('非法 run-id 被拒绝，不产出 final.mp4', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-render-cli-'));
    try {
      const sheetDir = await seed(root);
      const result = runCli([
        'sheet',
        'render',
        '--account',
        ACCOUNT,
        '--sheet',
        SHEET,
        '--run-id',
        'bad id',
        '--root',
        root,
        '--json',
      ]);
      expect(result.status).not.toBe(0);
      const payload = JSON.parse(result.stdout.trim()) as { ok: boolean; error: { code: string } };
      expect(payload.error.code).toBe('MD_RENDER_VALIDATION');
      await expect(stat(join(sheetDir, 'render', 'bad id', 'final.mp4'))).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});
