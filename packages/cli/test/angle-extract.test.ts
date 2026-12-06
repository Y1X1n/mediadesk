import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const ACCOUNT = 'acc_angle';
const SHEET = '20260102_120000_abcd';

function runCli(args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    encoding: 'utf8',
    env: { ...process.env, MEDIADESK_OFFLINE: '1', ...env },
  });
}

async function seed(root: string, accountId = ACCOUNT): Promise<string> {
  const accountDir = join(root, 'workspaces', accountId);
  const sheetDir = join(accountDir, 'sheets', SHEET);
  await mkdir(sheetDir, { recursive: true });
  await writeFile(
    join(accountDir, 'handbook.json'),
    JSON.stringify({
      schema_version: 1,
      account_id: accountId,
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
      account_id: accountId,
      status: '3_prepped',
      created_at: '2026-01-02T12:00:00.000Z',
      updated_at: '2026-01-02T12:00:00.000Z',
      status_history: [{ from: null, to: '3_prepped', at: '2026-01-02T12:00:00.000Z' }],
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
      account_id: accountId,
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

const HEADER =
  'source,source_item_id,canonical_url,author,title,published_at,observed_at,followers,likes,saves,plays,license,usage_scope';

function row(sourceItemId: string, title: string): string {
  return [
    'user_import',
    sourceItemId,
    `https://example.com/${sourceItemId}`,
    '小王',
    title,
    '2026-01-01T00:00:00.000Z',
    '2026-01-02T00:00:00.000Z',
    '1000',
    '120',
    '30',
    '5000',
    'user_authorized',
    'internal_reference',
  ].join(',');
}

async function importReference(root: string, accountId = ACCOUNT): Promise<string> {
  const file = join(root, 'refs.csv');
  await writeFile(file, `${HEADER}\n${row('v1', '标题 A')}\n`, 'utf8');
  const result = runCli(['radar', 'import', '--account', accountId, '--file', file, '--root', root, '--json']);
  expect(result.status, result.stderr).toBe(0);
  const items = await readdir(join(root, 'public_pool', 'radar', 'references', 'items'));
  expect(items).toHaveLength(1);
  return (items[0] as string).replace(/\.json$/, '');
}

describe('mdesk angle extract（F02）', () => {
  it('从拆解报告提取多角度（JSON 单行、定位落在段落内）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-angle-cli-'));
    try {
      await seed(root);
      const referenceId = await importReference(root);
      const decon = runCli([
        'sheet', 'deconstruct', '--account', ACCOUNT, '--sheet', SHEET, '--root', root, '--json',
      ]);
      expect(decon.status, decon.stderr).toBe(0);

      const result = runCli([
        'angle', 'extract', '--account', ACCOUNT, '--reference', referenceId,
        '--from-sheet', SHEET, '--root', root, '--json',
      ]);
      expect(result.status, result.stderr).toBe(0);
      const lines = result.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      const payload = JSON.parse(lines[0]!) as {
        ok: boolean;
        data: {
          referenceId: string;
          candidates: Array<{ locator: { kind: string; start_ms: number; end_ms: number } }>;
          dropped: unknown[];
          saved: string[];
        };
      };
      expect(payload.ok).toBe(true);
      expect(payload.data.referenceId).toBe(referenceId);
      expect(payload.data.candidates.length).toBeGreaterThanOrEqual(2);
      expect(payload.data.dropped).toEqual([]);
      expect(payload.data.saved).toEqual([]);
      for (const candidate of payload.data.candidates) {
        expect(candidate.locator.kind).toBe('time');
        expect(candidate.locator.end_ms).toBeLessThanOrEqual(6000);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('--save 保存角度（落盘到账号目录）；缺少来源段落/参考不存在时拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-angle-cli-'));
    try {
      await seed(root);
      const referenceId = await importReference(root);
      runCli(['sheet', 'deconstruct', '--account', ACCOUNT, '--sheet', SHEET, '--root', root, '--json']);

      const saved = runCli([
        'angle', 'extract', '--account', ACCOUNT, '--reference', referenceId,
        '--from-sheet', SHEET, '--save', '--root', root, '--json',
      ]);
      expect(saved.status, saved.stderr).toBe(0);
      const savedPayload = JSON.parse(saved.stdout.trim()) as {
        data: { candidates: unknown[]; saved: string[] };
      };
      expect(savedPayload.data.saved.length).toBe(savedPayload.data.candidates.length);
      expect(savedPayload.data.saved.every((id) => /^ang_[a-f0-9]{8}$/.test(id))).toBe(true);
      const angleFiles = await readdir(join(root, 'public_pool', 'director', 'angles', ACCOUNT));
      expect(angleFiles.length).toBe(savedPayload.data.saved.length);

      // 无 --from-sheet / --segments：拒绝（不伪造时间轴）。
      const noSource = runCli([
        'angle', 'extract', '--account', ACCOUNT, '--reference', referenceId, '--root', root, '--json',
      ]);
      expect(noSource.status).not.toBe(0);
      expect(JSON.parse(noSource.stdout.trim())).toMatchObject({
        ok: false,
        error: { code: 'MD_DIRECTOR_INVALID' },
      });

      // 参考不存在：稳定错误码。
      const missingRef = runCli([
        'angle', 'extract', '--account', ACCOUNT, '--reference', 'ref_00000000',
        '--from-sheet', SHEET, '--root', root, '--json',
      ]);
      expect(missingRef.status).not.toBe(0);
      expect(JSON.parse(missingRef.stdout.trim())).toMatchObject({
        ok: false,
        error: { code: 'MD_DIRECTOR_NOT_FOUND' },
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('跨账号隔离：账号 B 无法用账号 A 的参考作品提取角度', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-angle-cli-'));
    try {
      await seed(root);
      const referenceId = await importReference(root);
      const other = runCli([
        'angle', 'extract', '--account', 'acc_other', '--reference', referenceId,
        '--from-sheet', SHEET, '--root', root, '--json',
      ]);
      expect(other.status).not.toBe(0);
      expect(JSON.parse(other.stdout.trim())).toMatchObject({
        ok: false,
        error: { code: 'MD_DIRECTOR_NOT_FOUND' },
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});
