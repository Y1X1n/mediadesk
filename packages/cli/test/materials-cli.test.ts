import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const EXAMPLE = fileURLToPath(
  new URL('../../../config/materials_sources.example.json', import.meta.url),
);

function runCli(args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    encoding: 'utf8',
    env: { ...process.env, MEDIADESK_OFFLINE: '1', ...env },
  });
}

describe('materials CLI（fetch/import/list）', () => {
  it('离线 fetch 去重、import、list 过滤；审计落盘', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-materials-cli-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-materials-app-'));
    const env = { HOME: appDir, USERPROFILE: appDir };
    try {
      await mkdir(join(root, 'config'), { recursive: true });
      await writeFile(join(root, 'config', 'materials_sources.json'), await readFile(EXAMPLE, 'utf8'), 'utf8');
      const fixturePath = join(root, 'config', 'public_api_fixture.json');
      await writeFile(
        fixturePath,
        JSON.stringify({
          items: [
            {
              canonical_url: 'https://example.com/hot/1',
              title: '热点一',
              summary: '公开热点元数据',
              tags: ['热点'],
              content_hash: 'a'.repeat(64),
            },
            {
              canonical_url: 'https://example.com/hot/2',
              title: '热点二',
              summary: '第二条公开元数据',
              tags: ['热点'],
              content_hash: 'b'.repeat(64),
            },
          ],
        }),
        'utf8',
      );

      let result = runCli(
        [
          'materials',
          'fetch',
          '--source',
          'public_api_fixture',
          '--keyword',
          '热点',
          '--limit',
          '10',
          '--config',
          join(root, 'config', 'materials_sources.json'),
          '--fixture',
          fixturePath,
          '--root',
          root,
          '--json',
        ],
        env,
      );
      expect(result.status).toBe(0);
      const fetched = JSON.parse(result.stdout.trim()) as {
        ok: boolean;
        data: { fetched: number; saved: Array<{ materialId: string; duplicate: boolean }> };
      };
      expect(fetched.ok).toBe(true);
      expect(fetched.data.fetched).toBe(2);
      expect(fetched.data.saved).toHaveLength(2);
      const firstId = fetched.data.saved[0]?.materialId as string;
      expect(
        await readFile(
          join(root, 'public_pool', 'materials', 'items', `${firstId}.json`),
          'utf8',
        ),
      ).toContain('热点一');

      result = runCli(
        [
          'materials',
          'fetch',
          '--source',
          'public_api_fixture',
          '--keyword',
          '热点',
          '--limit',
          '10',
          '--config',
          join(root, 'config', 'materials_sources.json'),
          '--fixture',
          fixturePath,
          '--root',
          root,
          '--json',
        ],
        env,
      );
      expect(result.status).toBe(0);
      const duplicate = JSON.parse(result.stdout.trim()) as {
        data: { duplicates: number; saved: Array<{ duplicate: boolean }> };
      };
      expect(duplicate.data.duplicates).toBe(2);
      expect(duplicate.data.saved.every((item) => item.duplicate)).toBe(true);

      result = runCli(
        [
          'materials',
          'import',
          '--url',
          'https://example.com/user/1',
          '--title',
          '用户链接',
          '--summary',
          '用户提供的链接元数据',
          '--license',
          'user_owned',
          '--tag',
          '用户',
          '--root',
          root,
          '--json',
        ],
        env,
      );
      expect(result.status).toBe(0);
      const imported = JSON.parse(result.stdout.trim()) as {
        data: { imported: number; items: Array<{ license: string }> };
      };
      expect(imported.data.imported).toBe(1);
      expect(imported.data.items[0]?.license).toBe('user_owned');

      result = runCli(
        ['materials', 'list', '--tag', '热点', '--license', 'public_domain', '--root', root, '--json'],
        env,
      );
      expect(result.status).toBe(0);
      const listed = JSON.parse(result.stdout.trim()) as {
        data: { count: number; items: Array<{ title: string }> };
      };
      expect(listed.data.count).toBe(2);
      expect(listed.data.items.map((item) => item.title).sort()).toEqual(['热点一', '热点二']);

      const audit = await readFile(join(appDir, '.mediadesk', 'logs', 'materials-audit.jsonl'), 'utf8');
      expect(audit).toContain('public_api_fixture');
      expect(audit).toContain('user_export');
      expect(audit).not.toContain('公开热点元数据');
      expect(audit).not.toContain(root);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  }, 30_000);

  it('未登记源拒绝；关闭开关零请求', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-materials-cli-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-materials-app-'));
    const env = { HOME: appDir, USERPROFILE: appDir };
    try {
      await mkdir(join(root, 'config'), { recursive: true });
      await writeFile(join(root, 'config', 'materials_sources.json'), await readFile(EXAMPLE, 'utf8'), 'utf8');
      let result = runCli(
        [
          'materials',
          'fetch',
          '--source',
          'unregistered_source',
          '--keyword',
          'x',
          '--root',
          root,
          '--json',
        ],
        env,
      );
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('MD_MATERIAL_SOURCE_DENIED');

      result = runCli(
        [
          'materials',
          'fetch',
          '--source',
          'public_api_fixture',
          '--keyword',
          'x',
          '--root',
          root,
          '--json',
        ],
        { ...env, MEDIADESK_MATERIALS_DISABLED: '1' },
      );
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('MD_MATERIALS_DISABLED');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });
});