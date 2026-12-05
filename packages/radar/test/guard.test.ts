import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError, parseRadarItem } from '@mediadesk/core';
import {
  RadarStore,
  radarItemsToCsv,
  neutralizeFormula,
} from '../src/index.js';

const NOW = () => new Date('2026-01-02T03:04:05.000Z');

function item(overrides: Record<string, unknown> = {}) {
  return parseRadarItem({
    schema_version: 1,
    radar_item_id: 'r_aaaaaaaa',
    source: 'user_import',
    source_kind: 'user_import',
    form: 'post',
    url: 'https://example.com/a',
    author: 'owner',
    title: '标题',
    excerpt: '',
    followers: 100,
    likes: 10,
    saves: null,
    plays: null,
    like_fan_ratio: 0.1,
    published_at: null,
    tags: [],
    license: 'user_owned',
    status: 'new',
    imported_at: '2026-01-02T00:00:00.000Z',
    ...overrides,
  });
}

async function junction(target: string, link: string): Promise<void> {
  await symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir');
}

async function writeItem(dir: string, value: Record<string, unknown>): Promise<void> {
  await writeFile(join(dir, `${String(value['radar_item_id'])}.json`), JSON.stringify(value), 'utf8');
}

async function seedWorkspace(root: string): Promise<string> {
  const accountB = join(root, 'workspaces', 'acc_b');
  const itemsB = join(accountB, 'radar-items');
  await mkdir(itemsB, { recursive: true });
  await writeItem(itemsB, item({ radar_item_id: 'r_bbbbbbbb', title: 'acc_b 私有条目' }));
  return accountB;
}

async function catchEscape(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError');
}

describe('B1 雷达根/items/topics 真实 junction 拒绝', () => {
  it('items 指向 workspaces/acc_b：search/export 拒绝且不读 acc_b', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-radar-guard-'));
    try {
      const accountB = await seedWorkspace(root);
      const radar = join(root, 'public_pool', 'radar');
      await mkdir(radar, { recursive: true });
      await junction(join(accountB, 'radar-items'), join(radar, 'items'));
      const store = new RadarStore({ root, now: NOW });
      expect((await catchEscape(store.search())).code).toBe('MD_PATH_ESCAPE');
      expect((await catchEscape(store.get('r_bbbbbbbb'))).code).toBe('MD_PATH_ESCAPE');
      const before = await readFile(join(accountB, 'radar-items', 'r_bbbbbbbb.json'), 'utf8');
      expect(before).toContain('acc_b 私有条目');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('topics/acc_a 指向 workspaces/acc_b：listTopics/shortlist 拒绝且零写入', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-radar-guard-'));
    try {
      const accountB = await seedWorkspace(root);
      const radar = join(root, 'public_pool', 'radar');
      const items = join(radar, 'items');
      const topics = join(radar, 'topics');
      await mkdir(items, { recursive: true });
      await mkdir(topics, { recursive: true });
      await writeItem(items, item());
      await junction(accountB, join(topics, 'acc_a'));
      const store = new RadarStore({ root, now: NOW });
      expect((await catchEscape(store.listTopics('acc_a'))).code).toBe('MD_PATH_ESCAPE');
      expect(
        (await catchEscape(store.shortlist({ accountId: 'acc_a', radarItemId: 'r_aaaaaaaa' }))).code,
      ).toBe('MD_PATH_ESCAPE');
      const files = await readFile(join(accountB, 'radar-items', 'r_bbbbbbbb.json'), 'utf8');
      expect(files).toContain('acc_b 私有条目');
      expect(await readFile(join(accountB, 'r_aaaaaaaa.json'), 'utf8').catch(() => undefined)).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('public_pool/radar 根指向 workspaces/acc_b：读写均拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-radar-guard-'));
    try {
      const accountB = await seedWorkspace(root);
      await mkdir(join(root, 'public_pool'), { recursive: true });
      await junction(accountB, join(root, 'public_pool', 'radar'));
      const store = new RadarStore({ root, now: NOW });
      expect((await catchEscape(store.search())).code).toBe('MD_PATH_ESCAPE');
      expect(
        (
          await catchEscape(
            store.save(
              { url: 'https://example.com/new', title: '新条目', license: 'user_owned' },
              {
                id: 'user_import',
                enabled: true,
                sourceKind: 'user_import',
                license: 'user_owned',
                rateLimit: { perMinute: 60, daily: 1000 },
                requiresUserKey: false,
              },
            ),
          )
        ).code,
      ).toBe('MD_PATH_ESCAPE');
      expect(await readFile(join(accountB, 'radar-items', 'r_bbbbbbbb.json'), 'utf8')).toContain(
        'acc_b 私有条目',
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('B2 CSV 公式注入', () => {
  it('= + - @ Tab CR 前置单引号，正常文本不变', () => {
    expect(neutralizeFormula('=cmd|calc')).toBe("'=cmd|calc");
    expect(neutralizeFormula('=HYPERLINK("http://x")')).toBe('\'=HYPERLINK("http://x")');
    expect(neutralizeFormula('+1+1')).toBe("'+1+1");
    expect(neutralizeFormula('-2')).toBe("'-2");
    expect(neutralizeFormula('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(neutralizeFormula('\tabc')).toBe("'\tabc");
    expect(neutralizeFormula('\rxyz')).toBe("'\rxyz");
    expect(neutralizeFormula('正常标题')).toBe('正常标题');
  });

  it('导出 CSV 中危险标题被中和，正常标题保留', () => {
    const csv = radarItemsToCsv([
      item({ title: '=cmd|calc' }),
      item({ radar_item_id: 'r_cccccccc', title: '正常标题' }),
    ]);
    expect(csv).toContain('"\'=cmd|calc"');
    expect(csv).toContain('"正常标题"');
    expect(csv).not.toContain('"=cmd|calc"');
  });
});
