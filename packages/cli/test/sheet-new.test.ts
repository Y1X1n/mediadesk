import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const ACCOUNT = 'acc_cli_sheet';

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-cli-sheet-'));
  await mkdir(join(root, 'templates', `${ACCOUNT}_master`), { recursive: true });
  return root;
}

function runCli(args: string[]) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    encoding: 'utf8',
    env: { ...process.env, MEDIADESK_OFFLINE: '1' },
  });
}

async function setup(root: string, accountId = ACCOUNT): Promise<void> {
  const result = runCli([
    'account',
    'init',
    '--id',
    accountId,
    '--mode',
    '1',
    '--root',
    root,
    '--json',
  ]);
  expect(result.status).toBe(0);
}

async function makeFramework(root: string): Promise<string> {
  await mkdir(join(root, 'public_pool', 'frameworks'), { recursive: true });
  await writeFile(join(root, 'public_pool', 'frameworks', 'conflict.md'), '# framework', 'utf8');
  return 'public_pool/frameworks/conflict.md';
}

async function writeCorpus(root: string, accountId: string, corpusId: string): Promise<void> {
  const dir = join(root, 'workspaces', accountId, 'corpus');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${corpusId}.txt`), 'body', 'utf8');
  await writeFile(
    join(dir, `${corpusId}.meta.json`),
    JSON.stringify({
      schema_version: 1,
      corpus_id: corpusId,
      account_id: accountId,
      added_at: '2026-01-01T00:00:00.000Z',
      source: 'manual',
      title: 'fixture',
      tags: [],
      sha256: 'a'.repeat(64),
      char_count: 4,
      text_file: `${corpusId}.txt`,
    }),
    'utf8',
  );
}

async function readSheet(root: string, accountId: string, sheetId: string) {
  return JSON.parse(
    await readFile(
      join(root, 'workspaces', accountId, 'sheets', sheetId, 'sheet.json'),
      'utf8',
    ),
  ) as Record<string, unknown>;
}

describe('mdesk sheet new 集成', () => {
  it('JSON 成功：单行、1_brief 初始字段、提示下一步', async () => {
    const root = await makeRoot();
    try {
      await setup(root);
      const result = runCli([
        'sheet',
        'new',
        '--account',
        ACCOUNT,
        '--idea',
        '  被裁当天反转  ',
        '--root',
        root,
        '--json',
      ]);
      expect(result.status).toBe(0);
      const lines = result.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      const envelope = JSON.parse(lines[0]!) as {
        ok: boolean;
        command: string;
        data: { sheetId: string; accountId: string; status: string; path: string };
        warnings: string[];
      };
      expect(envelope.ok).toBe(true);
      expect(envelope.command).toBe('sheet new');
      expect(envelope.data.sheetId).toMatch(/^\d{8}_\d{6}_[a-f0-9]{4}$/);
      expect(envelope.data.accountId).toBe(ACCOUNT);
      expect(envelope.data.status).toBe('1_brief');
      expect(envelope.data.path).toBe(
        `workspaces/${ACCOUNT}/sheets/${envelope.data.sheetId}`,
      );
      expect(JSON.stringify(envelope)).not.toContain(root);
      expect(envelope.warnings).toEqual([]);
      expect(result.stderr).toBe('');

      const sheet = await readSheet(root, ACCOUNT, envelope.data.sheetId);
      expect(sheet).toMatchObject({
        schema_version: 1,
        sheet_id: envelope.data.sheetId,
        account_id: ACCOUNT,
        status: '1_brief',
        step1_brief: {
          goal_type: null,
          core_story: '被裁当天反转',
          framework_ref: null,
          hit_corpus_ids: [],
          confirmed_at: null,
        },
      });
      expect(Array.isArray(sheet.status_history)).toBe(true);
      expect((sheet.status_history as unknown[]).length).toBe(1);

      const human = runCli([
        'sheet',
        'new',
        '--account',
        ACCOUNT,
        '--idea',
        '人类模式素材',
        '--root',
        root,
      ]);
      expect(human.status).toBe(0);
      expect(human.stdout).toContain('已创建制片单 ');
      expect(human.stdout).toContain('（1_brief）');
      expect(human.stdout).toContain('下一步：mdesk sheet script（S2）');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('goal/framework/corpus 组合写入，两账号各一张', async () => {
    const root = await makeRoot();
    try {
      await setup(root);
      await setup(root, 'acc_second');
      const framework = await makeFramework(root);
      await writeCorpus(root, ACCOUNT, 'c_aaaaaaaa');
      await writeCorpus(root, ACCOUNT, 'c_bbbbbbbb');

      const first = runCli([
        'sheet',
        'new',
        '--account',
        ACCOUNT,
        '--idea',
        '目标素材',
        '--goal',
        'persona',
        '--framework',
        framework,
        '--corpus',
        'c_aaaaaaaa',
        'c_bbbbbbbb',
        '--root',
        root,
        '--json',
      ]);
      expect(first.status).toBe(0);
      const envelope = JSON.parse(first.stdout.trim()) as {
        data: { sheetId: string; accountId: string };
      };
      const sheet = await readSheet(root, ACCOUNT, envelope.data.sheetId);
      expect(sheet.step1_brief).toMatchObject({
        goal_type: 'persona',
        core_story: '目标素材',
        framework_ref: framework,
        hit_corpus_ids: ['c_aaaaaaaa', 'c_bbbbbbbb'],
        confirmed_at: null,
      });

      const second = runCli([
        'sheet',
        'new',
        '--account',
        'acc_second',
        '--idea',
        '第二账号素材',
        '--root',
        root,
        '--json',
      ]);
      expect(second.status).toBe(0);
      const secondEnvelope = JSON.parse(second.stdout.trim()) as {
        data: { sheetId: string };
      };
      expect(secondEnvelope.data.sheetId).not.toBe(envelope.data.sheetId);
      expect(
        existsSync(
          join(root, 'workspaces', ACCOUNT, 'sheets', envelope.data.sheetId, 'sheet.json'),
        ),
      ).toBe(true);
      expect(
        existsSync(
          join(root, 'workspaces', 'acc_second', 'sheets', secondEnvelope.data.sheetId, 'sheet.json'),
        ),
      ).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  // 6 次子进程调用在 Windows CI 上接近 5s 默认上限，显式放宽到 30s。
  it('非法输入：idea/账号/framework/corpus', { timeout: 30_000 }, async () => {
    const root = await makeRoot();
    try {
      await setup(root);
      await makeFramework(root);
      await setup(root, 'acc_other');
      await writeCorpus(root, 'acc_other', 'c_cccccccc');

      const cases: [string[], number, string][] = [
        [['--account', ACCOUNT, '--idea', '   ', '--root', root, '--json'], 1, 'MD_SHEET_INVALID_IDEA'],
        [['--account', 'acc_missing', '--idea', 'x', '--root', root, '--json'], 1, 'MD_ACC_NOT_FOUND'],
        [
          ['--account', ACCOUNT, '--idea', 'x', '--framework', 'public_pool/frameworks/no.md', '--root', root, '--json'],
          1,
          'MD_SHEET_FRAMEWORK_NOT_FOUND',
        ],
        [
          ['--account', ACCOUNT, '--idea', 'x', '--corpus', 'c_cccccccc', '--root', root, '--json'],
          1,
          'MD_SHEET_CORPUS_NOT_FOUND',
        ],
      ];
      for (const [args, expectedStatus, expectedCode] of cases) {
        const result = runCli(['sheet', 'new', ...args]);
        expect(result.status).toBe(expectedStatus);
        const envelope = JSON.parse(result.stdout.trim()) as { error: { code: string } };
        expect(envelope.error.code).toBe(expectedCode);
        expect(result.stderr).toContain(expectedCode);
      }

      const missingAccount = runCli([
        'sheet',
        'new',
        '--idea',
        'x',
        '--root',
        root,
        '--json',
      ]);
      expect(missingAccount.status).toBe(2);
      const missingIdea = runCli([
        'sheet',
        'new',
        '--account',
        ACCOUNT,
        '--root',
        root,
        '--json',
      ]);
      expect(missingIdea.status).toBe(2);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('已有其他 sheet 目录时创建独立新 ID（预置目录不被修改）', async () => {
    const root = await makeRoot();
    try {
      await setup(root);
      const existing = '20260102_030405_aaaa';
      await mkdir(join(root, 'workspaces', ACCOUNT, 'sheets', existing));
      const result = runCli([
        'sheet',
        'new',
        '--account',
        ACCOUNT,
        '--idea',
        'x',
        '--root',
        root,
        '--json',
      ]);
      expect(result.status).toBe(0);
      const envelope = JSON.parse(result.stdout.trim()) as { data: { sheetId: string } };
      expect(envelope.data.sheetId).not.toBe(existing);
      expect(existsSync(join(root, 'workspaces', ACCOUNT, 'sheets', existing))).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});