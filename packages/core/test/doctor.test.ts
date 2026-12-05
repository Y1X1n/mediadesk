import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, rm, utimes, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Providers } from '../src/schema/providers.js';
import {
  JIANYING_DIR_ENV,
  STALE_LOCK_MS,
  defaultJianyingDir,
  httpsReachability,
  isNodeVersionSupported,
  runDoctor,
  type DoctorResult,
  type RunDoctorOptions,
} from '../src/services/doctor.js';

const API_ENV_NAME = 'MEDESK_DOCTOR_TEST_KEY';

function fixture<T>(name: string): T {
  return JSON.parse(
    readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'),
  ) as T;
}

function providersFixture(): Providers {
  const providers = fixture<Providers>('providers.valid.json') as unknown as {
    auth_channels: Record<string, Record<string, unknown>>;
    task_routing: Record<string, Record<string, unknown>>;
    [key: string]: unknown;
  };
  providers.auth_channels = {
    compat_api: {
      type: 'api_key',
      base_url: 'https://api.example.com/v1',
      api_key_env: API_ENV_NAME,
    },
    openai_main: {
      type: 'oauth_local',
      provider: 'openai',
      token_cache_path: '~/.mediadesk/pi-agent/auth.json',
    },
    codex_main: {
      type: 'oauth_local',
      provider: 'openai-codex',
      token_cache_path: '~/.mediadesk/pi-agent/auth.json',
    },
  };
  for (const key of Object.keys(providers.task_routing)) {
    providers.task_routing[key] = { primary: 'openai_main:gpt-5.2' };
  }
  return providers as unknown as Providers;
}

interface BaseWorkspace {
  root: string;
  home: string;
  jianying: string;
  env: NodeJS.ProcessEnv;
  providers: Providers;
}

async function createBase(): Promise<BaseWorkspace> {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-doctor-root-'));
  const home = await mkdtemp(join(tmpdir(), 'mdesk-doctor-home-'));
  const jianying = join(root, 'jianying-fixture');
  await mkdir(join(root, 'config'), { recursive: true });
  await mkdir(join(root, 'templates'), { recursive: true });
  await mkdir(jianying, { recursive: true });
  await mkdir(join(home, '.mediadesk', 'pi-agent'), { recursive: true });
  await writeFile(join(home, '.mediadesk', 'pi-agent', 'auth.json'), '{}', 'utf8');

  const providers = providersFixture();
  await writeFile(
    join(root, 'config', 'providers.json'),
    JSON.stringify(providers, null, 2),
    'utf8',
  );
  await writeFile(
    join(root, 'config', 'deai_blacklist.json'),
    JSON.stringify({ words: ['最', '第一'] }),
    'utf8',
  );

  const account = join(root, 'workspaces', 'acc_main');
  await mkdir(account, { recursive: true });
  const handbook = {
    ...fixture<Record<string, unknown>>('handbook.valid.json'),
    account_id: 'acc_main',
  };
  await writeFile(join(account, 'handbook.json'), JSON.stringify(handbook), 'utf8');

  return {
    root,
    home,
    jianying,
    env: { [API_ENV_NAME]: 'test-value-not-secret' },
    providers,
  };
}

function baseOptions(workspace: BaseWorkspace): RunDoctorOptions {
  return {
    root: workspace.root,
    strict: false,
    online: false,
    requireJianying: false,
    env: workspace.env,
    homeDir: workspace.home,
    platform: 'win32',
    jianyingDir: workspace.jianying,
    nodeVersion: '24.11.1',
  };
}

function getCheck(result: DoctorResult, id: string) {
  const check = result.checks.find((candidate) => candidate.id === id);
  if (check === undefined) {
    throw new Error(`缺少检查项 ${id}`);
  }
  return check;
}

async function cleanup(workspace: BaseWorkspace): Promise<void> {
  await rm(workspace.root, { recursive: true, force: true });
  await rm(workspace.home, { recursive: true, force: true });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('doctor 基础检查', () => {
  it('全部通过：10 项 pass + info 不计入 summary', async () => {
    const workspace = await createBase();
    try {
      const result = await runDoctor(baseOptions(workspace));
      expect(result.summary).toEqual({ pass: 10, warn: 0, fail: 0 });
      expect(result.checks.map((check) => check.id)).toEqual([
        'node.version',
        'root.exists',
        'root.writable',
        'config.providers',
        'config.blacklist',
        'auth.codex_main',
        'auth.compat_api',
        'auth.openai_main',
        'jianying.dir',
        'templates.dir',
        'workspace.accounts',
        'lock.stale',
      ]);
      expect(result.channels).toEqual([
        { id: 'codex_main', status: 'configured' },
        { id: 'compat_api', status: 'configured' },
        { id: 'openai_main', status: 'configured' },
      ]);
      expect(getCheck(result, 'workspace.accounts').status).toBe('info');
      expect(getCheck(result, 'lock.stale').status).toBe('info');
      const serialized = JSON.stringify(result);
      expect(serialized).not.toContain(workspace.root);
      expect(serialized).not.toContain(workspace.home);
      expect(serialized).not.toContain('test-value-not-secret');
      expect(serialized).not.toContain('Bearer');
    } finally {
      await cleanup(workspace);
    }
  });

  it('Node 版本低/非法 → node.version fail；边界版本 pass', async () => {
    const workspace = await createBase();
    try {
      for (const [version, expected] of [
        ['22.19.0', 'pass'],
        ['22.18.9', 'fail'],
        ['23.0.0', 'pass'],
        ['not-a-version', 'fail'],
      ] as const) {
        const result = await runDoctor({ ...baseOptions(workspace), nodeVersion: version });
        expect(getCheck(result, 'node.version').status, version).toBe(expected);
      }
      expect(isNodeVersionSupported('22.19.0')).toBe(true);
      expect(isNodeVersionSupported('22.19')).toBe(false);
      expect(isNodeVersionSupported('22.20.0')).toBe(true);
      expect(isNodeVersionSupported('21.99.99')).toBe(false);
    } finally {
      await cleanup(workspace);
    }
  });

  it('根目录缺失或为文件 → root.exists/root.writable fail', async () => {
    const workspace = await createBase();
    try {
      const missing = await runDoctor({
        ...baseOptions(workspace),
        root: join(workspace.root, 'missing-root'),
      });
      expect(getCheck(missing, 'root.exists').status).toBe('fail');
      expect(getCheck(missing, 'root.writable').status).toBe('fail');
      expect(missing.summary.fail).toBeGreaterThanOrEqual(2);

      const fileRoot = join(workspace.root, 'root-file');
      await writeFile(fileRoot, 'x', 'utf8');
      const asFile = await runDoctor({ ...baseOptions(workspace), root: fileRoot });
      expect(getCheck(asFile, 'root.exists').status).toBe('fail');
      expect(getCheck(asFile, 'root.writable').status).toBe('fail');
    } finally {
      await cleanup(workspace);
    }
  });

  it('根可读但写探针失败 → root.writable fail（真实文件检查）', async () => {
    const workspace = await createBase();
    try {
      const probe = join(workspace.root, 'blocked-probe');
      await mkdir(probe);
      const result = await runDoctor({ ...baseOptions(workspace), writableProbePath: probe });
      expect(getCheck(result, 'root.writable').status).toBe('fail');
      expect(result.summary.fail).toBe(1);
    } finally {
      await cleanup(workspace);
    }
  });
});

describe('providers / blacklist', () => {
  it('providers 缺失 → warn；auth/reachability 无通道', async () => {
    const workspace = await createBase();
    try {
      await rm(join(workspace.root, 'config', 'providers.json'));
      const result = await runDoctor({ ...baseOptions(workspace), online: true });
      expect(getCheck(result, 'config.providers').status).toBe('warn');
      expect(result.channels).toEqual([]);
      expect(result.checks.some((check) => check.id.startsWith('auth.'))).toBe(false);
      expect(getCheck(result, 'channel.reachability').status).toBe('warn');
    } finally {
      await cleanup(workspace);
    }
  });

  it('providers 非法 JSON / Schema / 字面密钥 / 不可读 → fail', async () => {
    const workspace = await createBase();
    const path = join(workspace.root, 'config', 'providers.json');
    try {
      await writeFile(path, '{broken', 'utf8');
      let result = await runDoctor(baseOptions(workspace));
      expect(getCheck(result, 'config.providers').status).toBe('fail');
      expect(getCheck(result, 'config.providers').message).toContain('不是合法 JSON');

      const invalid = providersFixture() as unknown as Record<string, unknown>;
      delete invalid['budget_guard'];
      await writeFile(path, JSON.stringify(invalid), 'utf8');
      result = await runDoctor(baseOptions(workspace));
      expect(getCheck(result, 'config.providers').status).toBe('fail');
      expect(getCheck(result, 'config.providers').message).toContain('MD_SCHEMA_INVALID');

      const secret = providersFixture() as unknown as {
        auth_channels: { compat_api: Record<string, unknown> };
      };
      secret.auth_channels.compat_api['api_key'] = 'sk-super-secret-value-1234567890';
      await writeFile(path, JSON.stringify(secret), 'utf8');
      result = await runDoctor(baseOptions(workspace));
      expect(getCheck(result, 'config.providers').status).toBe('fail');
      expect(getCheck(result, 'config.providers').message).toContain('MD_CFG_SECRET_LITERAL');
      expect(JSON.stringify(result)).not.toContain('sk-super-secret-value');

      await rm(path);
      await mkdir(path);
      result = await runDoctor(baseOptions(workspace));
      expect(getCheck(result, 'config.providers').status).toBe('fail');
      expect(getCheck(result, 'config.providers').message).toContain('无法读取');
    } finally {
      await cleanup(workspace);
    }
  });

  it('blacklist 缺失/不可读/非法 → warn；合法 → pass', async () => {
    const workspace = await createBase();
    const path = join(workspace.root, 'config', 'deai_blacklist.json');
    try {
      expect(getCheck(await runDoctor(baseOptions(workspace)), 'config.blacklist').status).toBe(
        'pass',
      );

      await writeFile(path, '{bad', 'utf8');
      let result = await runDoctor(baseOptions(workspace));
      expect(getCheck(result, 'config.blacklist').status).toBe('warn');

      await rm(path);
      result = await runDoctor(baseOptions(workspace));
      expect(getCheck(result, 'config.blacklist').status).toBe('warn');

      await mkdir(path);
      result = await runDoctor(baseOptions(workspace));
      expect(getCheck(result, 'config.blacklist').status).toBe('warn');
    } finally {
      await cleanup(workspace);
    }
  });
});

describe('auth 存在性', () => {
  it('API key 环境变量缺失/为空 → warn + channel missing', async () => {
    const workspace = await createBase();
    try {
      for (const env of [{}, { [API_ENV_NAME]: '' }]) {
        const result = await runDoctor({ ...baseOptions(workspace), env });
        const check = getCheck(result, 'auth.compat_api');
        expect(check.status).toBe('warn');
        expect(check.message).toContain(API_ENV_NAME);
        expect(check.message).not.toContain('test-value');
        expect(result.channels).toContainEqual({ id: 'compat_api', status: 'missing' });
      }
    } finally {
      await cleanup(workspace);
    }
  });

  it('OAuth 缓存缺失 → warn；目录 → unverified；默认路径生效', async () => {
    const workspace = await createBase();
    const cache = join(workspace.home, '.mediadesk', 'pi-agent', 'auth.json');
    try {
      await rm(cache);
      let result = await runDoctor(baseOptions(workspace));
      expect(getCheck(result, 'auth.openai_main').status).toBe('warn');
      expect(result.channels.filter((channel) => channel.status === 'missing')).toHaveLength(2);

      await mkdir(cache);
      result = await runDoctor(baseOptions(workspace));
      expect(getCheck(result, 'auth.openai_main').status).toBe('warn');
      expect(getCheck(result, 'auth.openai_main').message).toContain('unverified');
      expect(result.channels.filter((channel) => channel.status === 'unverified')).toHaveLength(2);

      await rm(cache, { recursive: true, force: true });
      await writeFile(cache, '{}', 'utf8');
      const providers = providersFixture() as unknown as {
        auth_channels: { openai_main: Record<string, unknown> };
      };
      delete providers.auth_channels.openai_main['token_cache_path'];
      await writeFile(
        join(workspace.root, 'config', 'providers.json'),
        JSON.stringify(providers),
        'utf8',
      );
      result = await runDoctor(baseOptions(workspace));
      expect(getCheck(result, 'auth.openai_main').status).toBe('pass');
    } finally {
      await cleanup(workspace);
    }
  });
});

describe('目录、账号与锁', () => {
  it('jianying：存在 pass；缺失 warn；require 时 fail；平台默认/环境覆盖', async () => {
    const workspace = await createBase();
    try {
      await rm(workspace.jianying, { recursive: true, force: true });
      let result = await runDoctor(baseOptions(workspace));
      expect(getCheck(result, 'jianying.dir').status).toBe('warn');

      result = await runDoctor({ ...baseOptions(workspace), requireJianying: true });
      expect(getCheck(result, 'jianying.dir').status).toBe('fail');

      const env = { [JIANYING_DIR_ENV]: workspace.jianying };
      await mkdir(workspace.jianying, { recursive: true });
      result = await runDoctor({
        ...baseOptions(workspace),
        jianyingDir: undefined,
        env,
      });
      expect(getCheck(result, 'jianying.dir').status).toBe('pass');

      result = await runDoctor({
        ...baseOptions(workspace),
        jianyingDir: undefined,
        platform: 'freebsd',
        env: {},
      });
      expect(getCheck(result, 'jianying.dir').status).toBe('warn');
      expect(getCheck(result, 'jianying.dir').message).toContain('不支持');
    } finally {
      await cleanup(workspace);
    }
  });

  it('默认剪映目录按平台生成', () => {
    expect(defaultJianyingDir('/home/u', 'win32')).toContain('JianyingPro');
    expect(defaultJianyingDir('/home/u', 'darwin')).toContain('Movies');
    expect(defaultJianyingDir('/home/u', 'linux')).toContain('.local');
    expect(defaultJianyingDir('/home/u', 'freebsd')).toBeUndefined();
  });

  it('templates 缺失 → warn', async () => {
    const workspace = await createBase();
    try {
      await rm(join(workspace.root, 'templates'), { recursive: true, force: true });
      const result = await runDoctor(baseOptions(workspace));
      expect(getCheck(result, 'templates.dir').status).toBe('warn');
    } finally {
      await cleanup(workspace);
    }
  });

  it('workspace.accounts 统计合法/非法且不改动账号', async () => {
    const workspace = await createBase();
    try {
      await mkdir(join(workspace.root, 'workspaces', 'Bad-ID'));
      await mkdir(join(workspace.root, 'workspaces', 'acc_broken'));
      await writeFile(
        join(workspace.root, 'workspaces', 'acc_broken', 'handbook.json'),
        '{bad',
        'utf8',
      );
      const result = await runDoctor(baseOptions(workspace));
      const check = getCheck(result, 'workspace.accounts');
      expect(check.status).toBe('info');
      expect(check.message).toContain('3 个账号目录');
      expect(check.message).toContain('非法 2');

      await rm(join(workspace.root, 'workspaces'), { recursive: true, force: true });
      await writeFile(join(workspace.root, 'workspaces'), 'x', 'utf8');
      const unreadable = await runDoctor(baseOptions(workspace));
      expect(getCheck(unreadable, 'workspace.accounts').message).toContain('0 个');
    } finally {
      await cleanup(workspace);
    }
  });

  it('lock.stale 统计账号/制片单陈旧锁（存活进程不误报）', async () => {
    const workspace = await createBase();
    const base = join(workspace.root, 'workspaces', 'acc_main');
    const sheetDir = join(base, 'sheets', '20260101_120000_abcd');
    const old = new Date(Date.now() - STALE_LOCK_MS - 60_000).toISOString();
    try {
      let result = await runDoctor(baseOptions(workspace));
      expect(getCheck(result, 'lock.stale').message).toBe('无陈旧锁');

      await writeFile(
        join(base, '.lock'),
        JSON.stringify({ pid: 12345, hostname: 'other-host', created_at: old, command: 'doctor' }),
        'utf8',
      );
      await mkdir(sheetDir, { recursive: true });
      await writeFile(
        join(sheetDir, '.lock'),
        JSON.stringify({
          pid: process.pid,
          hostname: hostname(),
          created_at: new Date().toISOString(),
          command: 'doctor',
        }),
        'utf8',
      );
      result = await runDoctor(baseOptions(workspace));
      expect(getCheck(result, 'lock.stale').message).toContain('1 个陈旧锁');

      const sheetLockPath = join(sheetDir, '.lock');
      await writeFile(
        sheetLockPath,
        JSON.stringify({
          pid: 999999,
          hostname: hostname(),
          created_at: new Date().toISOString(),
          command: 'doctor',
        }),
        'utf8',
      );
      // 死 PID 有 2s 短宽限；超过宽限后才算陈旧。
      const pastGrace = new Date(Date.now() - 3_000);
      await utimes(sheetLockPath, pastGrace, pastGrace);
      result = await runDoctor(baseOptions(workspace));
      expect(getCheck(result, 'lock.stale').message).toContain('2 个陈旧锁');

      // 不可解析的新鲜锁保守视为占用（防半写竞态），超窗后才判陈旧。
      await writeFile(join(sheetDir, '.lock'), 'not-json', 'utf8');
      result = await runDoctor(baseOptions(workspace));
      expect(getCheck(result, 'lock.stale').message).toContain('1 个陈旧锁');
      const sheetLock = join(sheetDir, '.lock');
      const aged = new Date(Date.now() - STALE_LOCK_MS - 60_000);
      await utimes(sheetLock, aged, aged);
      result = await runDoctor(baseOptions(workspace));
      expect(getCheck(result, 'lock.stale').message).toContain('2 个陈旧锁');

      await writeFile(sheetLock, 'null', 'utf8');
      await utimes(sheetLock, aged, aged);
      await writeFile(join(base, 'sheets', 'plain-file'), 'x', 'utf8');
      result = await runDoctor(baseOptions(workspace));
      expect(getCheck(result, 'lock.stale').message).toContain('2 个陈旧锁');
    } finally {
      await cleanup(workspace);
    }
  });

  it('lock 文件字段缺失/创建时间非法 → 陈旧；非目录入口忽略', async () => {
    const workspace = await createBase();
    const base = join(workspace.root, 'workspaces', 'acc_main');
    const lockPath = join(base, '.lock');
    try {
      const malformed = [
        { hostname: 'other-host', created_at: new Date().toISOString(), command: 'doctor' },
        { pid: 12345, created_at: new Date().toISOString(), command: 'doctor' },
        { pid: 12345, hostname: 'other-host', command: 'doctor' },
        { pid: 12345, hostname: 'other-host', created_at: 'not-a-date', command: 'doctor' },
      ];
      const agedMalformed = new Date(Date.now() - STALE_LOCK_MS - 60_000);
      for (const info of malformed) {
        await writeFile(lockPath, JSON.stringify(info), 'utf8');
        await utimes(lockPath, agedMalformed, agedMalformed);
        const result = await runDoctor(baseOptions(workspace));
        expect(getCheck(result, 'lock.stale').message).toContain('1 个陈旧锁');
      }
      await rm(lockPath);
      await writeFile(join(workspace.root, 'workspaces', 'plain-file'), 'x', 'utf8');
      const ignored = await runDoctor(baseOptions(workspace));
      expect(getCheck(ignored, 'lock.stale').message).toBe('无陈旧锁');
    } finally {
      await cleanup(workspace);
    }
  });

  it('lock 文件为非对象 → 陈旧', async () => {
    const workspace = await createBase();
    const lockPath = join(workspace.root, 'workspaces', 'acc_main', '.lock');
    try {
      const agedRaw = new Date(Date.now() - STALE_LOCK_MS - 60_000);
      for (const raw of ['null', '123', 'true']) {
        await writeFile(lockPath, raw, 'utf8');
        await utimes(lockPath, agedRaw, agedRaw);
        const result = await runDoctor(baseOptions(workspace));
        expect(getCheck(result, 'lock.stale').message).toContain('1 个陈旧锁');
      }
    } finally {
      await cleanup(workspace);
    }
  });
});

describe('online 可达性', () => {
  it('离线不调用 reachabilityFn', async () => {
    const workspace = await createBase();
    try {
      const fake = vi.fn(async () => true);
      const result = await runDoctor({ ...baseOptions(workspace), reachabilityFn: fake });
      expect(fake).not.toHaveBeenCalled();
      expect(result.checks.some((check) => check.id === 'channel.reachability')).toBe(false);
    } finally {
      await cleanup(workspace);
    }
  });

  it('online fake：全部可达 pass；不可达/抛错 → warn', async () => {
    const workspace = await createBase();
    try {
      const seen: string[] = [];
      const result = await runDoctor({
        ...baseOptions(workspace),
        online: true,
        reachabilityFn: async (url) => {
          seen.push(url);
          return true;
        },
      });
      expect(getCheck(result, 'channel.reachability').status).toBe('pass');
      expect(seen).toEqual(
        expect.arrayContaining([
          'https://api.example.com/v1',
          'https://api.openai.com',
          'https://chatgpt.com',
        ]),
      );

      const unreachable = await runDoctor({
        ...baseOptions(workspace),
        online: true,
        reachabilityFn: async (url) => url !== 'https://chatgpt.com',
        });
      expect(getCheck(unreachable, 'channel.reachability').status).toBe('warn');
      expect(getCheck(unreachable, 'channel.reachability').message).toContain('codex_main');

      const throwing = await runDoctor({
        ...baseOptions(workspace),
        online: true,
        reachabilityFn: async () => {
          throw new Error('offline');
        },
      });
      expect(getCheck(throwing, 'channel.reachability').status).toBe('warn');
    } finally {
      await cleanup(workspace);
    }
  });

  it('online：api_key 无 base_url / 占位符 → 无可检查端点 warn', async () => {
    const workspace = await createBase();
    try {
      for (const base_url of [undefined, 'https://${HOST}/v1']) {
        const providers = providersFixture() as unknown as {
          auth_channels: Record<string, Record<string, unknown>>;
          task_routing: Record<string, Record<string, unknown>>;
        };
        providers.auth_channels = {
          compat_api: {
            type: 'api_key',
            api_key_env: API_ENV_NAME,
            ...(base_url === undefined ? {} : { base_url }),
          },
        };
        for (const key of Object.keys(providers.task_routing)) {
          providers.task_routing[key] = { primary: 'compat_api:gpt-4.1' };
        }
        await writeFile(
          join(workspace.root, 'config', 'providers.json'),
          JSON.stringify(providers),
          'utf8',
        );
        const result = await runDoctor({
          ...baseOptions(workspace),
          online: true,
          reachabilityFn: async () => true,
        });
        expect(getCheck(result, 'channel.reachability').status).toBe('warn');
        expect(getCheck(result, 'channel.reachability').message).toContain('没有可检查');
      }
    } finally {
      await cleanup(workspace);
    }
  });

  it('online：http/占位 base_url 无可检查端点 → warn', async () => {
    const workspace = await createBase();
    try {
      const providers = providersFixture() as unknown as {
        auth_channels: Record<string, Record<string, unknown>>;
      };
      providers.auth_channels = {
        compat_api: {
          type: 'api_key',
          base_url: 'http://insecure.example.com',
          api_key_env: API_ENV_NAME,
        },
      };
      for (const key of Object.keys((providers as { task_routing: Record<string, unknown> }).task_routing)) {
        (providers as { task_routing: Record<string, Record<string, unknown>> }).task_routing[key] = {
          primary: 'compat_api:gpt-4.1',
        };
      }
      await writeFile(
        join(workspace.root, 'config', 'providers.json'),
        JSON.stringify(providers),
        'utf8',
      );
      const result = await runDoctor({
        ...baseOptions(workspace),
        online: true,
        reachabilityFn: async () => true,
      });
      expect(getCheck(result, 'channel.reachability').status).toBe('warn');
      expect(getCheck(result, 'channel.reachability').message).toContain('没有可检查');
    } finally {
      await cleanup(workspace);
    }
  });

  it('默认 httpsReachability：HEAD、无 Authorization、失败返回 false', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(httpsReachability('https://example.com/health')).resolves.toBe(true);
    const options = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(options.method).toBe('HEAD');
    expect(options.headers).toBeUndefined();
    expect(options.signal).toBeInstanceOf(AbortSignal);

    fetchMock.mockRejectedValueOnce(new Error('network down'));
    await expect(httpsReachability('https://example.com/health')).resolves.toBe(false);
    await expect(httpsReachability('http://example.com/health')).resolves.toBe(false);
    await expect(httpsReachability('not a url')).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('online 未注入 fake 时走默认实现（stubbed fetch）', async () => {
    const workspace = await createBase();
    try {
      const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
      vi.stubGlobal('fetch', fetchMock);
      const result = await runDoctor({ ...baseOptions(workspace), online: true });
      expect(getCheck(result, 'channel.reachability').status).toBe('pass');
      expect(fetchMock).toHaveBeenCalledTimes(3);
    } finally {
      await cleanup(workspace);
    }
  });
});

describe('runDoctor 默认选项', () => {
  it('默认 env/home/platform/nodeVersion，显式 jianyingDir', async () => {
    const workspace = await createBase();
    try {
      const providers = providersFixture() as unknown as {
        auth_channels: Record<string, Record<string, unknown>>;
        task_routing: Record<string, Record<string, unknown>>;
      };
      providers.auth_channels = {
        compat_api: {
          type: 'api_key',
          base_url: 'https://api.example.com/v1',
          api_key_env: API_ENV_NAME,
        },
      };
      for (const key of Object.keys(providers.task_routing)) {
        providers.task_routing[key] = { primary: 'compat_api:gpt-4.1' };
      }
      await writeFile(
        join(workspace.root, 'config', 'providers.json'),
        JSON.stringify(providers),
        'utf8',
      );
      const result = await runDoctor({
        root: workspace.root,
        strict: false,
        online: false,
        requireJianying: false,
        jianyingDir: workspace.jianying,
      });
      expect(getCheck(result, 'node.version').status).toBe('pass');
      expect(result.summary.fail).toBe(0);
    } finally {
      await cleanup(workspace);
    }
  });
});

describe('strict 与 summary', () => {
  it('strict 将 warn 转为 fail；非 strict 保留 warn', async () => {
    const workspace = await createBase();
    try {
      await rm(join(workspace.root, 'templates'), { recursive: true, force: true });
      const normal = await runDoctor(baseOptions(workspace));
      expect(normal.summary).toEqual({ pass: 9, warn: 1, fail: 0 });
      expect(getCheck(normal, 'templates.dir').status).toBe('warn');

      const strict = await runDoctor({ ...baseOptions(workspace), strict: true });
      expect(strict.summary).toEqual({ pass: 9, warn: 0, fail: 1 });
      expect(getCheck(strict, 'templates.dir').status).toBe('fail');
    } finally {
      await cleanup(workspace);
    }
  });

  it('fail 在 strict 下保持 fail', async () => {
    const workspace = await createBase();
    try {
      const result = await runDoctor({
        ...baseOptions(workspace),
        nodeVersion: 'garbage',
        strict: true,
      });
      expect(getCheck(result, 'node.version').status).toBe('fail');
      expect(result.summary.fail).toBe(1);
      expect(result.summary.warn).toBe(0);
    } finally {
      await cleanup(workspace);
    }
  });
});