import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const ACCOUNT = 'acc_f06_cli';
const SHEET = '20260503_000000_abcd';

function runCli(args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    encoding: 'utf8',
    env: { ...process.env, MEDIADESK_OFFLINE: '1', ...env },
  });
}

async function seedAccount(root: string): Promise<void> {
  const accountDir = join(root, 'workspaces', ACCOUNT);
  await mkdir(join(accountDir, 'sheets', SHEET), { recursive: true });
  await writeFile(
    join(accountDir, 'handbook.json'),
    JSON.stringify({
      schema_version: 1,
      account_id: ACCOUNT,
      mode: 1,
      persona: { role: '店主', target_audience: '顾客' },
      editing_rules: { master_template: 'templates/master' },
    }),
    'utf8',
  );
  await writeFile(
    join(accountDir, 'sheets', SHEET, 'sheet.json'),
    JSON.stringify({
      schema_version: 1,
      sheet_id: SHEET,
      account_id: ACCOUNT,
      status: '1_brief',
      created_at: '2026-05-03T00:00:00.000Z',
      updated_at: '2026-05-03T00:00:00.000Z',
      step1_brief: { core_story: '素材', confirmed_at: '2026-05-03T00:00:00.000Z' },
    }),
    'utf8',
  );
}

async function writeFileJson(root: string, name: string, value: unknown): Promise<string> {
  const path = join(root, name);
  await writeFile(path, JSON.stringify(value), 'utf8');
  return path;
}

describe('mdesk script version（F06）', () => {
  it('记录模型初稿/人工稿、列表三态、迟到丢弃、事实改动拒绝与提词稿', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-f06-cli-'));
    try {
      await seedAccount(root);
      const modelMd = join(root, 'model.md');
      await writeFile(modelMd, '# 标题\n\n今天卖了 30 份。', 'utf8');
      const facts = await writeFileJson(root, 'facts.json', ['今天卖了 30 份']);

      const model = runCli([
        'script', 'version', '--account', ACCOUNT, '--sheet', SHEET,
        '--record', '--origin', 'model', '--file', modelMd, '--facts', facts,
        '--root', root, '--json',
      ]);
      expect(model.status, model.stderr).toBe(0);
      const modelPayload = JSON.parse(model.stdout.trim()) as {
        data: { dropped: boolean; revision: number; version: { version_id: string } };
      };
      expect(modelPayload.data.dropped).toBe(false);
      expect(modelPayload.data.revision).toBe(1);

      // 人工稿改动数字 → 记录成功并提示 factChanges。
      const humanMd = join(root, 'human.md');
      await writeFile(humanMd, '# 标题\n\n今天卖了 20 份。', 'utf8');
      const human = runCli([
        'script', 'version', '--account', ACCOUNT, '--sheet', SHEET,
        '--record', '--origin', 'human', '--file', humanMd, '--facts', facts,
        '--root', root, '--json',
      ]);
      expect(human.status, human.stderr).toBe(0);
      const humanPayload = JSON.parse(human.stdout.trim()) as {
        data: { revision: number; version: { version_id: string }; factChanges: Array<{ missing_numbers: string[] }> };
      };
      expect(humanPayload.data.revision).toBe(2);
      expect(humanPayload.data.factChanges[0]?.missing_numbers).toEqual(['30']);

      // 迟到模型结果（expected-revision=0，人工 revision=2 更高）→ 丢弃。
      const late = runCli([
        'script', 'version', '--account', ACCOUNT, '--sheet', SHEET,
        '--record', '--origin', 'model', '--file', modelMd, '--expected-revision', '0',
        '--root', root, '--json',
      ]);
      expect(late.status, late.stderr).toBe(0);
      expect(JSON.parse(late.stdout.trim())).toMatchObject({ data: { dropped: true, revision: 2 } });

      // 选定改动事实的人工稿：未确认 → 拒绝；--confirm-facts → 放行。
      const blocked = runCli([
        'script', 'version', '--account', ACCOUNT, '--sheet', SHEET,
        '--select', humanPayload.data.version.version_id, '--root', root, '--json',
      ]);
      expect(blocked.status).not.toBe(0);
      expect(JSON.parse(blocked.stdout.trim())).toMatchObject({
        ok: false,
        error: { code: 'MD_SCRIPT_FACT_REVIEW_REQUIRED' },
      });

      const confirmed = runCli([
        'script', 'version', '--account', ACCOUNT, '--sheet', SHEET,
        '--select', humanPayload.data.version.version_id, '--confirm-facts', '--root', root, '--json',
      ]);
      expect(confirmed.status, confirmed.stderr).toBe(0);
      expect(JSON.parse(confirmed.stdout.trim())).toMatchObject({
        ok: true,
        data: { version: { finalized: true } },
      });

      // 列表与提词稿。
      const listed = runCli([
        'script', 'version', '--account', ACCOUNT, '--sheet', SHEET, '--list', '--root', root, '--json',
      ]);
      expect(listed.status, listed.stderr).toBe(0);
      const listPayload = JSON.parse(listed.stdout.trim()) as {
        data: { finalized: boolean; versions: Array<{ origin: string }> };
      };
      expect(listPayload.data.finalized).toBe(true);
      expect(listPayload.data.versions.map((v) => v.origin)).toEqual(['model', 'human']);

      const prompt = runCli([
        'script', 'version', '--account', ACCOUNT, '--sheet', SHEET,
        '--teleprompter', humanPayload.data.version.version_id, '--root', root, '--json',
      ]);
      expect(prompt.status, prompt.stderr).toBe(0);
      expect(JSON.parse(prompt.stdout.trim())).toMatchObject({
        data: { text: '标题\n今天卖了 20 份。' },
      });

      // 版本正文已落盘。
      const index = JSON.parse(
        await readFile(join(root, 'workspaces', ACCOUNT, 'sheets', SHEET, 'script_versions', 'index.json'), 'utf8'),
      ) as { versions: Array<{ content_ref: string }> };
      expect(index.versions).toHaveLength(2);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('用法错误：缺 --origin/--file；非法 origin；缺 account/sheet', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-f06-cli-'));
    try {
      await seedAccount(root);
      const md = join(root, 'm.md');
      await writeFile(md, '正文', 'utf8');
      const noOrigin = runCli([
        'script', 'version', '--account', ACCOUNT, '--sheet', SHEET, '--record', '--file', md, '--root', root, '--json',
      ]);
      expect(noOrigin.status).not.toBe(0);
      expect(JSON.parse(noOrigin.stdout.trim())).toMatchObject({ error: { code: 'MD_USAGE' } });

      const noFile = runCli([
        'script', 'version', '--account', ACCOUNT, '--sheet', SHEET, '--record', '--origin', 'human', '--root', root, '--json',
      ]);
      expect(noFile.status).not.toBe(0);
      expect(JSON.parse(noFile.stdout.trim())).toMatchObject({ error: { code: 'MD_USAGE' } });

      const missing = runCli(['script', 'version', '--root', root, '--json']);
      expect(missing.status).toBe(2);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});
