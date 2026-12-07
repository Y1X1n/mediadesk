import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));

function runCli(args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      MEDIADESK_OFFLINE: '1',
      MEDIADESK_SCRIPT_FIXTURE: '1',
      ...env,
    },
  });
}

describe('mdesk sheet script / select（S2-2 fixture）', () => {
  // 3 次子进程调用在 Windows CI 上接近 5s 默认上限，显式放宽到 30s。
  it('并行生成 3 版、JSON 单行、select 推进 2_scripted', { timeout: 30_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-script-cli-'));
    try {
      let result = runCli([
        'account',
        'init',
        '--id',
        'acc_script',
        '--mode',
        '1',
        '--role',
        '门店店主',
        '--audience',
        '同行',
        '--root',
        root,
        '--json',
      ]);
      expect(result.status).toBe(0);

      result = runCli([
        'sheet',
        'new',
        '--account',
        'acc_script',
        '--idea',
        '早上七点开门，三小时卖出 30 份。',
        '--goal',
        'traffic',
        '--root',
        root,
        '--json',
      ]);
      expect(result.status).toBe(0);
      const created = JSON.parse(result.stdout.trim()) as { data: { sheetId: string } };
      const sheetId = created.data.sheetId;
      const sheetPath = join(root, 'workspaces', 'acc_script', 'sheets', sheetId, 'sheet.json');
      const sheet = JSON.parse(await readFile(sheetPath, 'utf8')) as Record<string, unknown>;
      const step1 = sheet['step1_brief'] as Record<string, unknown>;
      step1['confirmed_at'] = '2026-01-02T03:04:05.000Z';
      sheet['updated_at'] = '2026-01-02T03:04:05.000Z';
      await writeFile(sheetPath, `${JSON.stringify(sheet)}\n`, 'utf8');

      result = runCli([
        'sheet',
        'script',
        '--account',
        'acc_script',
        '--sheet',
        sheetId,
        '--root',
        root,
        '--json',
      ]);
      expect(result.status).toBe(0);
      const lines = result.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      const generated = JSON.parse(lines[0]!) as {
        ok: boolean;
        data: {
          variants: Array<{ variantId: string; deaiPassed: boolean; markdownPath: string }>;
          failures: unknown[];
          engine: string;
          offline: boolean;
        };
      };
      expect(generated.ok).toBe(true);
      // 离线演示必须明确标注（fixture 引擎，未调用真实模型）。
      expect(generated.data).toMatchObject({ engine: 'fixture', offline: true });
      expect(generated.data.failures).toEqual([]);
      expect(generated.data.variants.map((variant) => variant.variantId)).toEqual([
        'v1',
        'v2',
        'v3',
      ]);
      for (const variant of generated.data.variants) {
        expect(variant.deaiPassed).toBe(true);
        await expect(readFile(join(root, variant.markdownPath), 'utf8')).resolves.toContain(
          '## CTA',
        );
      }
      const beforeSelect = JSON.parse(await readFile(sheetPath, 'utf8')) as { status: string };
      expect(beforeSelect.status).toBe('1_brief');

      result = runCli([
        'sheet',
        'select',
        '--sheet',
        sheetId,
        '--variant',
        'v1',
        '--root',
        root,
        '--json',
      ]);
      expect(result.status).toBe(0);
      const selected = JSON.parse(result.stdout.trim()) as {
        ok: boolean;
        data: { status: string; path: string; accountId: string };
      };
      expect(selected.ok).toBe(true);
      expect(selected.data).toMatchObject({
        accountId: 'acc_script',
        status: '2_scripted',
        path: `workspaces/acc_script/sheets/${sheetId}/script_final.md`,
      });
      const after = JSON.parse(await readFile(sheetPath, 'utf8')) as {
        status: string;
        step2_script: { selected_final: string; deai_passed: boolean };
        status_history: Array<{ to: string }>;
      };
      expect(after.status).toBe('2_scripted');
      expect(after.step2_script).toMatchObject({
        selected_final: 'script_final.md',
        deai_passed: true,
      });
      expect(after.status_history.at(-1)?.to).toBe('2_scripted');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});