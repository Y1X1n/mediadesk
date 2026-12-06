import { describe, expect, it } from 'vitest';
import { MdeskError } from '@mediadesk/core';
import { createDeepseekSearchAdapter } from '../src/index.js';

const ctx = {
  actor: 'tester',
  purpose: 'radar',
  now: new Date('2026-12-07T00:00:00.000Z'),
  env: {} as NodeJS.ProcessEnv,
  metadataOnly: true as const,
};

async function catchError(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError');
}

describe('DeepSeek Search 雷达适配器（可选源，默认禁用）', () => {
  it('默认禁用/未注入 search → 不发请求，抛 RADAR_FETCH_FAILED(disabled)', async () => {
    const adapter = createDeepseekSearchAdapter();
    expect(adapter.sourceKind).toBe('commercial_api');
    expect(adapter.requiresUserKey).toBe(true);
    const error = await catchError(adapter.fetch({ keyword: '修灯', limit: 5 }, ctx));
    expect(error.code).toBe('MD_RADAR_FETCH_FAILED');
    expect((error.details as { reason?: string }).reason).toBe('disabled');
  });

  it('启用：只保留元数据+链接；过滤非法 URL/空标题；limit 截断', async () => {
    const adapter = createDeepseekSearchAdapter({
      enabled: true,
      search: async ({ query, count }) => {
        expect(query).toBe('修灯');
        expect(count).toBe(3);
        return [
          { title: '标题 A', url: 'https://example.com/a', snippet: '摘要 A', date: '2026-06-01T00:00:00+00:00', site_name: '站点A' },
          { title: '标题 B', url: 'https://example.com/b', snippet: '摘要 B' },
          { title: '', url: 'https://example.com/c', snippet: '空标题' },
          { title: '非法', url: 'ftp://example.com/d', snippet: '非法协议' },
          { title: '标题 E', url: 'https://example.com/e', snippet: '摘要 E' },
        ];
      },
    });
    const items = await adapter.fetch({ keyword: '修灯', limit: 3 }, ctx);
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({ title: '标题 A', url: 'https://example.com/a', excerpt: '摘要 A', author: '站点A', form: 'article' });
    expect(items[0]?.publishedAt).toBe('2026-06-01T00:00:00+00:00');
    // 正文绝不入库（适配器只产生元数据字段）。
    expect(items.every((item) => !('content' in item))).toBe(true);
  });

  it('无 key（MD_DS_TOOLS_DISABLED）→ 归一 unavailable(no_key)，提示降级用户导入', async () => {
    const adapter = createDeepseekSearchAdapter({
      enabled: true,
      search: async () => {
        throw new MdeskError('MD_DS_TOOLS_DISABLED', 'missing key');
      },
    });
    const error = await catchError(adapter.fetch({ keyword: 'x', limit: 5 }, ctx));
    expect(error.code).toBe('MD_RADAR_FETCH_FAILED');
    expect((error.details as { reason?: string }).reason).toBe('no_key');
  });

  it('空关键词 → 空结果（不发请求）', async () => {
    let called = false;
    const adapter = createDeepseekSearchAdapter({
      enabled: true,
      search: async () => {
        called = true;
        return [];
      },
    });
    expect(await adapter.fetch({ keyword: '   ', limit: 5 }, ctx)).toEqual([]);
    expect(called).toBe(false);
  });
});
