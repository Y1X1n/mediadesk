import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { CredentialStore, OAuthCredential } from '@earendil-works/pi-ai';
import { MediaDeskError } from '../infra/errors.js';

export type ChannelOAuthPlatform = 'youtube' | 'x' | 'douyin' | 'bilibili';

export interface ChannelOAuthConfig {
  platform: ChannelOAuthPlatform;
  clientId: string;
  clientSecret?: string;
  redirectPort?: number;
}

export interface OAuthTokenSet {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string;
  scope: string;
}

export interface ChannelOAuthProfile {
  platform: ChannelOAuthPlatform;
  platformUid: string;
  handleName: string;
  avatarUrl: string | null;
  followers: number | null;
  totalReads: number | null;
  totalPlays: number | null;
  totalLikes: number | null;
  authMode: 'oauth';
}

export interface OAuthConnectedResult {
  channelAccountId: string;
  profile: ChannelOAuthProfile;
}

export interface ChannelOAuthDeps {
  credentials: CredentialStore;
  onConnected: (profile: ChannelOAuthProfile) => Promise<{ channelAccountId: string }>;
  fetchImpl?: typeof fetch;
  openExternal?: (url: string) => void | Promise<void>;
}

interface PlatformPreset {
  authorizeUrl: string;
  tokenUrl: string;
  scope: string;
  extraParams: Record<string, string>;
  clientAuth: 'body' | 'basic';
}

export const CHANNEL_OAUTH_PRESETS: Readonly<Record<ChannelOAuthPlatform, PlatformPreset>> = {
  youtube: {
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: 'https://www.googleapis.com/auth/youtube.readonly',
    extraParams: { access_type: 'offline', prompt: 'consent' },
    clientAuth: 'body',
  },
  x: {
    authorizeUrl: 'https://x.com/i/oauth2/authorize',
    tokenUrl: 'https://api.x.com/2/oauth2/token',
    scope: 'users.read tweet.read offline.access',
    extraParams: {},
    clientAuth: 'basic',
  },
  douyin: {
    authorizeUrl: 'https://open.douyin.com/platform/oauth/connect/',
    tokenUrl: 'https://open.douyin.com/oauth/access_token/',
    scope: 'user_info',
    extraParams: {},
    clientAuth: 'body',
  },
  bilibili: {
    authorizeUrl: 'https://open.bilibili.com/oauth/authorize',
    tokenUrl: 'https://open.bilibili.com/oauth/access_token',
    scope: 'user.info',
    extraParams: {},
    clientAuth: 'body',
  },
};

export interface PkcePair {
  verifier: string;
  challenge: string;
}

export function createPkcePair(): PkcePair {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export function createOAuthState(): string {
  return randomBytes(24).toString('base64url');
}

export function buildAuthorizeUrl(
  config: ChannelOAuthConfig,
  redirectUri: string,
  state: string,
  codeChallenge: string,
): string {
  const preset = CHANNEL_OAUTH_PRESETS[config.platform];
  const url = new URL(preset.authorizeUrl);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('scope', preset.scope);
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  for (const [key, value] of Object.entries(preset.extraParams)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

function htmlPage(title: string, message: string, ok: boolean): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f7f8fa;color:#0f172a;font-family:system-ui,"Microsoft YaHei",sans-serif}.box{max-width:520px;padding:36px;border-radius:18px;background:#fff;box-shadow:0 16px 50px rgba(15,23,42,.12);text-align:center}h1{font-size:22px;margin:0 0 12px}p{line-height:1.7;color:#475569;margin:0}.dot{width:44px;height:44px;border-radius:50%;display:grid;place-items:center;margin:0 auto 18px;font-size:22px;background:${ok ? '#dcfce7' : '#fee2e2'};color:${ok ? '#047857' : '#b91c1c'}}</style>
</head><body><div class="box"><div class="dot">${ok ? '✓' : '!'}</div><h1>${title}</h1><p>${message}</p></div></body></html>`;
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** 标准 OAuth 2.0 PKCE + 127.0.0.1 loopback 引擎；token 只进入 safeStorage 凭据层。 */
export class ChannelOAuthService {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly deps: ChannelOAuthDeps) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
  }

  private authKey(channelAccountId: string): string {
    return `channel-oauth:${channelAccountId}`;
  }

  private async waitForCallback(
    port: number,
    expectedState: string,
  ): Promise<{ code: string; redirectUri: string }> {
    let server: Server | null = null;
    const result = await new Promise<{ code: string; redirectUri: string }>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new MediaDeskError('ERR_PROVIDER_AUTH', 'OAuth 授权超时（180 秒），请重试。'));
      }, 180_000);
      const finish = (error: Error | null, value?: { code: string; redirectUri: string }): void => {
        clearTimeout(timer);
        if (error !== null) reject(error);
        else if (value !== undefined) resolve(value);
      };
      server = createServer((request: IncomingMessage, response: ServerResponse) => {
        try {
          const url = new URL(request.url ?? '/', `http://127.0.0.1:${port}`);
          if (url.pathname !== '/oauth/callback') {
            response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            response.end('Not Found');
            return;
          }
          const error = url.searchParams.get('error');
          const code = url.searchParams.get('code');
          const state = url.searchParams.get('state');
          if (error !== null) {
            const body = htmlPage('授权未完成', `平台返回：${error}`, false);
            response.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
            response.end(body);
            finish(new MediaDeskError('ERR_PROVIDER_AUTH', `OAuth 授权失败：${error}`));
            return;
          }
          if (code === null || state !== expectedState) {
            const body = htmlPage(
              '授权校验失败',
              'state 不匹配或缺少授权码，请回到 MediaDesk 重试。',
              false,
            );
            response.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
            response.end(body);
            finish(new MediaDeskError('ERR_PROVIDER_AUTH', 'OAuth state 校验失败。'));
            return;
          }
          const body = htmlPage('授权成功', '可以关闭此浏览器标签页，回到 MediaDesk 继续。', true);
          response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          response.end(body);
          finish(null, { code, redirectUri: `http://127.0.0.1:${port}/oauth/callback` });
        } catch (error) {
          finish(error instanceof Error ? error : new Error('OAuth 回调处理失败。'));
        }
      });
      server.listen(port, '127.0.0.1', () => {
        const address = server?.address();
        if (address === null || typeof address !== 'object') {
          finish(new Error('OAuth loopback 端口分配失败。'));
        }
      });
      server.on('error', (error) => finish(error));
    }).finally(() => {
      const active = server as Server | null;
      if (active !== null) {
        active.close();
      }
    });
    return result;
  }

  async connect(
    config: ChannelOAuthConfig,
  ): Promise<OAuthConnectedResult & { tokens: OAuthTokenSet }> {
    if (config.clientId.trim().length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', 'OAuth Client ID 不能为空。');
    }
    const pkce = createPkcePair();
    const state = createOAuthState();
    const requestedPort = config.redirectPort ?? 0;
    let callbackPort = requestedPort;
    if (requestedPort === 0) {
      callbackPort = 0;
    }
    // 端口 0 时先由操作系统分配；waitForCallback 会重新监听同一端口，因此这里只预分配一次。
    if (callbackPort === 0) {
      callbackPort = await new Promise<number>((resolve, reject) => {
        const probe = createServer();
        probe.once('error', reject);
        probe.listen(0, '127.0.0.1', () => {
          const address = probe.address();
          const port = address !== null && typeof address === 'object' ? address.port : 0;
          probe.close(() =>
            port > 0 ? resolve(port) : reject(new Error('无法分配 OAuth 回调端口。')),
          );
        });
      });
    }
    const redirectUri = `http://127.0.0.1:${callbackPort}/oauth/callback`;
    const authorizeUrl = buildAuthorizeUrl(config, redirectUri, state, pkce.challenge);
    const callbackPromise = this.waitForCallback(callbackPort, state);
    try {
      await this.deps.openExternal?.(authorizeUrl);
      const callback = await callbackPromise;
      const tokens = await this.exchangeCode(
        config,
        callback.code,
        pkce.verifier,
        callback.redirectUri,
      );
      const profile = await this.fetchProfile(config.platform, tokens.accessToken);
      const connected = await this.deps.onConnected(profile);
      await this.saveToken(connected.channelAccountId, tokens, config);
      return { channelAccountId: connected.channelAccountId, profile, tokens };
    } catch (error) {
      throw error instanceof MediaDeskError
        ? error
        : new MediaDeskError(
            'ERR_PROVIDER_AUTH',
            `OAuth 授权失败：${error instanceof Error ? error.message : String(error)}`,
          );
    }
  }

  private async exchangeCode(
    config: ChannelOAuthConfig,
    code: string,
    verifier: string,
    redirectUri: string,
  ): Promise<OAuthTokenSet> {
    const preset = CHANNEL_OAUTH_PRESETS[config.platform];
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
      client_id: config.clientId,
    });
    if (config.clientSecret !== undefined && config.clientSecret.length > 0) {
      body.set('client_secret', config.clientSecret);
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    };
    if (preset.clientAuth === 'basic' && config.clientSecret !== undefined) {
      headers['Authorization'] =
        'Basic ' + Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64');
    }
    const response = await this.fetchImpl(preset.tokenUrl, {
      method: 'POST',
      headers,
      body: body.toString(),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await response.text();
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', 'OAuth token 端点返回非 JSON。');
    }
    if (!response.ok) {
      throw new MediaDeskError(
        'ERR_PROVIDER_AUTH',
        `OAuth token 交换失败：HTTP ${response.status} ${String(parsed['error_description'] ?? parsed['message'] ?? '')}`,
      );
    }
    const data = asRecord(parsed['data']) ?? parsed;
    const accessToken = typeof data['access_token'] === 'string' ? data['access_token'] : null;
    if (accessToken === null) {
      throw new MediaDeskError('ERR_PROVIDER_AUTH', 'OAuth 响应缺少 access_token。');
    }
    const expiresIn = toNumber(data['expires_in']) ?? 3600;
    return {
      accessToken,
      refreshToken: typeof data['refresh_token'] === 'string' ? data['refresh_token'] : null,
      expiresAt: new Date(Date.now() + Math.max(60, expiresIn) * 1000).toISOString(),
      scope: typeof data['scope'] === 'string' ? data['scope'] : preset.scope,
    };
  }

  private async fetchProfile(
    platform: ChannelOAuthPlatform,
    accessToken: string,
  ): Promise<ChannelOAuthProfile> {
    if (platform === 'youtube') {
      const response = await this.fetchImpl(
        'https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true',
        {
          headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(30_000),
        },
      );
      const text = await response.text();
      if (!response.ok) {
        throw new MediaDeskError(
          'ERR_PROVIDER_REQUEST',
          `YouTube 用户信息失败：HTTP ${response.status}`,
        );
      }
      const parsed = JSON.parse(text) as {
        items?: Array<{
          id?: string;
          snippet?: { title?: string; thumbnails?: { default?: { url?: string } } };
          statistics?: { subscriberCount?: string; viewCount?: string; videoCount?: string };
        }>;
      };
      const item = parsed.items?.[0];
      if (item?.id === undefined) {
        throw new MediaDeskError(
          'ERR_PROVIDER_REQUEST',
          'YouTube 未返回频道信息，请确认账号有频道。',
        );
      }
      return {
        platform,
        platformUid: item.id,
        handleName: item.snippet?.title ?? 'YouTube 频道',
        avatarUrl: item.snippet?.thumbnails?.default?.url ?? null,
        followers: toNumber(item.statistics?.subscriberCount),
        totalReads: null,
        totalPlays: toNumber(item.statistics?.viewCount),
        totalLikes: null,
        authMode: 'oauth',
      };
    }
    if (platform === 'x') {
      const response = await this.fetchImpl(
        'https://api.x.com/2/users/me?user.fields=public_metrics,profile_image_url',
        {
          headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(30_000),
        },
      );
      const text = await response.text();
      if (!response.ok) {
        throw new MediaDeskError('ERR_PROVIDER_REQUEST', `X 用户信息失败：HTTP ${response.status}`);
      }
      const parsed = JSON.parse(text) as {
        data?: {
          id?: string;
          name?: string;
          username?: string;
          profile_image_url?: string;
          public_metrics?: { followers_count?: number };
        };
      };
      if (parsed.data?.id === undefined) {
        throw new MediaDeskError('ERR_PROVIDER_REQUEST', 'X 未返回用户信息。');
      }
      return {
        platform,
        platformUid: parsed.data.id,
        handleName: parsed.data.name ?? `@${parsed.data.username ?? 'x'}`,
        avatarUrl: parsed.data.profile_image_url ?? null,
        followers: parsed.data.public_metrics?.followers_count ?? null,
        totalReads: null,
        totalPlays: null,
        totalLikes: null,
        authMode: 'oauth',
      };
    }
    if (platform === 'douyin') {
      const response = await this.fetchImpl(
        `https://open.douyin.com/oauth/userinfo/?access_token=${encodeURIComponent(accessToken)}`,
        { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(30_000) },
      );
      const text = await response.text();
      const parsed = JSON.parse(text) as {
        data?: {
          open_id?: string;
          nickname?: string;
          avatar?: string;
          follower_count?: number;
          total_favorited?: number;
        };
      };
      const data = parsed.data;
      if (data?.open_id === undefined) {
        throw new MediaDeskError('ERR_PROVIDER_REQUEST', '抖音未返回用户信息。');
      }
      return {
        platform,
        platformUid: data.open_id,
        handleName: data.nickname ?? '抖音账号',
        avatarUrl: data.avatar ?? null,
        followers: data.follower_count ?? null,
        totalReads: null,
        totalPlays: null,
        totalLikes: data.total_favorited ?? null,
        authMode: 'oauth',
      };
    }
    const response = await this.fetchImpl('https://open.bilibili.com/oauth/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(30_000),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', `B站用户信息失败：HTTP ${response.status}`);
    }
    const parsed = JSON.parse(text) as {
      data?: {
        mid?: number | string;
        uname?: string;
        face?: string;
        follower?: number;
        like_num?: number;
      };
    };
    const data = parsed.data;
    if (data?.mid === undefined) {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', 'B站未返回用户信息。');
    }
    return {
      platform,
      platformUid: String(data.mid),
      handleName: data.uname ?? 'B站账号',
      avatarUrl: data.face ?? null,
      followers: data.follower ?? null,
      totalReads: null,
      totalPlays: null,
      totalLikes: data.like_num ?? null,
      authMode: 'oauth',
    };
  }

  /** 刷新后用已存 token 重新拉取资料；用于「同步官方」按钮。 */
  async syncProfile(
    platform: ChannelOAuthPlatform,
    channelAccountId: string,
  ): Promise<OAuthConnectedResult> {
    const accessToken = await this.getAccessToken(channelAccountId);
    const profile = await this.fetchProfile(platform, accessToken);
    const connected = await this.deps.onConnected(profile);
    return { channelAccountId: connected.channelAccountId, profile };
  }

  async saveToken(
    channelAccountId: string,
    tokens: OAuthTokenSet,
    config: ChannelOAuthConfig,
  ): Promise<void> {
    const credential: OAuthCredential = {
      type: 'oauth',
      access: tokens.accessToken,
      refresh: tokens.refreshToken ?? '',
      expires: Date.parse(tokens.expiresAt),
      platform: config.platform,
      clientId: config.clientId,
      clientSecret: config.clientSecret ?? '',
      tokenUrl: CHANNEL_OAUTH_PRESETS[config.platform].tokenUrl,
      scope: tokens.scope,
    };
    await this.deps.credentials.modify(this.authKey(channelAccountId), async () => credential);
  }

  async getToken(channelAccountId: string): Promise<OAuthCredential | null> {
    const credential = await this.deps.credentials.read(this.authKey(channelAccountId));
    return credential !== undefined && credential.type === 'oauth' ? credential : null;
  }

  async getAccessToken(channelAccountId: string): Promise<string> {
    let credential = await this.getToken(channelAccountId);
    if (credential === null) {
      throw new MediaDeskError(
        'ERR_PROVIDER_AUTH',
        '该渠道还没有 OAuth 授权，请先在弹窗中重新授权。',
      );
    }
    if (typeof credential.expires === 'number' && credential.expires < Date.now() + 5 * 60_000) {
      credential = await this.refreshAccessToken(channelAccountId, credential);
    }
    if (typeof credential.access !== 'string' || credential.access.length === 0) {
      throw new MediaDeskError('ERR_PROVIDER_AUTH', 'OAuth access token 为空，请重新授权。');
    }
    return credential.access;
  }

  async refreshAccessToken(
    channelAccountId: string,
    existing?: OAuthCredential,
  ): Promise<OAuthCredential> {
    const credential = existing ?? (await this.getToken(channelAccountId));
    if (
      credential === null ||
      typeof credential.refresh !== 'string' ||
      credential.refresh.length === 0
    ) {
      throw new MediaDeskError('ERR_PROVIDER_AUTH', '该渠道没有 refresh token，请重新授权。');
    }
    const tokenUrl = typeof credential.tokenUrl === 'string' ? credential.tokenUrl : '';
    const clientId = typeof credential.clientId === 'string' ? credential.clientId : '';
    if (tokenUrl.length === 0 || clientId.length === 0) {
      throw new MediaDeskError('ERR_PROVIDER_AUTH', 'OAuth 凭据缺少刷新配置，请重新授权。');
    }
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: credential.refresh,
      client_id: clientId,
    });
    if (typeof credential.clientSecret === 'string' && credential.clientSecret.length > 0) {
      body.set('client_secret', credential.clientSecret);
    }
    const response = await this.fetchImpl(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: body.toString(),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await response.text();
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', 'OAuth 刷新端点返回非 JSON。');
    }
    if (!response.ok) {
      throw new MediaDeskError('ERR_PROVIDER_AUTH', `OAuth 刷新失败：HTTP ${response.status}`);
    }
    const data = asRecord(parsed['data']) ?? parsed;
    const accessToken = typeof data['access_token'] === 'string' ? data['access_token'] : null;
    if (accessToken === null) {
      throw new MediaDeskError('ERR_PROVIDER_AUTH', 'OAuth 刷新响应缺少 access_token。');
    }
    const expiresIn = toNumber(data['expires_in']) ?? 3600;
    const next: OAuthCredential = {
      ...credential,
      access: accessToken,
      refresh:
        typeof data['refresh_token'] === 'string' ? data['refresh_token'] : credential.refresh,
      expires: Date.now() + Math.max(60, expiresIn) * 1000,
    };
    await this.deps.credentials.modify(this.authKey(channelAccountId), async () => next);
    return next;
  }
}
