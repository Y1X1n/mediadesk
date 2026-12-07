import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const ACCOUNT = 'acc_dec';
const SHEET = '20260101_120000_abcd';

function runCli(args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    encoding: 'utf8',
    env: { ...process.env, MEDIADESK_OFFLINE: '1', MEDIADESK_DECONSTRUCT_FIXTURE: '1', ...env },
  });
}

async function seed(root: string): Promise<string> {
  const accountDir = join(root, 'workspaces', ACCOUNT);
  const sheetDir = join(accountDir, 'sheets', SHEET);
  await mkdir(sheetDir, { recursive: true });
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
    join(sheetDir, 'sheet.json'),
    JSON.stringify({
      schema_version: 1,
      sheet_id: SHEET,
      account_id: ACCOUNT,
      status: '3_prepped',
      created_at: '2026-01-01T12:00:00.000Z',
      updated_at: '2026-01-01T12:00:00.000Z',
      status_history: [{ from: null, to: '3_prepped', at: '2026-01-01T12:00:00.000Z' }],
      step1_brief: { core_story: '素材' },
      step4_asr: { asr_segments_file: 'asr.json' },
    }),
    'utf8',
  );
  await writeFile(
    join(sheetDir, 'asr.json'),
    JSON.stringify({
      schema_version: 2,
      sheet_id: SHEET,
      account_id: ACCOUNT,
      duration_ms: 6000,
      segments: [
        { start_ms: 0, end_ms: 2000, text: '三小时卖出三十份。' },
        { start_ms: 2000, end_ms: 4000, text: '后厨人手不够。' },
        { start_ms: 4000, end_ms: 6000, text: '把备料拆成三段，关注我。' },
      ],
    }),
    'utf8',
  );
  return sheetDir;
}

describe('mdesk sheet deconstruct（V22-DEC1 fixture）', () => {
  it('生成报告、JSON 单行、--show 可读；评论痛点来自授权评论', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-deconstruct-cli-'));
    try {
      const sheetDir = await seed(root);
      const comments = JSON.stringify([
        { id: 'c1', text: '求备料清单', source: 'user_export', authorized: true },
      ]);
      const result = runCli([
        'sheet', 'deconstruct', '--account', ACCOUNT, '--sheet', SHEET,
        '--comments', comments, '--root', root, '--json',
      ]);
      expect(result.status, result.stderr).toBe(0);
      const lines = result.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      const payload = JSON.parse(lines[0]!) as {
        ok: boolean;
        data: { segments: number; commentsUsed: number; painPoints: Array<{ text: string }>; structure: unknown[] };
      };
      expect(payload.ok).toBe(true);
      expect(payload.data.segments).toBe(3);
      expect(payload.data.commentsUsed).toBe(1);
      expect(payload.data.painPoints[0]?.text).toBe('求备料清单');
      expect(payload.data.structure.length).toBeGreaterThan(0);
      const report = JSON.parse(await readFile(join(sheetDir, 'deconstruct_report.json'), 'utf8')) as {
        account_id: string;
      };
      expect(report.account_id).toBe(ACCOUNT);

      const shown = runCli([
        'sheet', 'deconstruct', '--account', ACCOUNT, '--sheet', SHEET, '--show', '--root', root, '--json',
      ]);
      expect(shown.status, shown.stderr).toBe(0);
      expect(JSON.parse(shown.stdout.trim())).toMatchObject({ ok: true, data: { sheet_id: SHEET } });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('human 摘要标注时间轴：精确；estimated 输入标注估算', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-deconstruct-cli-'));
    try {
      const sheetDir = await seed(root);
      const exact = runCli([
        'sheet', 'deconstruct', '--account', ACCOUNT, '--sheet', SHEET, '--root', root,
      ]);
      expect(exact.status, exact.stderr).toBe(0);
      expect(exact.stdout).toContain('时间轴：精确');

      await writeFile(
        join(sheetDir, 'asr.json'),
        JSON.stringify({
          schema_version: 3,
          sheet_id: SHEET,
          account_id: ACCOUNT,
          duration_ms: 6000,
          timing_mode: 'estimated',
          timing_source: 'deepseek-asr/char-weight-v1',
          segments: [
            { start_ms: 0, end_ms: 2000, text: '三小时卖出三十份。', timing: 'estimated' },
            { start_ms: 2000, end_ms: 4000, text: '后厨人手不够。', timing: 'estimated' },
            { start_ms: 4000, end_ms: 6000, text: '把备料拆成三段，关注我。', timing: 'estimated' },
          ],
        }),
        'utf8',
      );
      // 覆盖已有报告：删除旧报告触发重算。
      await rm(join(sheetDir, 'deconstruct_report.json'), { force: true });
      const estimated = runCli([
        'sheet', 'deconstruct', '--account', ACCOUNT, '--sheet', SHEET, '--root', root, '--json',
      ]);
      expect(estimated.status, estimated.stderr).toBe(0);
      const payload = JSON.parse(estimated.stdout.trim()) as {
        data: { timingMode: string; structure: Array<{ estimated?: boolean }> };
      };
      expect(payload.data.timingMode).toBe('estimated');
      expect(payload.data.structure.every((node) => node.estimated === true)).toBe(true);

      const shown = runCli([
        'sheet', 'deconstruct', '--account', ACCOUNT, '--sheet', SHEET, '--show', '--root', root,
      ]);
      expect(shown.status, shown.stderr).toBe(0);
      expect(shown.stdout).toContain('时间轴：估算');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('链接仅拒绝抓取；缺 --sheet 用法错误；缺报告 --show 稳定码', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-deconstruct-cli-'));
    try {
      await seed(root);
      const url = runCli([
        'sheet', 'deconstruct', '--account', ACCOUNT, '--sheet', SHEET,
        '--url', 'https://example.com/video', '--root', root, '--json',
      ]);
      expect(url.status).not.toBe(0);
      expect(JSON.parse(url.stdout.trim())).toMatchObject({
        ok: false,
        error: { code: 'MD_DECONSTRUCT_SOURCE_UNAVAILABLE' },
      });

      const missing = runCli(['sheet', 'deconstruct', '--account', ACCOUNT, '--root', root, '--json']);
      expect(missing.status).toBe(2);

      const showMissing = runCli([
        'sheet', 'deconstruct', '--account', ACCOUNT, '--sheet', SHEET, '--show', '--root', root, '--json',
      ]);
      expect(showMissing.status).not.toBe(0);
      expect(JSON.parse(showMissing.stdout.trim())).toMatchObject({
        ok: false,
        error: { code: 'MD_DECONSTRUCT_REPORT_INVALID' },
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
