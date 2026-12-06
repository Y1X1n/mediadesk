import { lookup } from 'node:dns/promises';
import type { DeepseekToolsClient } from './client.js';
import {
  commitToolBudget,
  reserveToolBudget,
  rollbackToolBudget,
  type ToolBudgetOptions,
  type ToolBudgetReservation,
} from './budget.js';
import { DS_TOOLS_FAILED, dsToolsError } from './errors.js';

/**
 * DeepSeek Fetch（Issue #76）。
 *
 * 官方字段（api-docs.deepseek.com/api/fetch/ 与 /guides/search/，核验于 2026-12-07）：
 * - `POST /v1/tools/fetch`（JSON，Bearer）：`url`（1–8192 字符，HTTP/HTTPS 带 host，**不得含用户名/密码**）。
 * - 响应：`{title, content}`（Markdown 正文；title 不可用时为空）。
 * - 错误：400/401/402/403（安全策略拒绝）/404（不可用/不可提取）/408/413/429/500/504。
 * - 计费：每 1,000 次成功请求 $0.75；失败/无内容不计费。
 * - QPS：账号级 25，另有按域 QPS。
 *
 * MediaDesk 侧合规约束（ADR-0012/DEV_SPEC §5）：仅 https；拒绝内网/回环/保留地址
 * （SSRF 防护，含 DNS 解析后的 IP 检查）；不携带 Cookie；只取公开内容；不存正文全文。
 */

export const DEEPSEEK_FETCH_ENDPOINT = '/v1/tools/fetch';
export const DS_FETCH_MAX_URL_CHARS = 8192;
/** 默认单次返回正文上限（字符）；超出截断并标记，不静默丢弃。 */
export const DS_FETCH_MAX_CONTENT_CHARS = 50_000;

export interface DsFetchOptions {
  client: Pick<DeepseekToolsClient, 'request'>;
  url: string;
  /** 正文上限（字符）；默认 50000。 */
  maxContentChars?: number;
  /** 拒绝内网/私有地址（默认 true；测试可注入自定义 resolver）。 */
  denyPrivateHosts?: boolean;
  /** 注入 DNS 解析（测试用）；默认 node:dns lookup all。 */
  resolveHost?: (host: string) => Promise<string[]>;
  budget?: ToolBudgetOptions;
  signal?: AbortSignal;
  logger?: { debug(event: string, fields?: Record<string, unknown>): void };
}

export interface DsFetchResult {
  url: string;
  title: string;
  content: string;
  /** 正文是否被截断。 */
  truncated: boolean;
  chars: number;
  billed: boolean;
}

/** IPv4 私有/回环/链路本地/保留段。 */
function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true; // 非法 IP 视为不安全
  }
  const [a, b] = parts as [number, number, number, number];
  return (
    a === 0 || // 0.0.0.0/8
    a === 10 || // 10.0.0.0/8
    a === 127 || // loopback
    (a === 169 && b === 254) || // link-local
    (a === 172 && b >= 16 && b <= 31) || // 172.16/12
    (a === 192 && b === 168) || // 192.168/16
    (a === 100 && b >= 64 && b <= 127) || // CGNAT 100.64/10
    a >= 224 // 组播/保留
  );
}

/** IPv6 回环/链路本地/ULA/映射私有地址。 */
function isPrivateIPv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::') {
    return true;
  }
  if (lower.startsWith('fe80') || lower.startsWith('fc') || lower.startsWith('fd')) {
    return true;
  }
  // IPv4 映射：::ffff:a.b.c.d
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (mapped !== null) {
    return isPrivateIPv4(mapped[1] as string);
  }
  return false;
}

export function isPrivateAddress(ip: string): boolean {
  return ip.includes(':') ? isPrivateIPv6(ip) : isPrivateIPv4(ip);
}

const BLOCKED_HOSTNAMES = new Set(['localhost', 'localhost.localdomain', 'metadata.google.internal']);

async function defaultResolveHost(host: string): Promise<string[]> {
  const records = await lookup(host, { all: true, verbatim: true });
  return records.map((record) => record.address);
}

/**
 * 校验 URL：仅 https、无用户名/密码、长度 ≤8192、host 不是内网/回环/保留地址
 * （含 DNS 解析后的所有 IP）。返回解析后的 URL 对象。失败抛稳定错误码。
 */
export async function assertPublicHttpsUrl(
  url: string,
  options: { resolveHost?: (host: string) => Promise<string[]>; denyPrivateHosts?: boolean } = {},
): Promise<URL> {
  if (url.length === 0 || url.length > DS_FETCH_MAX_URL_CHARS) {
    throw dsToolsError(DS_TOOLS_FAILED, 'Fetch URL 长度非法', {
      remediation: '提供 1–8192 字符的 https URL',
      details: { field: 'url' },
    });
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw dsToolsError(DS_TOOLS_FAILED, 'Fetch URL 非法', { details: { field: 'url' } });
  }
  if (parsed.protocol !== 'https:') {
    throw dsToolsError(DS_TOOLS_FAILED, 'Fetch 仅允许 https URL', {
      remediation: '改用 https:// 链接',
      details: { field: 'url', protocol: parsed.protocol },
    });
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw dsToolsError(DS_TOOLS_FAILED, 'Fetch URL 不得包含用户名或密码', {
      details: { field: 'url' },
    });
  }
  if (parsed.hostname === '') {
    throw dsToolsError(DS_TOOLS_FAILED, 'Fetch URL 缺少 host', { details: { field: 'url' } });
  }
  const denyPrivate = options.denyPrivateHosts !== false;
  if (denyPrivate) {
    const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
      throw dsToolsError(DS_TOOLS_FAILED, 'Fetch 拒绝内网/保留主机名', {
        remediation: '仅抓取公开可访问的 https 页面',
        details: { field: 'url', host: hostname, reason: 'blocked_hostname' },
      });
    }
    const literalIp = /^(\d+\.\d+\.\d+\.\d+|\[?[0-9a-f:]+\]?)$/i.test(hostname);
    const addresses = literalIp ? [hostname] : await (options.resolveHost ?? defaultResolveHost)(hostname);
    if (addresses.length === 0) {
      throw dsToolsError(DS_TOOLS_FAILED, 'Fetch 无法解析主机地址', {
        details: { field: 'url', host: hostname },
      });
    }
    for (const address of addresses) {
      if (isPrivateAddress(address)) {
        throw dsToolsError(DS_TOOLS_FAILED, 'Fetch 拒绝内网/回环/保留地址（SSRF 防护）', {
          remediation: '仅抓取公开可访问的 https 页面',
          details: { field: 'url', host: hostname, address, reason: 'private_address' },
        });
      }
    }
  }
  return parsed;
}

/** Fetch 单页 → 标题 + Markdown 正文（不落盘、不存正文全文；超长截断）。 */
export async function fetchPage(options: DsFetchOptions): Promise<DsFetchResult> {
  const parsed = await assertPublicHttpsUrl(options.url, {
    ...(options.resolveHost === undefined ? {} : { resolveHost: options.resolveHost }),
    ...(options.denyPrivateHosts === undefined ? {} : { denyPrivateHosts: options.denyPrivateHosts }),
  });
  const maxChars = options.maxContentChars ?? DS_FETCH_MAX_CONTENT_CHARS;

  let reservation: ToolBudgetReservation | undefined;
  let committed = false;
  try {
    if (options.budget !== undefined) {
      reservation = await reserveToolBudget(options.budget, 'fetch_calls', 1, 'deepseek-fetch');
    }
    const response = await options.client.request<{ title?: unknown; content?: unknown }>({
      path: DEEPSEEK_FETCH_ENDPOINT,
      body: JSON.stringify({ url: parsed.toString() }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    const title = typeof response.data?.title === 'string' ? response.data.title : '';
    const fullContent = typeof response.data?.content === 'string' ? response.data.content : '';
    const billed = fullContent.length > 0;
    if (options.budget !== undefined && reservation !== undefined) {
      if (billed) {
        await commitToolBudget(options.budget, reservation, { amount: 1 });
      } else {
        await rollbackToolBudget(options.budget, reservation);
      }
      committed = true;
    }
    const truncated = fullContent.length > maxChars;
    const content = truncated ? fullContent.slice(0, maxChars) : fullContent;
    options.logger?.debug('deepseek.fetch', {
      host: parsed.hostname,
      chars: fullContent.length,
      truncated,
      billed,
    });
    return {
      url: parsed.toString(),
      title,
      content,
      truncated,
      chars: fullContent.length,
      billed,
    };
  } finally {
    if (!committed && options.budget !== undefined && reservation !== undefined) {
      await rollbackToolBudget(options.budget, reservation).catch(() => undefined);
    }
  }
}
