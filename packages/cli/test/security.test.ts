import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const SECRET_FIXTURES = fileURLToPath(new URL('./fixtures/secrets', import.meta.url));
const HOME = homedir();

function runCli(args: string[], root: string) {
  return spawnSync(process.execPath, [MAIN, ...args, '--root', root], {
    encoding: 'utf8',
    env: {
      ...process.env,
      MEDIADESK_OFFLINE: '1',
      MEDIADESK_COMMAND_DIR: SECRET_FIXTURES,
    },
  });
}

function expectNoSecrets(text: string, root: string): void {
  expect(text).not.toContain('sk-supersecretvalue1234567890');
  expect(text).not.toContain('plain-token-value');
  expect(text).not.toContain('Bearer abc');
  expect(text).not.toContain('secretmaterial');
  expect(text).not.toContain(HOME);
  expect(text).not.toContain(root);
}

describe('CLI 输出脱敏', () => {
  it('成功 data/human/warnings 在 JSON 与人类模式均脱敏', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-redact-'));
    try {
      const json = runCli(['secret', 'success', '--json'], root);
      expect(json.status).toBe(0);
      const lines = json.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      expectNoSecrets(json.stdout, root);
      expectNoSecrets(json.stderr, root);
      const envelope = JSON.parse(lines[0]!) as {
        ok: boolean;
        data: Record<string, unknown>;
      };
      expect(envelope.ok).toBe(true);
      expect(envelope.data.root).toBe('<root>');
      expect(envelope.data.api_key).toBe('[REDACTED]');
      expect(envelope.data.token).toBe('[REDACTED]');
      expect(envelope.data.header).toBe('Bearer ***');
      expect(envelope.data.privateKey).toBe('[REDACTED_PRIVATE_KEY]');
      expect(envelope.data.absolute).toBe('<path>');

      const human = runCli(['secret', 'success'], root);
      expect(human.status).toBe(0);
      expect(human.stdout).toContain('人类输出');
      expect(human.stdout).toContain('<root>');
      expectNoSecrets(human.stdout, root);
      expectNoSecrets(human.stderr, root);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('未知命令名含密钥或家目录时 envelope 与 stderr 均脱敏', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-redact-'));
    try {
      const secretName = 'sk-supersecretvalue1234567890';
      const json = runCli([secretName, '--json'], root);
      expect(json.status).toBe(2);
      const lines = json.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      expectNoSecrets(json.stdout, root);
      expectNoSecrets(json.stderr, root);
      expect(json.stderr).not.toContain('error:');
      const envelope = JSON.parse(lines[0]!) as {
        ok: boolean;
        command: string;
        error: { code: string };
      };
      expect(envelope.ok).toBe(false);
      expect(envelope.command).toBe('sk-***');
      expect(envelope.error.code).toBe('MD_USAGE');

      const homeCommand = join(HOME, 'private-command');
      const home = runCli([homeCommand, '--json'], root);
      expect(home.status).toBe(2);
      expectNoSecrets(home.stdout, root);
      expectNoSecrets(home.stderr, root);
      expect(home.stderr).not.toContain('error:');
      const homeEnvelope = JSON.parse(home.stdout.trim()) as {
        command: string;
        error: { code: string };
      };
      expect(homeEnvelope.command).not.toContain(HOME);
      expect(homeEnvelope.command).toContain('~');
      expect(homeEnvelope.error.code).toBe('MD_USAGE');

      const human = runCli([secretName], root);
      expect(human.status).toBe(2);
      expectNoSecrets(human.stdout, root);
      expectNoSecrets(human.stderr, root);
      expect(human.stderr).not.toContain('error:');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('错误 message/details/remediation 在 JSON 与 stderr 均脱敏且可读', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-redact-'));
    try {
      const json = runCli(['secret', 'fail', '--json'], root);
      expect(json.status).toBe(1);
      const lines = json.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      expectNoSecrets(json.stdout, root);
      expectNoSecrets(json.stderr, root);
      const envelope = JSON.parse(lines[0]!) as {
        ok: boolean;
        error: {
          code: string;
          message: string;
          remediation: string;
          details: Record<string, unknown>;
        };
      };
      expect(envelope.ok).toBe(false);
      expect(envelope.error.code).toBe('MD_SCHEMA_INVALID');
      expect(envelope.error.message).toContain('failed for');
      expect(envelope.error.message).toContain('sk-***');
      expect(envelope.error.details.token).toBe('[REDACTED]');
      expect(envelope.error.details.root).toBe('<root>');
      expect(envelope.error.details.privateKey).toBe('[REDACTED_PRIVATE_KEY]');

      const human = runCli(['secret', 'fail', '--verbose'], root);
      expect(human.status).toBe(1);
      expect(human.stderr).toContain('MD_SCHEMA_INVALID');
      expect(human.stderr).toContain('sk-***');
      expectNoSecrets(human.stderr, root);
      expectNoSecrets(human.stdout, root);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});