import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import {
  createEngine,
  createPkcePair,
  createOAuthState,
  buildAuthorizeUrl,
  type Credential,
  type MediaDeskEngine,
} from '../src/index.js';

let root: string;
let engine: MediaDeskEngine;
let externalHandler: (url: string) => void = () => undefined;
let mockFetch: typeof fetch = fetch;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mediadesk-v51-'));
  let secrets: Record<string, Credential> = {};
  engine = createEngine({
    workspaceRoot: root,
    credentialPersistence: {
      load: async () => secrets,
      save: async (data) => {
        secrets = data;
      },
    },
    openExternal: (url) => externalHandler(url),
    channelOAuthFetch: (...args) => mockFetch(...args),
    analyticsFetch: (...args) => mockFetch(...args),
  });
  await engine.init();
});

afterAll(async () => {
  engine.close();
  await rm(root, { recursive: true, force: true });
});

function autoRedirect(): void {
  externalHandler = (authUrl) => {
    setTimeout(() => {
      const url = new URL(authUrl);
      const redirect = url.searchParams.get('redirect_uri');
      const state = url.searchParams.get('state');
      if (redirect !== null && state !== null) {
        void fetch(`${redirect}?code=test-code&state=${encodeURIComponent(state)}`);
      }
    }, 80);
  };
}

test('PKCE S256 / state / authorize URL 参数正确', () => {
  const pair = createPkcePair();
  expect(pair.verifier.length).toBeGreaterThanOrEqual(43);
  expect(pair.challenge).toMatch(/^[A-Za-z0-9_-]+$/);
  expect(createOAuthState()).not.toBe(createOAuthState());
  const config = {
    platform: 'youtube' as const,
    clientId: 'test-client',
  };
  const url = new URL(
    buildAuthorizeUrl(config, 'http://127.0.0.1:18766/oauth/callback', 'state-1', pair.challenge),
  );
  expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  expect(url.searchParams.get('code_challenge')).toBe(pair.challenge);
  expect(url.searchParams.get('state')).toBe('state-1');
  expect(url.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:18766/oauth/callback');
  expect(url.searchParams.get('access_type')).toBe('offline');
});

test('OAuth state 不匹配时拒绝授权', async () => {
  externalHandler = (authUrl) => {
    setTimeout(() => {
      const url = new URL(authUrl);
      const redirect = url.searchParams.get('redirect_uri');
      if (redirect !== null) {
        void fetch(`${redirect}?code=bad&state=wrong-state`);
      }
    }, 80);
  };
  await expect(
    engine.connectChannelOAuth({ platform: 'youtube', clientId: 'test-google-client' }),
  ).rejects.toThrow('state');
});

test('Google OAuth loopback 完成授权、拉频道、写 channel_accounts 与今日快照，token 只进 CredentialStore', async () => {
  autoRedirect();
  mockFetch = async (input) => {
    const url = String(input);
    if (url.includes('oauth2.googleapis.com/token')) {
      return json({
        access_token: 'ya29-test-access',
        refresh_token: '1//test-refresh',
        expires_in: 3600,
        scope: 'https://www.googleapis.com/auth/youtube.readonly',
      });
    }
    if (url.includes('googleapis.com/youtube/v3/channels')) {
      return json({
        items: [
          {
            id: 'UC_TEST_CHANNEL',
            snippet: {
              title: '测试频道',
              thumbnails: { default: { url: 'https://example.com/avatar.png' } },
            },
            statistics: { subscriberCount: '1234', viewCount: '56789', videoCount: '42' },
          },
        ],
      });
    }
    return json({ error: 'unexpected' }, 404);
  };
  const result = await engine.connectChannelOAuth({
    platform: 'youtube',
    clientId: 'test-google-client',
  });
  expect(result.account.authMode).toBe('oauth');
  expect(result.account.platformUid).toBe('UC_TEST_CHANNEL');
  expect(result.account.handleName).toBe('测试频道');
  expect(result.account.followers).toBe(1234);
  expect(result.account.totalPlays).toBe(56789);
  expect(result.account.oauthExpiresAt).not.toBeNull();
  const snapshots = engine.analytics.listSnapshots(result.account.id);
  expect(snapshots).toHaveLength(1);
  expect(snapshots[0]?.followers).toBe(1234);
  const token = await engine.channelOauth.getToken(result.account.id);
  expect(token?.access).toBe('ya29-test-access');
  expect(token?.refresh).toBe('1//test-refresh');
  // channel_accounts 没有 token 字段，Token 只能从 CredentialStore 读取。
  const row = engine.db
    .prepare('SELECT * FROM channel_accounts WHERE id = ?')
    .get<Record<string, unknown>>(result.account.id);
  expect(JSON.stringify(row)).not.toContain('ya29-test-access');
  expect(JSON.stringify(row)).not.toContain('1//test-refresh');
});

test('X OAuth 自动拉用户、粉丝并写快照，refresh 使用 refresh_token', async () => {
  autoRedirect();
  mockFetch = async (input) => {
    const url = String(input);
    if (url.includes('api.x.com/2/oauth2/token')) {
      return json({
        access_token: 'x-access',
        refresh_token: 'x-refresh',
        expires_in: 3600,
        scope: 'users.read tweet.read offline.access',
      });
    }
    if (url.includes('api.x.com/2/users/me')) {
      return json({
        data: {
          id: 'x-user-42',
          name: 'X 测试用户',
          username: 'x_test',
          profile_image_url: 'https://example.com/x.png',
          public_metrics: { followers_count: 8888 },
        },
      });
    }
    return json({ error: 'unexpected' }, 404);
  };
  const result = await engine.connectChannelOAuth({ platform: 'x', clientId: 'x-client' });
  expect(result.account.authMode).toBe('oauth');
  expect(result.account.handleName).toBe('X 测试用户');
  expect(result.account.followers).toBe(8888);
  const refreshed = await engine.channelOauth.refreshAccessToken(result.account.id);
  expect(refreshed.access).toBe('x-access');
});

test('B站免 OAuth 公开主页同步真实昵称/粉丝/获赞并写快照', async () => {
  const channel = engine.upsertChannelAccount({
    platform: 'bilibili',
    handleName: '待同步B站账号',
    platformUid: '123456',
  });
  mockFetch = async (input) => {
    if (String(input).includes('api.bilibili.com/x/web-interface/card')) {
      return json({
        code: 0,
        data: {
          card: {
            mid: '123456',
            name: 'B站测试UP',
            face: 'https://example.com/bili.png',
            fans: 6666,
          },
          like_num: 777,
        },
      });
    }
    return json({ error: 'unexpected' }, 404);
  };
  const result = await engine.analytics.syncOfficialChannel(channel.id);
  expect(result.account.authMode).toBe('public_profile');
  expect(result.account.handleName).toBe('B站测试UP');
  expect(result.account.followers).toBe(6666);
  expect(result.account.totalLikes).toBe(777);
  expect(result.snapshot.followers).toBe(6666);
});

test('ModelRegistry 将 type=oauth 凭据识别为已配置且 authType=oauth', async () => {
  await engine.credentials.modify('openai-codex', async () => ({
    type: 'oauth',
    access: 'codex-access',
    refresh: 'codex-refresh',
    expires: Date.now() + 3_600_000,
  }));
  const catalog = await engine.models.buildCatalog();
  const card = catalog.providers.find((provider) => provider.id === 'openai-codex');
  expect(card?.configured).toBe(true);
  expect(card?.authType).toBe('oauth');
  expect(card?.supportsOAuth).toBe(true);
});
