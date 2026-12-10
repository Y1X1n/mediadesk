import { lookup as dnsLookup } from 'node:dns/promises';
import { SsrfBlockedError } from './errors.js';

export interface LookupAddress {
  address: string;
  family: number;
}

export type LookupFn = (hostname: string) => Promise<LookupAddress[]>;

export interface SsrfOptions {
  lookup?: LookupFn;
  maxRedirects?: number;
  maxBytes?: number;
}

const BLOCKED_HOSTS = new Set(['localhost', 'localhost.localdomain', 'ip6-localhost']);
const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa'];

function ipv4ToOctets(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) {
    return null;
  }
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const value = Number(part);
    if (value < 0 || value > 255) {
      return null;
    }
    octets.push(value);
  }
  return octets;
}

function isPrivateIpv4(octets: number[]): boolean {
  const [a, b] = octets;
  if (a === undefined || b === undefined) {
    return true;
  }
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 192 && b === 0) return true; // 192.0.0.0/24 及 192.0.2.0/24
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51) return true; // 198.51.100.0/24
  if (a === 203 && b === 0) return true; // 203.0.113.0/24
  if (a >= 224) return true; // 组播与保留
  return false;
}

function hextetsToBytes(hextets: string[]): number[] {
  const bytes: number[] = [];
  for (const hextet of hextets) {
    const value = Number.parseInt(hextet, 16);
    bytes.push((value >> 8) & 0xff, value & 0xff);
  }
  return bytes;
}

function expandIpv6(input: string): number[] | null {
  let ip = input.toLowerCase();
  const zoneIndex = ip.indexOf('%');
  if (zoneIndex >= 0) {
    ip = ip.slice(0, zoneIndex);
  }
  const dottedTail = ip.match(/(\d{1,3}(?:\.\d{1,3}){3})$/);
  let tailBytes: number[] = [];
  if (dottedTail && dottedTail[1] !== undefined) {
    const octets = ipv4ToOctets(dottedTail[1]);
    if (!octets) {
      return null;
    }
    tailBytes = octets;
    ip = ip.slice(0, ip.length - dottedTail[1].length);
    if (ip.endsWith(':')) {
      ip = ip.slice(0, -1);
    }
  }
  const halves = ip.split('::');
  if (halves.length > 2) {
    return null;
  }
  const headPart = halves[0] ?? '';
  const tailPart = halves.length === 2 ? (halves[1] ?? '') : '';
  const head = headPart.length > 0 ? headPart.split(':') : [];
  const tail = tailPart.length > 0 ? tailPart.split(':') : [];
  const knownBytes = head.length * 2 + tail.length * 2 + tailBytes.length;
  if (knownBytes > 16) {
    return null;
  }
  const missingBytes = 16 - knownBytes;
  if (halves.length === 1 && missingBytes !== 0) {
    return null;
  }
  const headBytes = hextetsToBytes(head);
  const tailHextetsBytes = hextetsToBytes(tail);
  return [
    ...headBytes,
    ...new Array<number>(missingBytes).fill(0),
    ...tailHextetsBytes,
    ...tailBytes,
  ];
}

function isPrivateBytes(bytes: number[]): boolean {
  const first = bytes[0] ?? 0;
  if (
    bytes.length === 16 &&
    bytes.every((byte, index) => (index === 15 ? byte <= 1 : byte === 0))
  ) {
    return true; // :: 与 ::1
  }
  if ((first & 0xfe) === 0xfc) return true; // fc00::/7
  if (first === 0xfe && ((bytes[1] ?? 0) & 0xc0) === 0x80) return true; // fe80::/10
  if (first === 0xff) return true; // ff00::/8 组播
  // IPv4 映射 ::ffff:a.b.c.d / ::ffff:7f00:1
  const mappedPrefix =
    bytes.slice(0, 10).every((byte) => byte === 0) && bytes[10] === 0xff && bytes[11] === 0xff;
  if (mappedPrefix) {
    return isPrivateIpv4(bytes.slice(12, 16));
  }
  // IPv4 兼容 ::127.0.0.1 等
  const compatiblePrefix = bytes.slice(0, 12).every((byte) => byte === 0);
  if (compatiblePrefix) {
    return isPrivateIpv4(bytes.slice(12, 16));
  }
  return false;
}

export function isPrivateIp(ip: string): boolean {
  const trimmed = ip.trim().replace(/^\[/, '').replace(/\]$/, '');
  const v4 = ipv4ToOctets(trimmed);
  if (v4) {
    return isPrivateIpv4(v4);
  }
  const v6 = expandIpv6(trimmed);
  if (v6) {
    return isPrivateBytes(v6);
  }
  return false;
}

async function defaultLookup(hostname: string): Promise<LookupAddress[]> {
  const result = await dnsLookup(hostname, { all: true, verbatim: true });
  return result.map((entry) => ({ address: entry.address, family: entry.family }));
}

export async function assertSafeUrl(rawUrl: string, options: SsrfOptions = {}): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new SsrfBlockedError(`无法解析的 URL：${rawUrl}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SsrfBlockedError(`仅允许 http/https 协议：${url.protocol}`);
  }
  if (url.username.length > 0 || url.password.length > 0) {
    throw new SsrfBlockedError('URL 中不允许内嵌凭据。');
  }
  const rawHost = url.hostname.replace(/^\[/, '').replace(/\]$/, '').toLowerCase();
  if (rawHost.length === 0) {
    throw new SsrfBlockedError('URL 缺少主机名。');
  }
  if (
    BLOCKED_HOSTS.has(rawHost) ||
    BLOCKED_HOST_SUFFIXES.some((suffix) => rawHost.endsWith(suffix))
  ) {
    throw new SsrfBlockedError(`拒绝访问本地/内网主机：${rawHost}`);
  }
  const literalV4 = ipv4ToOctets(rawHost);
  if (literalV4) {
    if (isPrivateIpv4(literalV4)) {
      throw new SsrfBlockedError(`拒绝访问私网 IPv4：${rawHost}`);
    }
    return url;
  }
  if (rawHost.includes(':')) {
    const bytes = expandIpv6(rawHost);
    if (!bytes) {
      throw new SsrfBlockedError(`无法解析的 IPv6 地址：${rawHost}`);
    }
    if (isPrivateBytes(bytes)) {
      throw new SsrfBlockedError(`拒绝访问内网 IPv6：${rawHost}`);
    }
    return url;
  }
  const lookupFn = options.lookup ?? defaultLookup;
  let addresses: LookupAddress[];
  try {
    addresses = await lookupFn(rawHost);
  } catch (error) {
    throw new SsrfBlockedError(
      `域名解析失败：${rawHost}`,
      error instanceof Error ? error.message : undefined,
    );
  }
  if (addresses.length === 0) {
    throw new SsrfBlockedError(`域名未解析到任何地址：${rawHost}`);
  }
  for (const entry of addresses) {
    if (isPrivateIp(entry.address)) {
      throw new SsrfBlockedError(`域名解析到内网地址：${rawHost} → ${entry.address}`);
    }
  }
  return url;
}

const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

export async function safeFetch(
  rawUrl: string,
  init: RequestInit = {},
  options: SsrfOptions = {},
): Promise<Response> {
  const maxRedirects = options.maxRedirects ?? 5;
  let current = await assertSafeUrl(rawUrl, options);
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const response = await fetch(current, { ...init, redirect: 'manual' });
    if (!REDIRECT_STATUS.has(response.status)) {
      const maxBytes = options.maxBytes;
      if (maxBytes !== undefined) {
        const contentLength = response.headers.get('content-length');
        if (contentLength !== null && Number(contentLength) > maxBytes) {
          throw new SsrfBlockedError(`响应体超过大小限制（${contentLength} > ${maxBytes}）。`);
        }
      }
      return response;
    }
    const location = response.headers.get('location');
    if (location === null) {
      throw new SsrfBlockedError('重定向响应缺少 Location 头。');
    }
    const nextUrl = new URL(location, current);
    current = await assertSafeUrl(nextUrl.toString(), options);
  }
  throw new SsrfBlockedError(`重定向次数超过上限（${maxRedirects}）。`);
}

export async function safeFetchText(
  rawUrl: string,
  options: SsrfOptions = {},
): Promise<{ url: string; text: string; contentType: string }> {
  const response = await safeFetch(rawUrl, {}, options);
  if (!response.ok) {
    throw new SsrfBlockedError(`抓取失败：HTTP ${response.status}`, rawUrl);
  }
  const contentType = response.headers.get('content-type') ?? '';
  const text = await response.text();
  const maxBytes = options.maxBytes ?? 2_000_000;
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new SsrfBlockedError('响应正文超过大小限制。');
  }
  return { url: response.url || rawUrl, text, contentType };
}
