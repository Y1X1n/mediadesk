import { describe, expect, test } from 'vitest';
import { assertSafeUrl, isPrivateIp, type LookupFn } from '../src/infra/ssrf.js';

const publicLookup: LookupFn = async () => [{ address: '93.184.216.34', family: 4 }];
const privateLookup: LookupFn = async () => [{ address: '10.0.0.5', family: 4 }];

describe('SSRF 防护', () => {
  test('拦截本地与私网 IPv4', async () => {
    for (const url of [
      'http://127.0.0.1/',
      'http://127.1.2.3/',
      'http://10.0.0.1/',
      'http://172.16.5.1/',
      'http://192.168.1.1/',
      'http://169.254.169.254/latest/meta-data',
      'http://0.0.0.0/',
    ]) {
      await expect(assertSafeUrl(url)).rejects.toThrow();
    }
  });

  test('拦截 IPv6 回环、ULA 与 IPv4-mapped 绕过', async () => {
    for (const url of [
      'http://[::1]/',
      'http://[::]/',
      'http://[fc00::1]/',
      'http://[fe80::1]/',
      'http://[::ffff:7f00:1]/',
      'http://[::ffff:127.0.0.1]/',
      'http://[::ffff:10.0.0.1]/',
    ]) {
      await expect(assertSafeUrl(url)).rejects.toThrow();
    }
  });

  test('拦截 localhost 与内网 DNS 解析结果', async () => {
    await expect(assertSafeUrl('http://localhost:3000/')).rejects.toThrow();
    await expect(assertSafeUrl('http://foo.local/')).rejects.toThrow();
    await expect(
      assertSafeUrl('http://internal.example.com/', { lookup: privateLookup }),
    ).rejects.toThrow();
  });

  test('允许公网 http/https 且拒绝非 HTTP 协议与内嵌凭据', async () => {
    await expect(
      assertSafeUrl('https://example.com/article?id=1', { lookup: publicLookup }),
    ).resolves.toBeInstanceOf(URL);
    await expect(assertSafeUrl('file:///etc/passwd')).rejects.toThrow();
    await expect(assertSafeUrl('ftp://example.com/file')).rejects.toThrow();
    await expect(assertSafeUrl('https://user:pass@example.com/')).rejects.toThrow();
  });

  test('IPv4 判定函数覆盖保留段', () => {
    expect(isPrivateIp('127.0.0.1')).toBe(true);
    expect(isPrivateIp('169.254.1.1')).toBe(true);
    expect(isPrivateIp('100.64.0.1')).toBe(true);
    expect(isPrivateIp('::1')).toBe(true);
    expect(isPrivateIp('::ffff:7f00:1')).toBe(true);
    expect(isPrivateIp('8.8.8.8')).toBe(false);
    expect(isPrivateIp('2606:4700:4700::1111')).toBe(false);
  });
});
