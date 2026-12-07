import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError, parseReferenceItem } from '@mediadesk/core';
import {
  REFERENCES_ROOT,
  importReferences,
  listReferences,
  parseReferenceCsv,
  readReference,
  saveReference,
} from '../src/index.js';

const NOW = () => new Date('2026-02-01T00:00:00.000Z');
const ACCOUNT = 'acc_ref';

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

function csv(...rows: string[]): string {
  return `${HEADER}\n${rows.join('\n')}\n`;
}

async function readItems(root: string): Promise<Array<Record<string, unknown>>> {
  const dir = join(root, 'public_pool', 'radar', 'references', 'items');
  const entries = await readdir(dir);
  return Promise.all(
    entries.map(
      async (entry) => JSON.parse(await readFile(join(dir, entry), 'utf8')) as Record<string, unknown>,
    ),
  );
}

async function catchMdesk(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError');
}

describe('参考入库（F01）', () => {
  it('首次导入 added=2；重复导入幂等（duplicate=2、作品数不变、文件内容不变）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-refs-'));
    try {
      const content = csv(
        row(),
        row({ source_item_id: 'v2', canonical_url: 'https://example.com/v2', title: '标题 B' }),
      );
      const first = await importReferences({ root, content, accountId: ACCOUNT, now: NOW });
      expect(first).toMatchObject({ added: 2, updated: 0, duplicate: 0, failed: [], total: 2 });
      const filesAfterFirst = (
        await readdir(join(root, 'public_pool', 'radar', 'references', 'items'))
      ).sort();
      const contentAfterFirst = await readItems(root);

      const second = await importReferences({ root, content, accountId: ACCOUNT, now: NOW });
      expect(second).toMatchObject({ added: 0, updated: 0, duplicate: 2, failed: [], total: 2 });
      expect(
        (await readdir(join(root, 'public_pool', 'radar', 'references', 'items'))).sort(),
      ).toEqual(filesAfterFirst);
      const contentAfterSecond = await readItems(root);
      expect(contentAfterSecond.map((item) => item['updated_at'])).toEqual(
        contentAfterFirst.map((item) => item['updated_at']),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('内容变化 → updated=1；同一批次内重复键只算一次', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-refs-'));
    try {
      await importReferences({ root, content: csv(row()), accountId: ACCOUNT, now: NOW });
      const updated = await importReferences({
        root,
        content: csv(row({ title: '标题 A（改）', likes: '200' })),
        accountId: ACCOUNT,
        now: NOW,
      });
      expect(updated).toMatchObject({ added: 0, updated: 1, duplicate: 0 });

      const sameBatch = await importReferences({
        root,
        content: csv(
          row({ source_item_id: 'v9', canonical_url: 'https://example.com/v9' }),
          row({ source_item_id: 'v9', canonical_url: 'https://example.com/v9', title: '重复键' }),
        ),
        accountId: ACCOUNT,
        now: NOW,
      });
      // 第一条新增；第二条同键 → 同批次重复计 duplicate。
      expect(sameBatch.added).toBe(1);
      expect(sameBatch.duplicate).toBe(1);
      expect(sameBatch.total).toBe(2);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('缺粉丝存 null（不填 0）；发布日期与观察日分开', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-refs-'));
    try {
      await importReferences({
        root,
        content: csv(
          row({
            followers: '',
            likes: '80',
            published_at: '2025-12-31T00:00:00.000Z',
            observed_at: '2026-01-06T00:00:00.000Z',
          }),
        ),
        accountId: ACCOUNT,
        now: NOW,
      });
      const items = await readItems(root);
      const item = parseReferenceItem(items[0]);
      expect(item.metrics.followers).toBeNull();
      expect(item.metrics.followers).not.toBe(0);
      expect(item.metrics.likes).toBe(80);
      expect(item.published_at).toBe('2025-12-31T00:00:00.000Z');
      expect(item.observed_at).toBe('2026-01-06T00:00:00.000Z');
      expect(item.import_batch_id).toMatch(/^imp_[a-f0-9]{8}$/);
      expect(item.account_id).toBe(ACCOUNT);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('行级失败带行号与原因；合法行仍入库', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-refs-'));
    try {
      const content = csv(
        row(),
        row({ source_item_id: '', canonical_url: '', title: '缺键' }),
        row({ source_item_id: 'v3', canonical_url: 'ftp://bad', title: '非法URL' }),
        row({ source_item_id: 'v4', canonical_url: 'https://example.com/v4', followers: '-5', title: '负粉丝' }),
        row({ source_item_id: 'v5', canonical_url: 'https://example.com/v5', title: '' }),
      );
      const result = await importReferences({ root, content, accountId: ACCOUNT, now: NOW });
      expect(result.added).toBe(1);
      expect(result.failed).toHaveLength(4);
      expect(result.failed.map((entry) => entry.line)).toEqual([3, 4, 5, 6]);
      expect(result.failed[0]?.reason).toContain('至少提供一个');
      expect(result.failed[1]?.reason).toContain('http(s)');
      expect(result.failed[2]?.reason).toContain('非负整数');
      expect(result.failed[3]?.reason).toContain('title');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('JSON 输入与 CSV 等价；非法 JSON 稳定错误码', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-refs-'));
    try {
      const json = JSON.stringify({
        items: [
          {
            source: 'user_import',
            source_item_id: 'j1',
            canonical_url: 'https://example.com/j1',
            author: '作者',
            title: 'JSON 条目',
            observed_at: '2026-01-07T00:00:00.000Z',
            followers: null,
            likes: 10,
            license: 'user_authorized',
            usage_scope: 'analysis_only',
          },
        ],
      });
      const result = await importReferences({ root, content: json, accountId: ACCOUNT, now: NOW });
      expect(result.added).toBe(1);
      const item = parseReferenceItem((await readItems(root))[0]);
      expect(item.metrics.followers).toBeNull();
      expect(item.canonical_url).toBe('https://example.com/j1');

      const broken = await catchMdesk(
        importReferences({ root, content: '{bad', accountId: ACCOUNT, now: NOW }),
      );
      expect(broken.code).toBe('MD_RADAR_STORE_INVALID');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('跨账号隔离：同一文件不同账号分别入库，account_id 不同', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-refs-'));
    try {
      const content = csv(row());
      await importReferences({ root, content, accountId: 'acc_alpha', now: NOW });
      const beta = await importReferences({ root, content, accountId: 'acc_beta', now: NOW });
      expect(beta.added).toBe(1);
      const items = await readItems(root);
      expect(items.map((item) => item['account_id']).sort()).toEqual(['acc_alpha', 'acc_beta']);
      const alphaItems = items.filter((item) => item['account_id'] === 'acc_alpha');
      expect(alphaItems).toHaveLength(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('粉丝未知（null）不进入低粉筛选，且结果标记 fansUnknown', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-refs-'));
    try {
      await importReferences({
        root,
        content: csv(
          row({ source_item_id: 'known', canonical_url: 'https://example.com/known', followers: '800', likes: '80' }),
          row({ source_item_id: 'unknown', canonical_url: 'https://example.com/unknown', followers: '', likes: '50' }),
          row({ source_item_id: 'big', canonical_url: 'https://example.com/big', followers: '50000', likes: '500' }),
        ),
        accountId: ACCOUNT,
        now: NOW,
      });
      const all = await listReferences({ root, accountId: ACCOUNT });
      expect(all).toHaveLength(3);
      const unknown = all.find((entry) => entry.item.source_item_id === 'unknown');
      expect(unknown?.fansUnknown).toBe(true);
      expect(unknown?.item.metrics.followers).toBeNull();
      expect(unknown?.likeFanRatio).toBeNull();

      const low = await listReferences({ root, accountId: ACCOUNT, lowFanOnly: true, lowFanThreshold: 1_000 });
      expect(low.map((entry) => entry.item.source_item_id)).toEqual(['known']);
      expect(low.every((entry) => entry.fansUnknown === false)).toBe(true);

      // known: 80/800 = 0.1；big: 500/50000 = 0.01；unknown 无法计算。
      const ratio = await listReferences({ root, accountId: ACCOUNT, likeFanRatioMin: 0.05 });
      expect(ratio.map((entry) => entry.item.source_item_id)).toEqual(['known']);

      // 跨账号：其他账号看不到该账号条目。
      expect(await listReferences({ root, accountId: 'acc_other' })).toHaveLength(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('parseReferenceCsv 支持引号内逗号与转义引号；根目录在雷达守卫内', () => {
    const quoted = String.fromCharCode(34);
    const content =
      `source,title\n` +
      `user_import,${quoted}含,逗号${quoted}\n` +
      `user_import,${quoted}他说${quoted}${quoted}你好${quoted}${quoted}${quoted}\n`;
    const parsed = parseReferenceCsv(content);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.value['title']).toBe('含,逗号');
    expect(parsed[1]?.value['title']).toBe(`他说${quoted}你好${quoted}`);
    expect(parsed[0]?.line).toBe(2);
    expect(REFERENCES_ROOT).toBe('public_pool/radar/references/');
  });

  it('留作参考（saveReference）幂等；readReference 按账号隔离', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-refs-'));
    try {
      const saved = await saveReference({
        root,
        accountId: ACCOUNT,
        source: 'user_import',
        canonicalUrl: 'https://example.com/keep',
        author: '小王',
        title: '留作参考的条目',
        metrics: { followers: 1200, likes: 90 },
        license: 'user_authorized',
        usageScope: 'internal_reference',
        now: NOW,
      });
      expect(saved.title).toBe('留作参考的条目');
      expect(saved.metrics.followers).toBe(1200);
      const again = await saveReference({
        root,
        accountId: ACCOUNT,
        source: 'user_import',
        canonicalUrl: 'https://example.com/keep',
        author: '小王',
        title: '留作参考的条目',
        metrics: { followers: 1200, likes: 90 },
        license: 'user_authorized',
        usageScope: 'internal_reference',
        now: NOW,
      });
      expect(again.reference_id).toBe(saved.reference_id);
      expect(await readReference(root, ACCOUNT, saved.reference_id)).toMatchObject({
        reference_id: saved.reference_id,
      });
      expect(await readReference(root, 'acc_other', saved.reference_id)).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('参考入库：未登记源拒绝（F01 验收）', () => {
  it('allowedSources 提供时，未登记源整行失败且不入库；已登记源正常', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-refs-'));
    try {
      const content = csv(
        row({ source: 'user_import', source_item_id: 'ok1', canonical_url: 'https://example.com/ok1' }),
        row({ source: 'rogue_source', source_item_id: 'bad1', canonical_url: 'https://example.com/bad1' }),
      );
      const result = await importReferences({
        root,
        content,
        accountId: ACCOUNT,
        now: NOW,
        allowedSources: ['user_import'],
      });
      expect(result.added).toBe(1);
      expect(result.failed).toHaveLength(1);
      expect(result.failed[0]?.line).toBe(3);
      expect(result.failed[0]?.reason).toContain('未登记源');
      const items = await readItems(root);
      expect(items).toHaveLength(1);
      expect(items[0]?.['source']).toBe('user_import');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('SUPPORTED_REFERENCE_SOURCES（F01/#81 白名单）', () => {
  it('包含 user_import 与已实现适配器源；未登记源整行失败且不入库', async () => {
    const { SUPPORTED_REFERENCE_SOURCES } = await import('../src/index.js');
    expect(SUPPORTED_REFERENCE_SOURCES).toContain('user_import');
    const root = await mkdtemp(join(tmpdir(), 'mdesk-radar-wl-'));
    try {
      const content = [
        'source,source_item_id,canonical_url,author,title,published_at,observed_at,followers,likes,saves,plays,license,usage_scope',
        'user_import,ok-1,,作者甲,合法标题,,2026-03-01T00:00:00.000Z,1000,10,,,user_authorized,internal_reference',
        'unregistered_src,bad-1,,作者乙,非法标题,,2026-03-01T00:00:00.000Z,1000,10,,,user_authorized,internal_reference',
      ].join('\n');
      const result = await importReferences({
        root,
        content,
        accountId: 'acc_wl',
        allowedSources: SUPPORTED_REFERENCE_SOURCES,
      });
      expect(result.added).toBe(1);
      expect(result.failed).toHaveLength(1);
      expect(result.failed[0]).toMatchObject({ line: 3 });
      expect(result.failed[0]?.reason).toContain('未登记源');
      // 只有合法行入库。
      const files = await readdir(join(root, 'public_pool', 'radar', 'references', 'items'));
      expect(files).toHaveLength(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);
});
