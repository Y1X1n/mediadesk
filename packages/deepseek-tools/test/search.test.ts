import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import {
  DS_SEARCH_MAX_COUNT,
  DS_SEARCH_MAX_QUERY_CHARS,
  FETCH_CNY_PER_1000_CALLS,
  SEARCH_CNY_PER_1000_CALLS,
  TOOL_UNIT_PRICE,
  searchWeb,
  type DsSearchResultItem,
} from '../src/index.js';

const NOW = () => new Date('2026-12-07T00:00:00.000Z');

function item(overrides: Partial<DsSearchResultItem> = {}): DsSearchResultItem {
  return {
    rerank_score: 2.4,
    title: '标题',
    url: 'https://example.com/a',
    snippet: '摘要',
    summary: '长摘要',
    content: '',
    site_name: 'Example',
    site_icon: null,
    date: '2026-06-01T00:00:00+00:00',
    authority: 3,
    ...overrides,
  };
}

function clientStub(handler: (body: Record<string, unknown>) => Promise<{ status: number; data: unknown }>) {
  const bodies: Array<Record<string, unknown>> = [];
  return {
    bodies,
    async request(request: { body?: string | Uint8Array }) {
      const body = JSON.parse(String(request.body)) as Record<string, unknown>;
      bodies.push(body);
      const result = await handler(body);
      return { status: result.status, data: result.data };
    },
  };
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

function budget(appDir: string, searchCalls = 5) {
  return {
    appDir,
    now: NOW,
    limits: { asr_minutes: 120, tts_chars: 20000, ocr_pages: 200, search_calls: searchCalls, fetch_calls: 5 },
  };
}

describe('Search 参数校验', () => {
  it('query 非空且 ≤128；count 1–50；ori_question ≤128', async () => {
    const client = clientStub(async () => ({ status: 200, data: { results: [item()] } }));
    expect((await catchMdesk(searchWeb({ client, query: '   ' }))).message).toContain('不能为空');
    expect(
      (await catchMdesk(searchWeb({ client, query: 'a'.repeat(DS_SEARCH_MAX_QUERY_CHARS + 1) }))).message,
    ).toContain('128');
    expect((await catchMdesk(searchWeb({ client, query: 'ok', count: 0 }))).message).toContain('count');
    expect((await catchMdesk(searchWeb({ client, query: 'ok', count: DS_SEARCH_MAX_COUNT + 1 }))).message).toContain(
      'count',
    );
    expect(
      (await catchMdesk(searchWeb({ client, query: 'ok', oriQuestion: 'q'.repeat(129) }))).message,
    ).toContain('ori_question');
    expect(SEARCH_CNY_PER_1000_CALLS).toBe(5);
    expect(FETCH_CNY_PER_1000_CALLS).toBe(5);
    expect(TOOL_UNIT_PRICE.search_cny_per_call).toBeCloseTo(5 / 1_000, 10);
    expect(TOOL_UNIT_PRICE.fetch_cny_per_call).toBeCloseTo(5 / 1_000, 10);
  });
});

describe('Search 结果与计费', () => {
  it('成功返回结果并计费；need_content 透传；空结果不计费（退回）', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-search-'));
    try {
      const okClient = clientStub(async () => ({ status: 200, data: { results: [item(), item({ url: 'https://e.com/b' })] } }));
      const result = await searchWeb({ client: okClient, query: '修灯', count: 5, budget: budget(appDir) });
      expect(result.results).toHaveLength(2);
      expect(result.billed).toBe(true);
      expect(okClient.bodies[0]).toMatchObject({ query: '修灯', count: 5, need_content: false });

      const ledger = JSON.parse(
        await import('node:fs/promises').then((fs) => fs.readFile(join(appDir, 'budget', 'tools-2026-12-07.json'), 'utf8')),
      ) as { used: { search_calls: number } };
      expect(ledger.used.search_calls).toBe(1);

      // 空结果 → 不计费（退回预留）。
      const emptyClient = clientStub(async () => ({ status: 200, data: { results: [] } }));
      const empty = await searchWeb({ client: emptyClient, query: '无结果', budget: budget(appDir) });
      expect(empty.results).toEqual([]);
      expect(empty.billed).toBe(false);
      const ledger2 = JSON.parse(
        await import('node:fs/promises').then((fs) => fs.readFile(join(appDir, 'budget', 'tools-2026-12-07.json'), 'utf8')),
      ) as { used: { search_calls: number }; reservations: unknown[] };
      expect(ledger2.used.search_calls).toBe(1);
      expect(ledger2.reservations).toEqual([]);

      // need_content / localization / ori_question 透传；正文按上限截断。
      const contentClient = clientStub(async () => ({
        status: 200,
        data: { results: [item({ content: 'x'.repeat(100) })] },
      }));
      const limited = await searchWeb({
        client: contentClient,
        query: 'x',
        needContent: true,
        localization: '203.0.113.9',
        oriQuestion: '原始问题',
        maxContentChars: 10,
      });
      expect(contentClient.bodies[0]).toMatchObject({
        need_content: true,
        localization: '203.0.113.9',
        ori_question: '原始问题',
      });
      expect(limited.results[0]?.content).toHaveLength(10);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('预算超限拒绝；请求失败退回不产生用量', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-search-'));
    try {
      const okClient = clientStub(async () => ({ status: 200, data: { results: [item()] } }));
      await searchWeb({ client: okClient, query: 'a', budget: budget(appDir, 1) });
      const over = await catchMdesk(searchWeb({ client: okClient, query: 'b', budget: budget(appDir, 1) }));
      expect(over.code).toBe('MD_DS_TOOLS_BUDGET');

      // 失败（客户端抛错）→ 退回。
      const failClient = clientStub(async () => {
        throw new MdeskError('MD_DS_TOOLS_FAILED', 'boom');
      });
      const fresh = await mkdtemp(join(tmpdir(), 'mdesk-search-'));
      try {
        const failed = await catchMdesk(searchWeb({ client: failClient, query: 'c', budget: budget(fresh) }));
        expect(failed.code).toBe('MD_DS_TOOLS_FAILED');
        const ledger = JSON.parse(
          await import('node:fs/promises').then((fs) => fs.readFile(join(fresh, 'budget', 'tools-2026-12-07.json'), 'utf8')),
        ) as { used: { search_calls: number }; reservations: unknown[] };
        expect(ledger.used.search_calls).toBe(0);
        expect(ledger.reservations).toEqual([]);
      } finally {
        await rm(fresh, { recursive: true, force: true });
      }
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});
