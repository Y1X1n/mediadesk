import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));

function runCli(args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    encoding: 'utf8',
    env: { ...process.env, MEDIADESK_OFFLINE: '1', ...env },
  });
}

async function seedProviders(root: string, opts: { search: boolean; fetch: boolean }): Promise<void> {
  await mkdir(join(root, 'config'), { recursive: true });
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
        search: { enabled: opts.search },
        fetch: { enabled: opts.fetch },
      },
    }),
    'utf8',
  );
}

describe('mdesk tools search / fetch（默认禁用，零请求）', () => {
  it('未启用 → MD_DS_TOOLS_DISABLED；缺 providers → MD_CFG_MISSING', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-search-cli-'));
    try {
      const missing = runCli(['tools', 'search', '--query', 'x', '--root', root, '--json']);
      expect(missing.status).not.toBe(0);
      expect(JSON.parse(missing.stdout.trim())).toMatchObject({ ok: false, error: { code: 'MD_CFG_MISSING' } });

      await seedProviders(root, { search: false, fetch: false });
      const search = runCli(['tools', 'search', '--query', 'x', '--root', root, '--json'], {
        DEEPSEEK_API_KEY: 'sk-test',
      });
      expect(search.status).not.toBe(0);
      expect(JSON.parse(search.stdout.trim())).toMatchObject({ ok: false, error: { code: 'MD_DS_TOOLS_DISABLED' } });

      const fetch = runCli(['tools', 'fetch', '--url', 'https://example.com', '--root', root, '--json'], {
        DEEPSEEK_API_KEY: 'sk-test',
      });
      expect(fetch.status).not.toBe(0);
      expect(JSON.parse(fetch.stdout.trim())).toMatchObject({ ok: false, error: { code: 'MD_DS_TOOLS_DISABLED' } });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('启用但无 key → MD_DS_TOOLS_DISABLED（不静默改用其他厂商）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-search-cli-'));
    try {
      await seedProviders(root, { search: true, fetch: true });
      const search = runCli(['tools', 'search', '--query', 'x', '--root', root, '--json'], { DEEPSEEK_API_KEY: '' });
      expect(search.status).not.toBe(0);
      expect(JSON.parse(search.stdout.trim())).toMatchObject({ ok: false, error: { code: 'MD_DS_TOOLS_DISABLED' } });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('启用+key：SSRF 内网 URL 在发请求前拒绝（无网络）；非法 count 拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-search-cli-'));
    try {
      await seedProviders(root, { search: true, fetch: true });
      const ssrf = runCli(['tools', 'fetch', '--url', 'https://169.254.169.254/latest/meta-data', '--root', root, '--json'], {
        DEEPSEEK_API_KEY: 'sk-test',
      });
      expect(ssrf.status).not.toBe(0);
      const payload = JSON.parse(ssrf.stdout.trim()) as { ok: boolean; error: { message: string } };
      expect(payload.ok).toBe(false);
      expect(payload.error.message).toContain('拒绝');

      const http = runCli(['tools', 'fetch', '--url', 'http://example.com', '--root', root, '--json'], {
        DEEPSEEK_API_KEY: 'sk-test',
      });
      expect(http.status).not.toBe(0);
      expect(JSON.parse(http.stdout.trim())).toMatchObject({ ok: false, error: { message: expect.stringContaining('https') } });

      const badCount = runCli(['tools', 'search', '--query', 'x', '--count', '999', '--root', root, '--json'], {
        DEEPSEEK_API_KEY: 'sk-test',
      });
      expect(badCount.status).not.toBe(0);
      expect(JSON.parse(badCount.stdout.trim())).toMatchObject({ ok: false, error: { message: expect.stringContaining('count') } });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});
