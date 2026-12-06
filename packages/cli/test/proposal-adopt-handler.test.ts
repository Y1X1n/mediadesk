import { describe, expect, it } from 'vitest';
import { Command } from 'commander';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger, initAccount, parseProposal } from '@mediadesk/core';
import type { CommandContext, CommandResult } from '../src/define.js';
import { command as adoptCommand } from '../src/commands/proposal-adopt.command.js';

const ACCOUNT = 'acc_adopt_inproc';
const CHIEF = 'chief_wang';
const PROPOSAL_ID = 'prp_99990000';

async function invoke(args: string[], ctx: CommandContext): Promise<CommandResult | void> {
  const leaf = new Command('adopt');
  leaf.exitOverride();
  adoptCommand.configure?.(leaf);
  let result: CommandResult | void;
  leaf.action(async () => {
    result = await adoptCommand.run([], ctx);
  });
  await leaf.parseAsync(args, { from: 'user' });
  return result;
}

function context(root: string, env: NodeJS.ProcessEnv = {}): CommandContext {
  return {
    root,
    rootSource: 'flag',
    json: true,
    verbose: false,
    color: false,
    command: 'proposal adopt',
    env: { MEDIADESK_CHIEF_EDITOR: CHIEF, ...env },
    logger: createLogger({ sink: () => undefined }),
  };
}

async function seed(root: string, status: 'reviewing' | 'approved' = 'approved'): Promise<void> {
  await initAccount({ root, id: ACCOUNT, mode: 1, name: '立项', role: '店主', audience: '顾客' });
  const dir = join(root, 'public_pool', 'director', 'proposals', ACCOUNT);
  await mkdir(dir, { recursive: true });
  const proposal = parseProposal({
    schema_version: 1,
    proposal_id: PROPOSAL_ID,
    account_id: ACCOUNT,
    goal: 'traffic',
    title: '题',
    audience_reason: '受众',
    angle_ids: ['ang_11112222'],
    reference_ids: ['ref_11112222'],
    evidence_ids: [],
    objections: [],
    gaps: [],
    // 裁决只能在 reviewing 发起；approved 状态通过裁决产生。
    status: 'reviewing',
    round_id: 'rnd_11112222',
    created_at: '2026-03-04T00:00:00.000Z',
    updated_at: '2026-03-04T00:00:00.000Z',
  });
  await writeFile(join(dir, `${PROPOSAL_ID}.json`), `${JSON.stringify(proposal)}\n`, 'utf8');
  // 批准裁决（含 confirmed_facts）。
  const { saveProposal, decideProposal } = await import('@mediadesk/director');
  await saveProposal(root, proposal);
  if (status === 'approved') {
    await decideProposal(root, {
      accountId: ACCOUNT,
      proposalId: PROPOSAL_ID,
      decidedBy: CHIEF,
      chiefEditorId: CHIEF,
      outcome: 'approve',
      reason: '核心事实已核对',
      confirmedFacts: ['核心事实'],
    });
  }
}

describe('proposal adopt handler（进程内覆盖分支）', () => {
  it('缺 --account/--proposal 用法错误；非法时间段拒绝；成功含 human 摘要', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-adopt-inproc-'));
    try {
      await seed(root);
      const ctx = context(root);
      await expect(invoke(['--proposal', PROPOSAL_ID], ctx)).rejects.toBeInstanceOf(Error);
      await expect(
        invoke(['--account', ACCOUNT, '--proposal', PROPOSAL_ID, '--time-range', 'abc'], ctx),
      ).rejects.toMatchObject({ code: 'MD_DIRECTOR_INVALID' });

      const ok = await invoke(
        ['--account', ACCOUNT, '--proposal', PROPOSAL_ID, '--time-range', '0-2000', '--own-media', 'own_1,own_2'],
        ctx,
      );
      expect((ok as CommandResult).human).toContain('已立项');
      // 再次调用：幂等返回既有。
      const again = await invoke(['--account', ACCOUNT, '--proposal', PROPOSAL_ID], ctx);
      expect((again as CommandResult).human).toContain('既有制片单');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  it('未批准提案拒绝（MD_DIRECTOR_INVALID）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-adopt-inproc-'));
    try {
      await seed(root, 'reviewing');
      const ctx = context(root);
      await expect(
        invoke(['--account', ACCOUNT, '--proposal', PROPOSAL_ID], ctx),
      ).rejects.toMatchObject({ code: 'MD_DIRECTOR_INVALID' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);
});
