import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const API_ENV = 'MEDESK_CLI_DOCTOR_KEY';

const PROVIDERS = {
  schema_version: 1,
  auth_channels: {
    compat_api: {
      type: 'api_key',
      base_url: 'https://api.example.com/v1',
      api_key_env: API_ENV,
    },
  },
  task_routing: {
    deconstruct_and_writer: { primary: 'compat_api:gpt-4.1' },
    deai_qa_agent: { primary: 'compat_api:gpt-4.1' },
    image_generation: { primary: 'compat_api:image-1' },
    edit_director: { primary: 'compat_api:gpt-4.1' },
  },
  budget_guard: { daily_api_limit_cny: 10, max_images_per_sheet: 2 },
};

interface RootFixture {
  root: string;
  jianying: string;
  env: NodeJS.ProcessEnv;
}

async function makeRoot(): Promise<RootFixture> {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-cli-doctor-'));
  const jianying = join(root, 'jianying');
  await mkdir(join(root, 'config'), { recursive: true });
  await mkdir(join(root, 'templates'), { recursive: true });
  await mkdir(jianying, { recursive: true });
  await writeFile(
    join(root, 'config', 'providers.json'),
    JSON.stringify(PROVIDERS),
    'utf8',
  );
  await writeFile(
    join(root, 'config', 'deai_blacklist.json'),
    JSON.stringify({ words: ['最'] }),
    'utf8',
  );
  return {
    root,
    jianying,
    env: {
      ...process.env,
      [API_ENV]: 'test-value-not-secret',
      JIANYING_DRAFT_DIR: jianying,
      MEDIADESK_OFFLINE: '1',
    },
  };
}

function runDoctorCli(args: string[], env: NodeJS.ProcessEnv) {
  return spawnSync(process.execPath, [MAIN, 'doctor', ...args], {
    encoding: 'utf8',
    env,
  });
}

async function cleanup(root: string): Promise<void> {
  await rm(root, { recursive: true, force: true });
}

describe('mdesk doctor 集成', () => {
  it('合法夹具根目录 + providers：JSON 单行、退出 0、summary.fail=0', async () => {
    const fixture = await makeRoot();
    try {
      const result = runDoctorCli(['--root', fixture.root, '--json'], fixture.env);
      expect(result.status).toBe(0);
      const lines = result.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      const envelope = JSON.parse(lines[0]!) as {
        ok: boolean;
        command: string;
        data: {
          checks: { id: string; status: string }[];
          channels: { id: string; status: string }[];
          summary: { pass: number; warn: number; fail: number };
        };
      };
      expect(envelope.ok).toBe(true);
      expect(envelope.command).toBe('doctor');
      expect(envelope.data.summary.fail).toBe(0);
      expect(envelope.data.summary.warn).toBe(0);
      expect(envelope.data.checks.map((check) => check.id)).toEqual(
        expect.arrayContaining([
          'node.version',
          'root.exists',
          'root.writable',
          'config.providers',
          'config.blacklist',
          'auth.compat_api',
          'jianying.dir',
          'templates.dir',
          'workspace.accounts',
          'lock.stale',
        ]),
      );
      expect(envelope.data.channels).toEqual([{ id: 'compat_api', status: 'configured' }]);
      expect(result.stdout).not.toContain(fixture.root);
      expect(result.stdout).not.toContain('test-value-not-secret');
      expect(result.stderr).toBe('');
    } finally {
      await cleanup(fixture.root);
    }
  });

  it('providers 非法：退出 3，stdout 单行 failure envelope，失败检查在 details', async () => {
    const fixture = await makeRoot();
    try {
      await writeFile(join(fixture.root, 'config', 'providers.json'), '{broken', 'utf8');
      const result = runDoctorCli(['--root', fixture.root, '--json'], fixture.env);
      expect(result.status).toBe(3);
      const lines = result.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      const envelope = JSON.parse(lines[0]!) as {
        ok: boolean;
        error: {
          code: string;
          details: { checks: { id: string; status: string }[]; summary: { fail: number } };
        };
      };
      expect(envelope.ok).toBe(false);
      expect(envelope.error.code).toBe('MD_CFG_INVALID');
      expect(envelope.error.details.summary.fail).toBeGreaterThan(0);
      expect(
        envelope.error.details.checks.find((check) => check.id === 'config.providers')?.status,
      ).toBe('fail');
      expect(result.stderr).toContain('MD_CFG_INVALID');
    } finally {
      await cleanup(fixture.root);
    }
  });

  it('非 strict 仅 warning：退出 0，warnings 在 stderr，JSON 仍单行', async () => {
    const fixture = await makeRoot();
    try {
      await rm(join(fixture.root, 'templates'), { recursive: true, force: true });
      const result = runDoctorCli(['--root', fixture.root, '--json'], fixture.env);
      expect(result.status).toBe(0);
      const lines = result.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      const envelope = JSON.parse(lines[0]!) as {
        ok: boolean;
        data: { summary: { fail: number; warn: number } };
      };
      expect(envelope.ok).toBe(true);
      expect(envelope.data.summary.fail).toBe(0);
      expect(envelope.data.summary.warn).toBe(1);
      expect(result.stderr).toContain('templates.dir');
    } finally {
      await cleanup(fixture.root);
    }
  });

  it('--strict：warning 视为 fail，退出 3', async () => {
    const fixture = await makeRoot();
    try {
      await rm(join(fixture.root, 'templates'), { recursive: true, force: true });
      const result = runDoctorCli(['--root', fixture.root, '--json', '--strict'], fixture.env);
      expect(result.status).toBe(3);
      const envelope = JSON.parse(result.stdout.trim()) as {
        ok: boolean;
        error: {
          details: {
            checks: { id: string; status: string }[];
            summary: { warn: number; fail: number };
          };
        };
      };
      expect(envelope.ok).toBe(false);
      expect(envelope.error.details.summary.warn).toBe(0);
      expect(envelope.error.details.summary.fail).toBe(1);
      expect(
        envelope.error.details.checks.find((check) => check.id === 'templates.dir')?.status,
      ).toBe('fail');
    } finally {
      await cleanup(fixture.root);
    }
  });

  it('--require-jianying 且目录缺失：退出 3', async () => {
    const fixture = await makeRoot();
    try {
      const env = { ...fixture.env, JIANYING_DRAFT_DIR: join(fixture.root, 'no-jianying') };
      const result = runDoctorCli(
        ['--root', fixture.root, '--json', '--require-jianying'],
        env,
      );
      expect(result.status).toBe(3);
      const envelope = JSON.parse(result.stdout.trim()) as {
        error: { details: { checks: { id: string; status: string }[] } };
      };
      expect(
        envelope.error.details.checks.find((check) => check.id === 'jianying.dir')?.status,
      ).toBe('fail');
    } finally {
      await cleanup(fixture.root);
    }
  });

  it('根目录缺失：退出 3，MD_ROOT_MISSING', async () => {
    const fixture = await makeRoot();
    try {
      const missing = join(fixture.root, 'missing-root');
      const result = runDoctorCli(['--root', missing, '--json'], fixture.env);
      expect(result.status).toBe(3);
      const envelope = JSON.parse(result.stdout.trim()) as { error: { code: string } };
      expect(envelope.error.code).toBe('MD_ROOT_MISSING');
    } finally {
      await cleanup(fixture.root);
    }
  });

  it('人类模式：stdout 摘要、stderr 警告，退出 0', async () => {
    const fixture = await makeRoot();
    try {
      await rm(join(fixture.root, 'templates'), { recursive: true, force: true });
      const result = runDoctorCli(['--root', fixture.root], fixture.env);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('doctor 检查结果');
      expect(result.stdout).toContain('[warn] templates.dir');
      expect(result.stderr).toContain('警告: templates.dir');
      expect(result.stdout).not.toContain(fixture.root);
    } finally {
      await cleanup(fixture.root);
    }
  });
});