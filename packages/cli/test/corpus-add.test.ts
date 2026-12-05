import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const ACCOUNT = 'acc_cli';

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-cli-corpus-'));
  await mkdir(join(root, 'templates', `${ACCOUNT}_master`), { recursive: true });
  return root;
}

function runCli(
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    encoding: 'utf8',
    env: { ...env, MEDIADESK_OFFLINE: '1' },
  });
}

function runCorpus(root: string, args: string[]) {
  return runCli(['corpus', 'add', '--account', ACCOUNT, '--root', root, '--json', ...args]);
}

async function setupAccount(root: string): Promise<void> {
  const result = runCli(['account', 'init', '--id', ACCOUNT, '--mode', '1', '--root', root, '--json']);
  expect(result.status).toBe(0);
}

async function readMeta(root: string, id: string) {
  return JSON.parse(
    await readFile(join(root, 'workspaces', ACCOUNT, 'corpus', `${id}.meta.json`), 'utf8'),
  ) as Record<string, unknown>;
}

describe('mdesk corpus add 集成', () => {
  it('文本入库：JSON 单行、相对路径、文件与元数据落盘', async () => {
    const root = await makeRoot();
    try {
      await setupAccount(root);
      const result = runCorpus(root, [
        '--text',
        '第一行：你好，世界。\r\n第二行',
        '--title',
        '集成语料',
        '--tags',
        '开场,反转',
        '--source',
        'chat_log',
      ]);
      expect(result.status).toBe(0);
      expect(result.stderr).toBe('');
      const lines = result.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      const envelope = JSON.parse(lines[0]!) as {
        ok: boolean;
        command: string;
        data: {
          corpusId: string;
          duplicate: boolean;
          title: string;
          charCount: number;
          textFile: string;
        };
        warnings: string[];
      };
      expect(envelope.ok).toBe(true);
      expect(envelope.command).toBe('corpus add');
      expect(envelope.data.corpusId).toMatch(/^c_[a-f0-9]{8}$/);
      expect(envelope.data.duplicate).toBe(false);
      expect(envelope.data.title).toBe('集成语料');
      expect(envelope.data.charCount).toBe(Array.from('第一行：你好，世界。\n第二行').length);
      expect(envelope.data.textFile).toBe(`${envelope.data.corpusId}.txt`);
      expect(envelope.warnings).toEqual([]);
      expect(result.stdout).not.toContain(root);

      const corpusDir = join(root, 'workspaces', ACCOUNT, 'corpus');
      expect(await readFile(join(corpusDir, envelope.data.textFile), 'utf8')).toBe(
        '第一行：你好，世界。\n第二行',
      );
      const meta = await readMeta(root, envelope.data.corpusId);
      expect(meta).toMatchObject({
        schema_version: 1,
        account_id: ACCOUNT,
        source: 'chat_log',
        title: '集成语料',
        tags: ['开场', '反转'],
        char_count: Array.from('第一行：你好，世界。\n第二行').length,
        text_file: envelope.data.textFile,
      });
      expect(JSON.stringify(meta)).not.toContain(root);
      expect(existsSync(join(corpusDir, '.lock'))).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('文件入库：BOM/CRLF 归一、original_filename=basename、不写绝对路径', async () => {
    const root = await makeRoot();
    const external = await mkdtemp(join(tmpdir(), 'mdesk-cli-corpus-file-'));
    try {
      await setupAccount(root);
      const sourcePath = join(external, 'sample.txt');
      await writeFile(sourcePath, '\uFEFF第一行标题\r\n第二行 😀\r\n', 'utf8');
      const result = runCorpus(root, ['--file', sourcePath]);
      expect(result.status).toBe(0);
      const envelope = JSON.parse(result.stdout.trim()) as {
        ok: boolean;
        data: { corpusId: string; title: string; textFile: string };
      };
      expect(envelope.ok).toBe(true);
      expect(envelope.data.title).toBe('第一行标题');
      expect(await readFile(join(root, 'workspaces', ACCOUNT, 'corpus', envelope.data.textFile), 'utf8')).toBe(
        '第一行标题\n第二行 😀\n',
      );
      const meta = await readMeta(root, envelope.data.corpusId);
      expect(meta.original_filename).toBe(basename(sourcePath));
      expect(JSON.stringify(meta)).not.toContain(external);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(external, { recursive: true, force: true });
    }
  });

  it('同文本重复入库：duplicate=true、warning=duplicate、不改写文件', async () => {
    const root = await makeRoot();
    try {
      await setupAccount(root);
      const first = runCorpus(root, ['--text', '重复语料', '--title', '第一次']);
      expect(first.status).toBe(0);
      const firstEnvelope = JSON.parse(first.stdout.trim()) as { data: { corpusId: string } };
      const txtPath = join(root, 'workspaces', ACCOUNT, 'corpus', `${firstEnvelope.data.corpusId}.txt`);
      const txt = await readFile(txtPath, 'utf8');
      const meta = await readFile(
        join(root, 'workspaces', ACCOUNT, 'corpus', `${firstEnvelope.data.corpusId}.meta.json`),
        'utf8',
      );

      const second = runCorpus(root, ['--text', '重复语料', '--title', '第二次']);
      expect(second.status).toBe(0);
      const envelope = JSON.parse(second.stdout.trim()) as {
        data: { corpusId: string; duplicate: boolean; title: string };
        warnings: string[];
      };
      expect(envelope.data.duplicate).toBe(true);
      expect(envelope.data.corpusId).toBe(firstEnvelope.data.corpusId);
      expect(envelope.data.title).toBe('第一次');
      expect(envelope.warnings).toContain('duplicate');
      expect(second.stderr).toContain('duplicate');
      expect(await readFile(txtPath, 'utf8')).toBe(txt);
      expect(
        await readFile(
          join(root, 'workspaces', ACCOUNT, 'corpus', `${firstEnvelope.data.corpusId}.meta.json`),
          'utf8',
        ),
      ).toBe(meta);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('互斥/缺参：同用或缺一退出 2；非法 ID 退出 1', async () => {
    const root = await makeRoot();
    const external = await mkdtemp(join(tmpdir(), 'mdesk-cli-corpus-bad-'));
    try {
      await setupAccount(root);
      const file = join(external, 'a.txt');
      await writeFile(file, 'x', 'utf8');
      const both = runCorpus(root, ['--file', file, '--text', 'x']);
      expect(both.status).toBe(2);
      const none = runCorpus(root, []);
      expect(none.status).toBe(2);

      const invalidId = runCli([
        'corpus',
        'add',
        '--account',
        '../bad',
        '--text',
        'x',
        '--root',
        root,
        '--json',
      ]);
      expect(invalidId.status).toBe(1);
      expect(JSON.parse(invalidId.stdout.trim()).error.code).toBe('MD_ACC_INVALID_ID');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(external, { recursive: true, force: true });
    }
  });

  it('账号不存在退出 1；非法 UTF-8 退出 1', async () => {
    const root = await makeRoot();
    const external = await mkdtemp(join(tmpdir(), 'mdesk-cli-corpus-enc-'));
    try {
      const missingAccount = runCorpus(root, ['--text', 'x']);
      expect(missingAccount.status).toBe(1);
      expect(JSON.parse(missingAccount.stdout.trim()).error.code).toBe('MD_ACC_NOT_FOUND');

      await setupAccount(root);
      const invalid = join(external, 'invalid.txt');
      await writeFile(invalid, Buffer.from([0xc3, 0x28]));
      const result = runCorpus(root, ['--file', invalid]);
      expect(result.status).toBe(1);
      expect(JSON.parse(result.stdout.trim()).error.code).toBe('MD_CORPUS_ENCODING');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(external, { recursive: true, force: true });
    }
  });

  it('人类模式输出固定成功文案', async () => {
    const root = await makeRoot();
    try {
      await setupAccount(root);
      const result = runCli(['corpus', 'add', '--account', ACCOUNT, '--text', '人类模式', '--root', root]);
      expect(result.status).toBe(0);
      expect(result.stdout.trim()).toMatch(/^已入库语料 c_[a-f0-9]{8}$/);
      expect(result.stderr).toBe('');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});