import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const ACCOUNT = 'acc_video_off';
const SHEET = '20260102_120000_abcd';

function runCli(args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    encoding: 'utf8',
    env: { ...process.env, MEDIADESK_OFFLINE: '1', ...env },
  });
}

async function seed(root: string): Promise<string> {
  const accountDir = join(root, 'workspaces', ACCOUNT);
  const sheetDir = join(accountDir, 'sheets', SHEET);
  await mkdir(join(sheetDir, 'media'), { recursive: true });
  await mkdir(join(sheetDir, 'plans'), { recursive: true });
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
      step1_brief: { core_story: '视频禁用测试' },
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
      director_summary: '单段。',
      timeline: [{ order: 1, role: 'body', source: 'raw', start_ms: 0, end_ms: 1000 }],
    }),
    'utf8',
  );
  return sheetDir;
}

describe('视频能力默认禁用（v3.0）', () => {
  it('默认关闭：sheet render 返回 MD_CAPABILITY_DISABLED / 退出 2，且不调用 ffmpeg、不写产物', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-video-off-'));
    try {
      const sheetDir = await seed(root);
      const result = runCli([
        'sheet',
        'render',
        '--account',
        ACCOUNT,
        '--sheet',
        SHEET,
        '--root',
        root,
        '--json',
      ]);
      expect(result.status).toBe(2);
      const payload = JSON.parse(result.stdout.trim()) as {
        ok: boolean;
        error: { code: string; message: string; details?: unknown };
      };
      expect(payload.ok).toBe(false);
      expect(payload.error.code).toBe('MD_CAPABILITY_DISABLED');
      expect(payload.error.message).toContain('视频生成能力已禁用');
      expect(payload.error.message).toContain('MEDIADESK_VIDEO_ENABLED=1');
      // 零副作用：没有 render 目录，没有 manifest/ffmpeg 产物。
      await expect(readdir(join(sheetDir, 'render'))).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('配置文件显式开启后允许进入渲染流程（素材缺失仍是渲染错误，而非能力禁用）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-video-on-'));
    try {
      await seed(root);
      await mkdir(join(root, 'config'), { recursive: true });
      await writeFile(
        join(root, 'config', 'capabilities.json'),
        JSON.stringify({ schema_version: 1, features: { video_render: true, jianying_export: true } }),
        'utf8',
      );
      const result = runCli([
        'sheet',
        'render',
        '--account',
        ACCOUNT,
        '--sheet',
        SHEET,
        '--root',
        root,
        '--json',
      ]);
      // 素材不存在，因此以渲染校验错误失败——证明已越过能力门。
      const payload = JSON.parse(result.stdout.trim()) as { ok: boolean; error?: { code: string } };
      expect(payload.ok).toBe(false);
      expect(payload.error?.code).not.toBe('MD_CAPABILITY_DISABLED');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});
