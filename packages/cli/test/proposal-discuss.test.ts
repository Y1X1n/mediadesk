import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const ACCOUNT = 'acc_discuss';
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
  return (items[0] as string).replace(/\.json$/, '');
}

/** 走 angle extract --save 得到已保存角度 ID，供 discuss 使用。 */
async function saveAngle(root: string, referenceId: string): Promise<string> {
  runCli(['sheet', 'deconstruct', '--account', ACCOUNT, '--sheet', SHEET, '--root', root, '--json']);
  const saved = runCli([
    'angle', 'extract', '--account', ACCOUNT, '--reference', referenceId,
    '--from-sheet', SHEET, '--save', '--root', root, '--json',
  ]);
  expect(saved.status, saved.stderr).toBe(0);
  const payload = JSON.parse(saved.stdout.trim()) as { data: { saved: string[] } };
  return payload.data.saved[0] as string;
}

describe('mdesk proposal discuss（B1）', () => {
  it('fixture 讨论：生成候选题、核查结论、落盘提案（供 decide/adopt）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-discuss-cli-'));
    try {
      await seed(root);
      const referenceId = await importReference(root);
      const angleId = await saveAngle(root, referenceId);

      // 参考转写段落（fixture 引擎需要段落才能提案）。
      const segmentsFile = join(root, 'segments.json');
      await writeFile(
        segmentsFile,
        JSON.stringify([
          {
            referenceId,
            segments: [
              { start_ms: 0, end_ms: 2000, text: '三小时卖出三十份。' },
              { start_ms: 2000, end_ms: 4000, text: '后厨人手不够。' },
            ],
          },
        ]),
        'utf8',
      );

      const result = runCli([
        'proposal', 'discuss',
        '--account', ACCOUNT,
        '--goal', 'conversion',
        '--angles', angleId,
        '--references', referenceId,
        '--reference-segments', segmentsFile,
        '--root', root,
        '--json',
      ]);
      expect(result.status, result.stderr).toBe(0);
      const lines = result.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      const payload = JSON.parse(lines[0]!) as {
        ok: boolean;
        data: {
          roundId: string;
          emptyReason: string | null;
          proposals: Array<{
            proposalId: string;
            title: string;
            status: string;
            evidenceIds: string[];
            verify: Array<{ kind: string; verdict: string }>;
          }>;
        };
      };
      expect(payload.ok).toBe(true);
      expect(payload.data.roundId).toMatch(/^rnd_[a-f0-9]{8}$/);
      expect(payload.data.proposals.length).toBeGreaterThan(0);
      const proposal = payload.data.proposals[0]!;
      expect(proposal.proposalId).toMatch(/^prp_[a-f0-9]{8}$/);
      expect(proposal.evidenceIds.length).toBeGreaterThan(0);
      expect(proposal.verify.length).toBeGreaterThan(0);

      // 提案已落盘：后续 proposal decide 能读到。
      const proposalPath = join(
        root, 'public_pool', 'director', 'proposals', ACCOUNT, `${proposal.proposalId}.json`,
      );
      const stored = JSON.parse(await readFile(proposalPath, 'utf8')) as { proposal_id: string };
      expect(stored.proposal_id).toBe(proposal.proposalId);

      const decide = runCli([
        'proposal', 'decide', '--account', ACCOUNT, '--proposal', proposal.proposalId,
        '--outcome', 'reject', '--reason', '不采用', '--by', 'chief', '--root', root, '--json',
      ]);
      expect(decide.status, decide.stderr).toBe(0);
      expect(JSON.parse(decide.stdout.trim())).toMatchObject({ ok: true, data: { decision: { outcome: 'reject' } } });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('零产出合法：无参考段落时 emptyReason 说明（不编造）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-discuss-cli-'));
    try {
      await seed(root);
      const referenceId = await importReference(root);
      const angleId = await saveAngle(root, referenceId);
      // 不带 --reference-segments：参考无段落 → fixture 引擎返回 0 条提案。
      const result = runCli([
        'proposal', 'discuss', '--account', ACCOUNT, '--goal', 'traffic',
        '--angles', angleId, '--references', referenceId, '--root', root, '--json',
      ]);
      expect(result.status, result.stderr).toBe(0);
      const payload = JSON.parse(result.stdout.trim()) as {
        data: { proposals: unknown[]; emptyReason: string | null };
      };
      expect(payload.data.proposals).toEqual([]);
      expect(payload.data.emptyReason).not.toBeNull();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('用法/引用错误：缺 --goal、非法 goal、角度不存在、参考不存在', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-discuss-cli-'));
    try {
      await seed(root);
      const referenceId = await importReference(root);
      const angleId = await saveAngle(root, referenceId);

      const noGoal = runCli([
        'proposal', 'discuss', '--account', ACCOUNT, '--angles', angleId, '--references', referenceId,
        '--root', root, '--json',
      ]);
      expect(noGoal.status).not.toBe(0);
      expect(JSON.parse(noGoal.stdout.trim())).toMatchObject({ error: { code: 'MD_USAGE' } });

      const badGoal = runCli([
        'proposal', 'discuss', '--account', ACCOUNT, '--goal', 'unknown', '--angles', angleId,
        '--references', referenceId, '--root', root, '--json',
      ]);
      expect(badGoal.status).not.toBe(0);
      expect(JSON.parse(badGoal.stdout.trim())).toMatchObject({ error: { code: 'MD_USAGE' } });

      const badAngle = runCli([
        'proposal', 'discuss', '--account', ACCOUNT, '--goal', 'traffic', '--angles', 'ang_00000000',
        '--references', referenceId, '--root', root, '--json',
      ]);
      expect(badAngle.status).not.toBe(0);
      expect(JSON.parse(badAngle.stdout.trim())).toMatchObject({ error: { code: 'MD_DIRECTOR_NOT_FOUND' } });

      const badRef = runCli([
        'proposal', 'discuss', '--account', ACCOUNT, '--goal', 'traffic', '--angles', angleId,
        '--references', 'ref_00000000', '--root', root, '--json',
      ]);
      expect(badRef.status).not.toBe(0);
      expect(JSON.parse(badRef.stdout.trim())).toMatchObject({ error: { code: 'MD_DIRECTOR_NOT_FOUND' } });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});
