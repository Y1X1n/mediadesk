import { describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquireLock, evaluateLock } from '../src/fs/lock.js';
import { runDoctor, type DoctorWorkspace } from '../src/services/doctor.js';

const STALE = 10 * 60 * 1000;

async function makeDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'mdesk-lock-semantics-'));
}

function lockPath(dir: string): string {
  return join(dir, '.lock');
}

async function writeLock(
  path: string,
  info: Record<string, unknown>,
  ageMs = 0,
): Promise<void> {
  await writeFile(path, JSON.stringify(info), 'utf8');
  if (ageMs > 0) {
    const at = new Date(Date.now() - ageMs);
    await utimes(path, at, at);
  }
}

function info(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    pid: process.pid,
    hostname: hostname(),
    created_at: new Date().toISOString(),
    command: 'test',
    nonce: 'a'.repeat(32),
    ...overrides,
  };
}

describe('锁判定矩阵（acquireLock 与 doctor 同源）', () => {
  it('死 PID：超过 2s 宽限后 stale；宽限内 unknown（不回收）', async () => {
    const dir = await makeDir();
    try {
      const path = lockPath(dir);
      const dead = { pid: 999999, hostname: hostname(), created_at: new Date().toISOString(), command: 'dead' };
      await writeLock(path, dead, 0);
      const fresh = await evaluateLock(path, { staleAfterMs: STALE });
      expect(fresh.state).toBe('unknown');
      expect(fresh.reason).toBe('same-host-dead-grace');

      await writeLock(path, dead, 3_000);
      const aged = await evaluateLock(path, { staleAfterMs: STALE });
      expect(aged.state).toBe('stale');
      expect(aged.reason).toBe('same-host-dead');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('活 PID：任意锁龄（含 >10min）均 live，绝不回收', async () => {
    const dir = await makeDir();
    try {
      const path = lockPath(dir);
      await writeLock(path, info(), 11 * 60 * 1000);
      const evaluation = await evaluateLock(path, { staleAfterMs: STALE });
      expect(evaluation.state).toBe('live');
      expect(evaluation.reason).toBe('same-host-alive');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('异主机：未超窗 live、超窗 stale', async () => {
    const dir = await makeDir();
    try {
      const path = lockPath(dir);
      const other = info({ hostname: 'other-host', pid: 12345 });
      await writeLock(path, other, 60_000);
      expect((await evaluateLock(path, { staleAfterMs: STALE })).state).toBe('live');
      await writeLock(path, other, 11 * 60 * 1000);
      const aged = await evaluateLock(path, { staleAfterMs: STALE });
      expect(aged.state).toBe('stale');
      expect(aged.reason).toBe('other-host-stale');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('损坏/缺字段锁：未超窗保守 live，超窗 stale', async () => {
    const dir = await makeDir();
    try {
      const path = lockPath(dir);
      await writeFile(path, 'not-json', 'utf8');
      expect((await evaluateLock(path, { staleAfterMs: STALE })).state).toBe('live');
      const aged = new Date(Date.now() - STALE - 60_000);
      await utimes(path, aged, aged);
      expect((await evaluateLock(path, { staleAfterMs: STALE })).state).toBe('stale');

      await writeFile(path, JSON.stringify({ pid: 1 }), 'utf8');
      const freshInvalid = await evaluateLock(path, { staleAfterMs: STALE });
      expect(freshInvalid.state).toBe('live');
      expect(freshInvalid.reason).toBe('invalid-info-fresh');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('acquireLock 对死 PID 超过宽限的锁快速回收（2s 内可获取）', async () => {
    const dir = await makeDir();
    try {
      const path = lockPath(dir);
      await writeLock(
        path,
        { pid: 999999, hostname: hostname(), created_at: new Date().toISOString(), command: 'dead' },
        3_000,
      );
      const started = Date.now();
      const handle = await acquireLock({ path, command: 'takeover' });
      expect(handle.recovered).toBe(true);
      expect(Date.now() - started).toBeLessThan(2_000);
      expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({ command: 'takeover' });
      await handle.release();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('acquireLock 对活 PID 的旧锁（>10min）仍 MD_LOCK_BUSY', async () => {
    const dir = await makeDir();
    try {
      const path = lockPath(dir);
      await writeLock(path, info(), 11 * 60 * 1000);
      const error = await acquireLock({ path, command: 'blocked' }).catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: 'MD_LOCK_BUSY' });
      expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({ command: 'test' });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('ESRCH 重试与 doctor 同源判定', () => {
  it('ESRCH 前两次后存活 → live（不误回收）', async () => {
    const dir = await makeDir();
    try {
      const path = lockPath(dir);
      await writeLock(path, info(), 11 * 60 * 1000);
      let calls = 0;
      const spy = vi.spyOn(process, 'kill').mockImplementation(((_pid: number, _signal: number | string) => {
        calls += 1;
        if (calls <= 2) {
          const error = new Error('ESRCH') as NodeJS.ErrnoException;
          error.code = 'ESRCH';
          throw error;
        }
        return true;
      }) as typeof process.kill);
      try {
        const evaluation = await evaluateLock(path, { staleAfterMs: STALE });
        expect(evaluation.state).toBe('live');
        expect(calls).toBe(3);
      } finally {
        spy.mockRestore();
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('EPERM/EACCES 视为存活，即使锁龄超窗', async () => {
    const dir = await makeDir();
    try {
      const path = lockPath(dir);
      await writeLock(path, info(), 11 * 60 * 1000);
      for (const code of ['EPERM', 'EACCES']) {
        const spy = vi.spyOn(process, 'kill').mockImplementation((() => {
          const error = new Error(code) as NodeJS.ErrnoException;
          error.code = code;
          throw error;
        }) as typeof process.kill);
        try {
          const evaluation = await evaluateLock(path, { staleAfterMs: STALE });
          expect(evaluation.state).toBe('live');
        } finally {
          spy.mockRestore();
        }
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('doctor 与 evaluateLock 对同一锁判定一致（参数化）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-lock-doctor-'));
    const home = await mkdtemp(join(tmpdir(), 'mdesk-lock-home-'));
    const accountDir = join(root, 'workspaces', 'acc_a');
    const path = join(accountDir, '.lock');
    try {
      await (await import('node:fs/promises')).mkdir(accountDir, { recursive: true });
      const cases: Array<{ label: string; info: Record<string, unknown>; ageMs: number; stale: boolean }> = [
        { label: 'dead-aged', info: { pid: 999999, hostname: hostname(), created_at: new Date().toISOString(), command: 'x' }, ageMs: 3_000, stale: true },
        { label: 'dead-fresh', info: { pid: 999999, hostname: hostname(), created_at: new Date().toISOString(), command: 'x' }, ageMs: 0, stale: false },
        { label: 'alive-old', info: info(), ageMs: 11 * 60 * 1000, stale: false },
        { label: 'other-host-old', info: info({ hostname: 'other-host', pid: 4242 }), ageMs: 11 * 60 * 1000, stale: true },
        { label: 'other-host-fresh', info: info({ hostname: 'other-host', pid: 4242 }), ageMs: 30_000, stale: false },
      ];
      const workspace: DoctorWorkspace = {
        root,
        home,
        platform: 'linux',
        nodeVersion: process.version,
        env: {},
      };
      for (const testCase of cases) {
        await writeLock(path, testCase.info, testCase.ageMs);
        const evaluation = await evaluateLock(path, { staleAfterMs: STALE });
        const doctor = await runDoctor({
          root,
          home,
          platform: workspace.platform,
          nodeVersion: workspace.nodeVersion,
          env: {},
          offline: true,
        });
        const lockCheck = doctor.checks.find((check) => check.id === 'lock.stale');
        const doctorStale = lockCheck?.message.includes('陈旧锁') === true && lockCheck.message !== '无陈旧锁';
        expect(evaluation.state === 'stale', testCase.label).toBe(testCase.stale);
        expect(doctorStale, testCase.label).toBe(testCase.stale);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(home, { recursive: true, force: true });
    }
  });
});
