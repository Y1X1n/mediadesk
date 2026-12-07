import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const ACCOUNT = 'acc_radar_list';

function runCli(args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    encoding: 'utf8',
    env: { ...process.env, MEDIADESK_OFFLINE: '1', ...env },
  });
}

const HEADER =
  'source,source_item_id,canonical_url,author,title,published_at,observed_at,followers,likes,saves,plays,license,usage_scope';

function row(followers: string, likes: string, id: string, title: string): string {
  return [
    'user_import',
    id,
    `https://example.com/${id}`,
    '小王',
    title,
    '2026-01-01T00:00:00.000Z',
    '2026-01-02T00:00:00.000Z',
    followers,
    likes,
    '30',
    '5000',
    'user_authorized',
    'internal_reference',
  ].join(',');
}

async function seedRefs(root: string): Promise<void> {
  const file = join(root, 'refs.csv');
  await writeFile(
    file,
    [
      HEADER,
      row('800', '80', 'known', '低粉作品'),
      row('', '50', 'unknown', '粉丝未知作品'),
      row('50000', '500', 'big', '大号作品'),
    ].join('\n'),
    'utf8',
  );
  const result = runCli(['radar', 'import', '--account', ACCOUNT, '--file', file, '--root', root, '--json']);
  expect(result.status, result.stderr).toBe(0);
}

interface ListPayload {
  ok: boolean;
  data: {
    total: number;
    included: number;
    returned: number;
    items: Array<{
      referenceId: string;
      title: string;
      followers: number | null;
      likes: number | null;
      fansUnknown: boolean;
      included: boolean;
      excludedReason: string | null;
    }>;
    excluded: Array<{ referenceId: string; fansUnknown: boolean; excludedReason: string | null }>;
  };
}

describe('mdesk radar list（B2）', () => {
  it('全量列表：每条带 fansUnknown；粉丝未知单独标记', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-radar-list-'));
    try {
      await seedRefs(root);
      const result = runCli(['radar', 'list', '--account', ACCOUNT, '--root', root, '--json']);
      expect(result.status, result.stderr).toBe(0);
      const payload = JSON.parse(result.stdout.trim()) as ListPayload;
      expect(payload.ok).toBe(true);
      expect(payload.data.total).toBe(3);
      expect(payload.data.included).toBe(3);
      const unknown = payload.data.items.find((item) => item.referenceId && item.fansUnknown);
      expect(unknown?.fansUnknown).toBe(true);
      expect(unknown?.followers).toBeNull();
      // 全量时无排除项。
      expect(payload.data.excluded).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('--low-fan：粉丝未知被排除且给出原因（不当作低粉）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-radar-list-'));
    try {
      await seedRefs(root);
      const result = runCli(['radar', 'list', '--account', ACCOUNT, '--low-fan', '--root', root, '--json']);
      expect(result.status, result.stderr).toBe(0);
      const payload = JSON.parse(result.stdout.trim()) as ListPayload;
      // 仅 low fan（800 ≤ 5000）入选；unknown 与大号被排除。
      expect(payload.data.included).toBe(1);
      expect(payload.data.items.map((item) => item.title)).toContain('低粉作品');
      const excluded = payload.data.excluded;
      expect(excluded).toHaveLength(2);
      const unknownExcluded = excluded.find((entry) => entry.fansUnknown);
      expect(unknownExcluded?.excludedReason).toBe('fans_unknown');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('--min-likes 与 --limit：点赞未知不满足；limit 截断入选集', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-radar-list-'));
    try {
      await seedRefs(root);
      const result = runCli([
        'radar', 'list', '--account', ACCOUNT, '--min-likes', '100', '--limit', '1', '--root', root, '--json',
      ]);
      expect(result.status, result.stderr).toBe(0);
      const payload = JSON.parse(result.stdout.trim()) as ListPayload;
      // likes ≥ 100：仅 big(500)；unknown(50)/known(80) 被排除。
      expect(payload.data.items.map((item) => item.title)).toEqual(['大号作品']);
      expect(payload.data.returned).toBe(1);
      const excludedLikes = payload.data.excluded.filter((entry) => entry.excludedReason === 'likes_below_min');
      expect(excludedLikes).toHaveLength(2);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('human 摘要说明「粉丝未知不参与低粉筛选」；缺 --account 用法错误', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-radar-list-'));
    try {
      await seedRefs(root);
      const human = runCli(['radar', 'list', '--account', ACCOUNT, '--low-fan', '--root', root]);
      expect(human.status, human.stderr).toBe(0);
      expect(human.stdout).toContain('粉丝未知');
      expect(human.stdout).toContain('不参与低粉筛选');

      const missing = runCli(['radar', 'list', '--root', root, '--json']);
      expect(missing.status).toBe(2);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});
