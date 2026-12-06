import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initAccount, parseProposal } from '@mediadesk/core';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const ACCOUNT = 'acc_adopt';
const CHIEF = 'chief_wang';
const PROPOSAL_ID = 'prp_77778888';

function runCli(args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    encoding: 'utf8',
    env: { ...process.env, MEDIADESK_OFFLINE: '1', MEDIADESK_CHIEF_EDITOR: CHIEF, ...env },
  });
}

async function seed(root: string): Promise<void> {
  await initAccount({ root, id: ACCOUNT, mode: 1, name: '立项', role: '店主', audience: '顾客' });
  const dir = join(root, 'public_pool', 'director', 'proposals', ACCOUNT);
  await mkdir(dir, { recursive: true });
  const proposal = parseProposal({
    schema_version: 1,
    proposal_id: PROPOSAL_ID,
    account_id: ACCOUNT,
    goal: 'conversion',
    title: '借灯题',
    audience_reason: '面向社区维修受众',
    angle_ids: ['ang_11112222'],
    reference_ids: ['ref_11112222'],
    evidence_ids: ['ev_11112222'],
    objections: [],
    gaps: [],
    status: 'reviewing',
    round_id: 'rnd_11112222',
    created_at: '2026-03-04T00:00:00.000Z',
    updated_at: '2026-03-04T00:00:00.000Z',
  });
  await writeFile(join(dir, `${PROPOSAL_ID}.json`), `${JSON.stringify(proposal)}\n`, 'utf8');
}

describe('mdesk proposal adopt（F05）', () => {
  it('连续调用两次只建一张 sheet（第二次幂等返回）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-adopt-cli-'));
    try {
      await seed(root);
      const decide = runCli([
        'proposal', 'decide', '--account', ACCOUNT, '--proposal', PROPOSAL_ID,
        '--outcome', 'approve', '--reason', '核心事实已核对', '--by', CHIEF,
        '--facts', await (async () => {
          const path = join(root, 'facts.json');
          await writeFile(path, JSON.stringify(['借灯者为志愿者']), 'utf8');
          return path;
        })(),
        '--root', root, '--json',
      ]);
      expect(decide.status, decide.stderr).toBe(0);

      const first = runCli([
        'proposal', 'adopt', '--account', ACCOUNT, '--proposal', PROPOSAL_ID,
        '--own-media', 'own_1,own_2', '--time-range', '0-2000', '--root', root, '--json',
      ]);
      expect(first.status, first.stderr).toBe(0);
      const firstPayload = JSON.parse(first.stdout.trim()) as {
        data: { sheetId: string; created: boolean };
      };
      expect(firstPayload.data.created).toBe(true);

      const second = runCli([
        'proposal', 'adopt', '--account', ACCOUNT, '--proposal', PROPOSAL_ID, '--root', root, '--json',
      ]);
      expect(second.status, second.stderr).toBe(0);
      expect(JSON.parse(second.stdout.trim())).toMatchObject({
        data: { sheetId: firstPayload.data.sheetId, created: false },
      });

      const sheets = await readdir(join(root, 'workspaces', ACCOUNT, 'sheets'));
      expect(sheets).toHaveLength(1);
      const sheet = JSON.parse(
        await readFile(join(root, 'workspaces', ACCOUNT, 'sheets', firstPayload.data.sheetId, 'sheet.json'), 'utf8'),
      ) as { step1_brief: { proposal_id: string; own_media_ids: string[]; time_range: unknown } };
      expect(sheet.step1_brief.proposal_id).toBe(PROPOSAL_ID);
      expect(sheet.step1_brief.own_media_ids).toEqual(['own_1', 'own_2']);
      expect(sheet.step1_brief.time_range).toEqual({ start_ms: 0, end_ms: 2000 });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('未批准提案拒绝（MD_DIRECTOR_INVALID）；非法 time-range 拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-adopt-cli-'));
    try {
      await seed(root);
      const blocked = runCli([
        'proposal', 'adopt', '--account', ACCOUNT, '--proposal', PROPOSAL_ID, '--root', root, '--json',
      ]);
      expect(blocked.status).not.toBe(0);
      expect(JSON.parse(blocked.stdout.trim())).toMatchObject({
        ok: false,
        error: { code: 'MD_DIRECTOR_INVALID' },
      });

      const badRange = runCli([
        'proposal', 'adopt', '--account', ACCOUNT, '--proposal', PROPOSAL_ID,
        '--time-range', 'abc', '--root', root, '--json',
      ]);
      expect(badRange.status).not.toBe(0);
      expect(JSON.parse(badRange.stdout.trim())).toMatchObject({
        ok: false,
        error: { code: 'MD_DIRECTOR_INVALID' },
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});
