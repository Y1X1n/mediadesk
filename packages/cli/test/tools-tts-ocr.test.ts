import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const ACCOUNT = 'acc_tools';
const SHEET = '20261207_000000_abcd';

function runCli(args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    encoding: 'utf8',
    env: { ...process.env, MEDIADESK_OFFLINE: '1', ...env },
  });
}

async function seedProviders(root: string, opts: { tts: boolean; ocr: boolean }): Promise<void> {
  await mkdir(join(root, 'config'), { recursive: true });
  await mkdir(join(root, 'workspaces', ACCOUNT, 'sheets', SHEET), { recursive: true });
  await writeFile(
    join(root, 'workspaces', ACCOUNT, 'handbook.json'),
    JSON.stringify({
      schema_version: 1,
      account_id: ACCOUNT,
      mode: 1,
      persona: { role: '店主', target_audience: '顾客' },
      editing_rules: { master_template: 'templates/master' },
    }),
    'utf8',
  );
  await writeFile(
    join(root, 'workspaces', ACCOUNT, 'sheets', SHEET, 'sheet.json'),
    JSON.stringify({
      schema_version: 1,
      sheet_id: SHEET,
      account_id: ACCOUNT,
      status: '1_brief',
      created_at: '2026-12-07T00:00:00.000Z',
      updated_at: '2026-12-07T00:00:00.000Z',
      step1_brief: { core_story: '素材', confirmed_at: '2026-12-07T00:00:00.000Z' },
    }),
    'utf8',
  );
  await writeFile(
    join(root, 'config', 'providers.json'),
    JSON.stringify({
      schema_version: 3,
      auth_channels: {
        compat_api: { type: 'api_key', base_url: '${OPENAI_COMPAT_BASE_URL}', api_key_env: 'OPENAI_COMPAT_API_KEY' },
      },
      task_routing: { deconstruct_and_writer: { primary: 'compat_api:your-text-model' } },
      budget_guard: { daily_api_limit_cny: 50, max_images_per_sheet: 4 },
      deepseek_tools: {
        enabled: true,
        base_url: 'https://api.deepseek.com',
        api_key_env: 'DEEPSEEK_API_KEY',
        tts: { enabled: opts.tts },
        ocr: { enabled: opts.ocr },
      },
    }),
    'utf8',
  );
}

describe('mdesk tools tts / ocr（未启用时明确禁用，无网络请求）', () => {
  it('未启用 tts/ocr → MD_DS_TOOLS_DISABLED；缺 --text/--file 用法错误', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-tools-cli-'));
    try {
      await seedProviders(root, { tts: false, ocr: false });

      const tts = runCli([
        'tools', 'tts', '--account', ACCOUNT, '--sheet', SHEET, '--text', '你好', '--consent',
        '--root', root, '--json',
      ]);
      expect(tts.status).not.toBe(0);
      expect(JSON.parse(tts.stdout.trim())).toMatchObject({ ok: false, error: { code: 'MD_DS_TOOLS_DISABLED' } });

      const img = join(root, 'scan.png');
      await writeFile(img, Buffer.from([1, 2, 3]), 'utf8');
      const ocr = runCli(['tools', 'ocr', '--file', img, '--consent', '--root', root, '--json']);
      expect(ocr.status).not.toBe(0);
      expect(JSON.parse(ocr.stdout.trim())).toMatchObject({ ok: false, error: { code: 'MD_DS_TOOLS_DISABLED' } });

      const missing = runCli(['tools', 'tts', '--account', ACCOUNT, '--sheet', SHEET, '--root', root, '--json']);
      expect(missing.status).not.toBe(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('启用但无 key → MD_DS_TOOLS_DISABLED（不静默改用其他厂商）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-tools-cli-'));
    try {
      await seedProviders(root, { tts: true, ocr: true });
      const tts = runCli(
        ['tools', 'tts', '--account', ACCOUNT, '--sheet', SHEET, '--text', '你好', '--consent', '--root', root, '--json'],
        { DEEPSEEK_API_KEY: '' },
      );
      expect(tts.status).not.toBe(0);
      expect(JSON.parse(tts.stdout.trim())).toMatchObject({ ok: false, error: { code: 'MD_DS_TOOLS_DISABLED' } });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('启用 + key：TTS 超字符预算拒绝（无网络）；OCR 不支持类型拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-tools-cli-'));
    try {
      // 预算 daily_tts_chars=0：任何字符都超限，避免真实网络。
      await mkdir(join(root, 'config'), { recursive: true });
      await writeFile(
        join(root, 'config', 'providers.json'),
        JSON.stringify({
          schema_version: 3,
          auth_channels: {
            compat_api: { type: 'api_key', base_url: '${OPENAI_COMPAT_BASE_URL}', api_key_env: 'OPENAI_COMPAT_API_KEY' },
          },
          task_routing: { deconstruct_and_writer: { primary: 'compat_api:your-text-model' } },
          budget_guard: { daily_api_limit_cny: 50, max_images_per_sheet: 4, daily_tts_chars: 0 },
          deepseek_tools: {
            enabled: true,
            base_url: 'https://api.deepseek.com',
            api_key_env: 'DEEPSEEK_API_KEY',
            tts: { enabled: true },
            ocr: { enabled: true },
          },
        }),
        'utf8',
      );
      await mkdir(join(root, 'workspaces', ACCOUNT, 'sheets', SHEET), { recursive: true });
      const tts = runCli(
        ['tools', 'tts', '--account', ACCOUNT, '--sheet', SHEET, '--text', '你好', '--consent', '--root', root, '--json'],
        { DEEPSEEK_API_KEY: 'sk-test' },
      );
      expect(tts.status).not.toBe(0);
      expect(JSON.parse(tts.stdout.trim())).toMatchObject({ ok: false, error: { code: 'MD_DS_TOOLS_BUDGET' } });

      const txt = join(root, 'a.txt');
      await writeFile(txt, 'x', 'utf8');
      const ocr = runCli(['tools', 'ocr', '--file', txt, '--consent', '--root', root, '--json'], {
        DEEPSEEK_API_KEY: 'sk-test',
      });
      expect(ocr.status).not.toBe(0);
      const payload = JSON.parse(ocr.stdout.trim()) as { ok: boolean; error: { code: string; message: string } };
      expect(payload.ok).toBe(false);
      expect(payload.error.message).toContain('不支持');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});
