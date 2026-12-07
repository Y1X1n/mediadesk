import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import {
  DS_FETCH_MAX_URL_CHARS,
  assertPublicHttpsUrl,
  fetchPage,
  isPrivateAddress,
} from '../src/index.js';

const NOW = () => new Date('2026-12-07T00:00:00.000Z');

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

function budget(appDir: string, fetchCalls = 5) {
  return {
    appDir,
    now: NOW,
    limits: { asr_minutes: 120, tts_chars: 20000, ocr_pages: 200, search_calls: 5, fetch_calls: fetchCalls },
  };
}

/** 注入公开 IP 解析，避免真实 DNS。 */
const publicResolver = async (): Promise<string[]> => ['93.184.216.34'];
const privateResolver = async (): Promise<string[]> => ['10.0.0.5'];

describe('Fetch SSRF 防护', () => {
  it('isPrivateAddress 覆盖回环/私有/链路本地/CGNAT/组播/IPv6', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1']) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    expect(isPrivateAddress('::1')).toBe(true);
    expect(isPrivateAddress('fe80::1')).toBe(true);
    expect(isPrivateAddress('fc00::1')).toBe(true);
    expect(isPrivateAddress('::ffff:10.0.0.1')).toBe(true);
    expect(isPrivateAddress('93.184.216.34')).toBe(false);
    expect(isPrivateAddress('2606:2800:220:1::1')).toBe(false);
    expect(isPrivateAddress('not-an-ip')).toBe(true);
  });

  it('仅 https；拒绝 localhost/127/10.x/169.254 与解析到内网的域名；拒绝用户名/密码', async () => {
    expect((await catchMdesk(assertPublicHttpsUrl('http://example.com', { resolveHost: publicResolver }))).message).toContain(
      'https',
    );
    for (const url of [
      'https://localhost/a',
      'https://127.0.0.1/a',
      'https://10.0.0.1/a',
      'https://169.254.169.254/latest/meta-data',
      'https://[::1]/a',
    ]) {
      expect((await catchMdesk(assertPublicHttpsUrl(url, { resolveHost: publicResolver }))).message).toContain('拒绝');
    }
    // 域名解析到内网 IP → 拒绝。
    expect(
      (await catchMdesk(assertPublicHttpsUrl('https://evil.example/a', { resolveHost: privateResolver }))).message,
    ).toContain('SSRF');
    // 用户名/密码。
    expect(
      (await catchMdesk(assertPublicHttpsUrl('https://user:pass@example.com/a', { resolveHost: publicResolver }))).message,
    ).toContain('用户名');
    // 长度。
    expect(
      (await catchMdesk(
        assertPublicHttpsUrl(`https://example.com/${'a'.repeat(DS_FETCH_MAX_URL_CHARS)}`, { resolveHost: publicResolver }),
      )).message,
    ).toContain('长度');

    // 合法 https 通过。
    const parsed = await assertPublicHttpsUrl('https://example.com/a', { resolveHost: publicResolver });
    expect(parsed.hostname).toBe('example.com');
  });

  it('denyPrivateHosts=false 时放行内网（仅显式关闭）', async () => {
    const parsed = await assertPublicHttpsUrl('https://127.0.0.1/a', { denyPrivateHosts: false });
    expect(parsed.hostname).toBe('127.0.0.1');
  });
});

describe('Fetch 抓取与计费', () => {
  it('成功返回 title/content 并计费；超长截断；空正文不计费', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-fetch-'));
    try {
      const okClient = clientStub(async () => ({
        status: 200,
        data: { title: '标题', content: '# 正文\n\n内容' },
      }));
      const result = await fetchPage({
        client: okClient,
        url: 'https://example.com/a',
        resolveHost: publicResolver,
        budget: budget(appDir),
      });
      expect(result.title).toBe('标题');
      expect(result.content).toContain('正文');
      expect(result.billed).toBe(true);
      expect(okClient.bodies[0]).toEqual({ url: 'https://example.com/a' });

      const ledger = JSON.parse(
        await import('node:fs/promises').then((fs) => fs.readFile(join(appDir, 'budget', 'tools-2026-12-07.json'), 'utf8')),
      ) as { used: { fetch_calls: number } };
      expect(ledger.used.fetch_calls).toBe(1);

      // 超长截断。
      const longClient = clientStub(async () => ({ status: 200, data: { title: 't', content: 'a'.repeat(100) } }));
      const long = await fetchPage({
        client: longClient,
        url: 'https://example.com/b',
        resolveHost: publicResolver,
        maxContentChars: 10,
      });
      expect(long.truncated).toBe(true);
      expect(long.content).toHaveLength(10);
      expect(long.chars).toBe(100);

      // 空正文 → 不计费。
      const emptyClient = clientStub(async () => ({ status: 200, data: { title: '', content: '' } }));
      const empty = await fetchPage({
        client: emptyClient,
        url: 'https://example.com/c',
        resolveHost: publicResolver,
        budget: budget(appDir),
      });
      expect(empty.billed).toBe(false);
      const ledger2 = JSON.parse(
        await import('node:fs/promises').then((fs) => fs.readFile(join(appDir, 'budget', 'tools-2026-12-07.json'), 'utf8')),
      ) as { used: { fetch_calls: number } };
      expect(ledger2.used.fetch_calls).toBe(1);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('预算超限拒绝；内网 URL 在发请求前拒绝（不触达客户端）', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-fetch-'));
    try {
      const okClient = clientStub(async () => ({ status: 200, data: { title: 't', content: 'c' } }));
      await fetchPage({ client: okClient, url: 'https://example.com/a', resolveHost: publicResolver, budget: budget(appDir, 1) });
      const over = await catchMdesk(
        fetchPage({ client: okClient, url: 'https://example.com/b', resolveHost: publicResolver, budget: budget(appDir, 1) }),
      );
      expect(over.code).toBe('MD_DS_TOOLS_BUDGET');

      const before = okClient.bodies.length;
      const ssrf = await catchMdesk(
        fetchPage({ client: okClient, url: 'https://169.254.169.254/latest', resolveHost: publicResolver }),
      );
      expect(ssrf.message).toContain('拒绝');
      // SSRF 拒绝发生在客户端调用前：无新请求。
      expect(okClient.bodies.length).toBe(before);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});
