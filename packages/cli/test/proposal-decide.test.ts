import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseProposal } from '@mediadesk/core';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const ACCOUNT = 'acc_decide';
const CHIEF = 'chief_wang';
const PROPOSAL_ID = 'prp_11112222';

function runCli(args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    encoding: 'utf8',
    env: { ...process.env, MEDIADESK_OFFLINE: '1', MEDIADESK_CHIEF_EDITOR: CHIEF, ...env },
  });
}

async function seedProposal(root: string, accountId = ACCOUNT): Promise<void> {
  const dir = join(root, 'public_pool', 'director', 'proposals', accountId);
  await mkdir(dir, { recursive: true });
  const proposal = parseProposal({
    schema_version: 1,
    proposal_id: PROPOSAL_ID,
    account_id: accountId,
    goal: 'conversion',
    title: '借灯题',
    audience_reason: '面向社区维修受众',
    angle_ids: ['ang_11112222'],
    reference_ids: ['ref_11112222'],
    evidence_ids: ['ev_11112222'],
    objections: [{ by: 'reviewer_b', reason: '角色疑似对调，需核实', at: '2026-03-04T00:00:00.000Z' }],
    gaps: [{ kind: 'missing_shot', note: '缺修复成功画面' }],
    status: 'reviewing',
    round_id: 'rnd_11112222',
    created_at: '2026-03-04T00:00:00.000Z',
    updated_at: '2026-03-04T00:00:00.000Z',
  });
  await writeFile(join(dir, `${PROPOSAL_ID}.json`), `${JSON.stringify(proposal)}\n`, 'utf8');
}

describe('mdesk proposal decide（F04）', () => {
  it('立项：主编确认核心事实，JSON envelope、状态 approved、历史可查', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-decide-cli-'));
    try {
      await seedProposal(root);
      const facts = join(root, 'facts.json');
      await writeFile(facts, JSON.stringify(['借灯者为志愿者', '原片 0–2000ms 可证']), 'utf8');
      const result = runCli([
        'proposal', 'decide', '--account', ACCOUNT, '--proposal', PROPOSAL_ID,
        '--outcome', 'approve', '--reason', '核心事实已核对', '--by', CHIEF,
        '--facts', facts, '--root', root, '--json',
      ]);
      expect(result.status, result.stderr).toBe(0);
      const lines = result.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      const payload = JSON.parse(lines[0]!) as {
        ok: boolean;
        data: {
          decision: { outcome: string; confirmed_facts: string[]; objections_kept: Array<{ by: string }> };
          proposal: { status: string };
          history: unknown[];
        };
      };
      expect(payload.ok).toBe(true);
      expect(payload.data.decision.outcome).toBe('approve');
      expect(payload.data.decision.confirmed_facts).toHaveLength(2);
      expect(payload.data.decision.objections_kept[0]?.by).toBe('reviewer_b');
      expect(payload.data.proposal.status).toBe('approved');
      expect(payload.data.history).toHaveLength(1);

      const decisionFiles = await readdir(join(root, 'public_pool', 'director', 'decisions', ACCOUNT));
      expect(decisionFiles).toHaveLength(1);
      const stored = JSON.parse(
        await readFile(join(root, 'public_pool', 'director', 'proposals', ACCOUNT, `${PROPOSAL_ID}.json`), 'utf8'),
      ) as { status: string };
      expect(stored.status).toBe('approved');

      // --history 可读。
      const history = runCli([
        'proposal', 'decide', '--account', ACCOUNT, '--proposal', PROPOSAL_ID,
        '--history', '--root', root, '--json',
      ]);
      expect(history.status, history.stderr).toBe(0);
      expect(JSON.parse(history.stdout.trim())).toMatchObject({ ok: true, data: { decisions: [{ outcome: 'approve' }] } });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('非主编拒绝（MD_DIRECTOR_NOT_CHIEF）；立项缺 confirmed_facts 拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-decide-cli-'));
    try {
      await seedProposal(root);
      const notChief = runCli([
        'proposal', 'decide', '--account', ACCOUNT, '--proposal', PROPOSAL_ID,
        '--outcome', 'approve', '--reason', '编辑自行批准', '--by', 'editor_b',
        '--root', root, '--json',
      ]);
      expect(notChief.status).not.toBe(0);
      expect(JSON.parse(notChief.stdout.trim())).toMatchObject({
        ok: false,
        error: { code: 'MD_DIRECTOR_NOT_CHIEF' },
      });

      const noFacts = runCli([
        'proposal', 'decide', '--account', ACCOUNT, '--proposal', PROPOSAL_ID,
        '--outcome', 'approve', '--reason', '批准', '--by', CHIEF, '--root', root, '--json',
      ]);
      expect(noFacts.status).not.toBe(0);
      expect(JSON.parse(noFacts.stdout.trim())).toMatchObject({
        ok: false,
        error: { code: 'MD_DIRECTOR_INVALID' },
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('待补：补拍清单 → needs_evidence；缺 --outcome 用法错误', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-decide-cli-'));
    try {
      await seedProposal(root);
      const reshoot = join(root, 'reshoot.json');
      await writeFile(reshoot, JSON.stringify([{ kind: 'missing_shot', note: '补拍修复成功画面' }]), 'utf8');
      const result = runCli([
        'proposal', 'decide', '--account', ACCOUNT, '--proposal', PROPOSAL_ID,
        '--outcome', 'needs_evidence', '--reason', '先补拍', '--by', CHIEF,
        '--reshoot', reshoot, '--root', root, '--json',
      ]);
      expect(result.status, result.stderr).toBe(0);
      const payload = JSON.parse(result.stdout.trim()) as {
        data: { proposal: { status: string }; decision: { reshoot_list: Array<{ note: string }> } };
      };
      expect(payload.data.proposal.status).toBe('needs_evidence');
      expect(payload.data.decision.reshoot_list[0]?.note).toContain('补拍');

      const missing = runCli([
        'proposal', 'decide', '--account', ACCOUNT, '--proposal', PROPOSAL_ID, '--root', root, '--json',
      ]);
      expect(missing.status).toBe(2);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});
