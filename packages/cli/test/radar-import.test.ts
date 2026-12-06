import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const ACCOUNT = 'acc_radar_import';

function runCli(args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    encoding: 'utf8',
    env: { ...process.env, MEDIADESK_OFFLINE: '1', ...env },
  });
}

const HEADER =
  'source,source_item_id,canonical_url,author,title,published_at,observed_at,followers,likes,saves,plays,license,usage_scope';

function row(overrides: Partial<Record<string, string>> = {}): string {
  const base: Record<string, string> = {
    source: 'user_import',
    source_item_id: 'v1',
    canonical_url: 'https://example.com/v1',
    author: '小王',
    title: '标题 A',
    published_at: '2026-01-01T00:00:00.000Z',
    observed_at: '2026-01-05T00:00:00.000Z',
    followers: '1000',
    likes: '120',
    saves: '30',
    plays: '5000',
    license: 'user_authorized',
    usage_scope: 'internal_reference',
  };
  return Object.values({ ...base, ...overrides }).join(',');
}

describe('mdesk radar import（F01）', () => {
  it('CSV 导入：JSON envelope、added/duplicate/failed、重复导入幂等', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-radar-import-'));
    const file = join(root, 'refs.csv');
    try {
      await writeFile(
        file,
        `${HEADER}\n${row()}\n${row({ source_item_id: 'v2', canonical_url: 'https://example.com/v2', title: '标题 B' })}\n`,
        'utf8',
      );
      const first = runCli(['radar', 'import', '--account', ACCOUNT, '--file', file, '--root', root, '--json']);
      expect(first.status, first.stderr).toBe(0);
      const lines = first.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      const payload = JSON.parse(lines[0] as string) as {
        ok: boolean;
        data: { added: number; duplicate: number; failed: unknown[]; total: number; batchId: string };
      };
      expect(payload.ok).toBe(true);
      expect(payload.data).toMatchObject({ added: 2, duplicate: 0, failed: [], total: 2 });
      expect(payload.data.batchId).toMatch(/^imp_[a-f0-9]{8}$/);

      const filesFirst = (await readdir(join(root, 'public_pool', 'radar', 'references', 'items'))).sort();
      const second = runCli(['radar', 'import', '--account', ACCOUNT, '--file', file, '--root', root, '--json']);
      expect(second.status).toBe(0);
      const secondPayload = JSON.parse(second.stdout.trim()) as {
        data: { added: number; duplicate: number; total: number };
      };
      expect(secondPayload.data).toMatchObject({ added: 0, duplicate: 2, total: 2 });
      expect((await readdir(join(root, 'public_pool', 'radar', 'references', 'items'))).sort()).toEqual(filesFirst);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('行级失败带行号；缺失粉丝存 null；账号隔离', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-radar-import-'));
    const file = join(root, 'refs.csv');
    try {
      await writeFile(
        file,
        `${HEADER}\n${row({ followers: '' })}\n${row({ source_item_id: '', canonical_url: '', title: '缺键' })}\n`,
        'utf8',
      );
      const result = runCli(['radar', 'import', '--account', ACCOUNT, '--file', file, '--root', root, '--json']);
      expect(result.status).toBe(0);
      const payload = JSON.parse(result.stdout.trim()) as {
        data: { added: number; failed: Array<{ line: number; reason: string }> };
      };
      expect(payload.data.added).toBe(1);
      expect(payload.data.failed).toHaveLength(1);
      expect(payload.data.failed[0]?.line).toBe(3);
      expect(payload.data.failed[0]?.reason).toContain('至少提供一个');

      const dir = join(root, 'public_pool', 'radar', 'references', 'items');
      const entries = await readdir(dir);
      const item = JSON.parse(await readFile(join(dir, entries[0] as string), 'utf8')) as {
        metrics: { followers: number | null };
        account_id: string;
      };
      expect(item.metrics.followers).toBeNull();
      expect(item.account_id).toBe(ACCOUNT);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('缺 --account/--file 用法错误；文件不存在稳定错误码', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-radar-import-'));
    try {
      const missing = runCli(['radar', 'import', '--account', ACCOUNT, '--root', root, '--json']);
      expect(missing.status).toBe(2);
      const missingFile = runCli([
        'radar',
        'import',
        '--account',
        ACCOUNT,
        '--file',
        join(root, 'nope.csv'),
        '--root',
        root,
        '--json',
      ]);
      expect(missingFile.status).not.toBe(0);
      const payload = JSON.parse(missingFile.stdout.trim()) as { error: { code: string } };
      expect(payload.error.code).toBe('MD_RADAR_STORE_INVALID');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});
