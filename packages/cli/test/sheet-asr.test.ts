import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const ACCOUNT = 'acc_cli_asr';
const SHEET_ID = '20260101_120000_abcd';

function sheet(): Record<string, unknown> {
  return {
    schema_version: 1,
    sheet_id: SHEET_ID,
    account_id: ACCOUNT,
    status: '3_prepped',
    created_at: '2026-01-01T12:00:00.000Z',
    updated_at: '2026-01-01T12:00:00.000Z',
    status_history: [{ from: null, to: '3_prepped', at: '2026-01-01T12:00:00.000Z' }],
    step1_brief: { core_story: '测试素材' },
    step4_asr: {
      jianying_source_draft: '草稿 01',
      raw_video_path: 'media/raw.mp4',
      asr_segments_file: 'asr.json',
    },
  };
}

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-cli-asr-'));
  const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET_ID);
  await mkdir(join(sheetDir, 'media'), { recursive: true });
  await writeFile(join(sheetDir, 'media', 'raw.mp4'), 'raw');
  await writeFile(join(sheetDir, 'sheet.json'), JSON.stringify(sheet()), 'utf8');
  return root;
}

function runAsr(args: string[]): ReturnType<typeof spawnSync> {
  return spawnSync(process.execPath, [MAIN, 'sheet', 'asr', ...args], {
    encoding: 'utf8',
    env: { ...process.env, MEDIADESK_OFFLINE: '1' },
  });
}

describe('mdesk sheet asr CLI', () => {
  it('命令已注册；缺少 --sheet 返回用法错误 2', () => {
    const result = runAsr(['--json']);
    expect(result.status).toBe(2);
    const envelope = JSON.parse(result.stdout.trim()) as {
      ok: boolean;
      error: { code: string };
    };
    expect(envelope.ok).toBe(false);
    expect(envelope.error.code).toBe('MD_USAGE');
  });

  it('未显式同意时上传前拒绝（退出 1）', async () => {
    const root = await makeRoot();
    try {
      const result = runAsr(['--root', root, '--sheet', SHEET_ID, '--json']);
      expect(result.status).toBe(1);
      const envelope = JSON.parse(result.stdout.trim()) as {
        ok: boolean;
        error: { code: string };
      };
      expect(envelope.ok).toBe(false);
      expect(envelope.error.code).toBe('MD_ASR_CONSENT_REQUIRED');
      expect(result.stdout).not.toContain(root);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('非 cloud 通道明确拒绝', async () => {
    const root = await makeRoot();
    try {
      const result = runAsr([
        '--root',
        root,
        '--sheet',
        SHEET_ID,
        '--provider',
        'local',
        '--consent',
        '--json',
      ]);
      expect(result.status).toBe(1);
      const envelope = JSON.parse(result.stdout.trim()) as { error: { code: string } };
      expect(envelope.error.code).toBe('MD_ASR_PROVIDER_UNAVAILABLE');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
