import { assertSafeUrl, type LookupFn } from '../infra/ssrf.js';
import { MediaDeskError } from '../infra/errors.js';

const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

export interface FollowRedirectOptions {
  fetchImpl?: typeof fetch;
  lookup?: LookupFn;
  maxHops?: number;
  signal?: AbortSignal;
}

export interface FollowRedirectResult {
  finalUrl: string;
  hops: string[];
}

/** 分享短链逐跳还原：每一跳请求前都必须通过 assertSafeUrl（含 IPv4-mapped IPv6）。 */
export async function followRedirects(
  startUrl: string,
  options: FollowRedirectOptions = {},
): Promise<FollowRedirectResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const maxHops = options.maxHops ?? 5;
  const hops: string[] = [];
  let current = startUrl;
  for (let hop = 0; hop <= maxHops; hop += 1) {
    const safe = await assertSafeUrl(current, {
      ...(options.lookup === undefined ? {} : { lookup: options.lookup }),
    });
    hops.push(safe.toString());
    const response = await fetchImpl(safe, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'text/html,application/xhtml+xml',
      },
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    if (!REDIRECT_STATUS.has(response.status)) {
      return { finalUrl: safe.toString(), hops };
    }
    const location = response.headers.get('location');
    if (location === null) {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', '短链重定向缺少 Location 头。');
    }
    current = new URL(location, safe).toString();
  }
  throw new MediaDeskError('ERR_PROVIDER_REQUEST', `短链重定向超过 ${maxHops} 跳上限。`);
}
