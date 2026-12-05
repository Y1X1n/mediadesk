import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const ACCOUNT = 'acc_rewrite';
const SHEET = '20260101_120000_abcd';

function runCli(args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      MEDIADESK_OFFLINE: '1',
      MEDIADESK_REWRITE_FIXTURE: '1',
      ...env,
    },
  });
}

async function seed(root: string): Promise<string> {
  const accountDir = join(root, 'workspaces', ACCOUNT);
  const sheetDir = join(accountDir, 'sheets', SHEET);
  const { mkdir } = await import('node:fs/promises');
  await mkdir(sheetDir, { recursive: true });
  await writeFile(
    join(accountDir, 'handbook.json'),
    JSON.stringify({
      schema_version: 1,
      account_id: ACCOUNT,
      mode: 1,
      persona: { role: '店主', target_audience: '本地顾客' },
      editing_rules: { master_template: 'templates/master' },
    }),
    'utf8',
  );
  await writeFile(
    join(sheetDir, 'sheet.json'),
    JSON.stringify({
      schema_version: 1,
      sheet_id: SHEET,
      account_id: ACCOUNT,
      status: '1_brief',
      created_at: '2026-01-01T12:00:00.000Z',
      updated_at: '2026-01-01T12:00:00.000Z',
      status_history: [{ from: null, to: '1_brief', at: '2026-01-01T12:00:00.000Z' }],
      step1_brief: {
        goal_type: 'traffic',
        core_story: '早上七点开门，三小时卖出三十份。',
        confirmed_at: '2026-01-01T12:00:00.000Z',
      },
    }),
    'utf8',
  );
  return sheetDir;
}

describe('mdesk sheet rewrite（V22-RWD1 fixture）', () => {
  it('生成六点/3 版/过检/评分/标题；定稿写 script_final', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-rewrite-cli-'));
    try {
      const sheetDir = await seed(root);
      const generated = runCli([
        'sheet',
        'rewrite',
        '--account',
        ACCOUNT,
        '--sheet',
        SHEET,
        '--root',
        root,
        '--json',
      ]);
      expect(generated.status, generated.stderr).toBe(0);
      const lines = generated.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      const payload = JSON.parse(lines[0]!) as {
        ok: boolean;
        data: {
          reportPath: string;
          variants: Array<{ style: string; styleLabel: string }>;
          review: { passed: boolean; disclaimer: string };
          score: { total: number; items: unknown[] };
          titles: unknown[];
          topics: unknown[];
        };
      };
      expect(payload.ok).toBe(true);
      expect(payload.data.variants).toHaveLength(3);
      expect(payload.data.variants.map((variant) => variant.style)).toEqual([
        'oral',
        'insight',
        'story',
      ]);
      expect(payload.data.review.disclaimer).toContain('不替代平台审核');
      expect(payload.data.score.items).toHaveLength(4);
      expect(payload.data.titles.length).toBeGreaterThan(0);
      expect(payload.data.topics.length).toBeGreaterThan(0);
      const report = JSON.parse(
        await readFile(join(sheetDir, 'rewrite_report.json'), 'utf8'),
      ) as {
        variants: unknown[];
        review: { passed: boolean };
        score: { total: number };
      };
      expect(report.variants).toHaveLength(3);

      const finalized = runCli([
        'sheet',
        'rewrite',
        '--account',
        ACCOUNT,
        '--sheet',
        SHEET,
        '--style',
        'oral',
        '--finalize',
        '--root',
        root,
        '--json',
      ]);
      expect(finalized.status, finalized.stderr).toBe(0);
      const finalPayload = JSON.parse(finalized.stdout.trim()) as {
        ok: boolean;
        data: { title: string; scriptFinalPath: string };
      };
      expect(finalPayload.ok).toBe(true);
      expect(finalPayload.data.title.length).toBeGreaterThan(0);
      const script = await readFile(join(sheetDir, 'script_final.md'), 'utf8');
      expect(script).toContain('## 钩子');
      const sheet = JSON.parse(await readFile(join(sheetDir, 'sheet.json'), 'utf8')) as {
        step2_script: { selected_final: string; variants_generated: string[] };
      };
      expect(sheet.step2_script.selected_final).toBe('script_final.md');
      expect(sheet.step2_script.variants_generated).toHaveLength(3);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('缺 --sheet 用法错误 2；定稿缺 --style 拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-rewrite-cli-'));
    try {
      await seed(root);
      const missing = runCli(['sheet', 'rewrite', '--account', ACCOUNT, '--root', root, '--json']);
      expect(missing.status).toBe(2);
      const noStyle = runCli([
        'sheet',
        'rewrite',
        '--account',
        ACCOUNT,
        '--sheet',
        SHEET,
        '--finalize',
        '--root',
        root,
        '--json',
      ]);
      expect(noStyle.status).not.toBe(0);
      const payload = JSON.parse(noStyle.stdout.trim()) as { ok: boolean; error: { code: string } };
      expect(payload.ok).toBe(false);
      expect(payload.error.code).toBe('MD_REWRITE_INVALID');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
