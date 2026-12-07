import { describe, expect, it } from 'vitest';
import { Command } from 'commander';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger, parseProposal } from '@mediadesk/core';
import type { CommandContext, CommandResult } from '../src/define.js';
import { command as decideCommand } from '../src/commands/proposal-decide.command.js';

const ACCOUNT = 'acc_decide_inproc';
const PROPOSAL_ID = 'prp_55556666';

async function invoke(args: string[], ctx: CommandContext): Promise<CommandResult | void> {
  const leaf = new Command('decide');
  leaf.exitOverride();
  decideCommand.configure?.(leaf);
  let result: CommandResult | void;
  leaf.action(async () => {
    result = await decideCommand.run([], ctx);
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
    command: 'proposal decide',
    env,
    logger: createLogger({ sink: () => undefined }),
  };
}

async function seed(root: string): Promise<void> {
  const dir = join(root, 'public_pool', 'director', 'proposals', ACCOUNT);
  await mkdir(dir, { recursive: true });
  const proposal = parseProposal({
    schema_version: 1,
    proposal_id: PROPOSAL_ID,
    account_id: ACCOUNT,
    goal: 'traffic',
    title: '进程内题',
    audience_reason: '受众',
    angle_ids: ['ang_11112222'],
    reference_ids: ['ref_11112222'],
    evidence_ids: [],
    objections: [{ by: 'reviewer_b', reason: '异议', at: '2026-03-04T00:00:00.000Z' }],
    gaps: [{ kind: 'missing_shot', note: '缺镜头' }],
    status: 'reviewing',
    round_id: 'rnd_11112222',
    created_at: '2026-03-04T00:00:00.000Z',
    updated_at: '2026-03-04T00:00:00.000Z',
  });
  await writeFile(join(dir, `${PROPOSAL_ID}.json`), `${JSON.stringify(proposal)}\n`, 'utf8');
}

describe('proposal decide handler（进程内覆盖分支）', () => {
  it('缺 --outcome / 缺 --reason / 非法 facts/reshoot JSON / 不可读文件 拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-decide-inproc-'));
    try {
      await seed(root);
      const ctx = context(root, { MEDIADESK_CHIEF_EDITOR: 'chief' });

      await expect(
        invoke(['--account', ACCOUNT, '--proposal', PROPOSAL_ID, '--reason', 'x', '--by', 'chief'], ctx),
      ).rejects.toMatchObject({ code: 'MD_USAGE' });

      await expect(
        invoke(['--account', ACCOUNT, '--proposal', PROPOSAL_ID, '--outcome', 'approve', '--by', 'chief'], ctx),
      ).rejects.toMatchObject({ code: 'MD_USAGE' });

      await expect(
        invoke(['--account', ACCOUNT, '--proposal', PROPOSAL_ID, '--outcome', 'bogus', '--reason', 'x'], ctx),
      ).rejects.toMatchObject({ code: 'MD_USAGE' });

      // 非法 facts JSON（非数组）。
      const badFacts = join(root, 'bad-facts.json');
      await writeFile(badFacts, JSON.stringify({ not: 'array' }), 'utf8');
      await expect(
        invoke(
          ['--account', ACCOUNT, '--proposal', PROPOSAL_ID, '--outcome', 'approve', '--reason', 'x', '--by', 'chief', '--facts', badFacts],
          ctx,
        ),
      ).rejects.toMatchObject({ code: 'MD_DIRECTOR_INVALID' });

      // 非法 reshoot JSON。
      const badReshoot = join(root, 'bad-reshoot.json');
      await writeFile(badReshoot, JSON.stringify([{ kind: 1 }]), 'utf8');
      await expect(
        invoke(
          ['--account', ACCOUNT, '--proposal', PROPOSAL_ID, '--outcome', 'needs_evidence', '--reason', 'x', '--by', 'chief', '--reshoot', badReshoot],
          ctx,
        ),
      ).rejects.toMatchObject({ code: 'MD_DIRECTOR_INVALID' });

      // 不可读文件。
      await expect(
        invoke(
          ['--account', ACCOUNT, '--proposal', PROPOSAL_ID, '--outcome', 'approve', '--reason', 'x', '--by', 'chief', '--facts', join(root, 'nope.json')],
          ctx,
        ),
      ).rejects.toMatchObject({ code: 'MD_DIRECTOR_INVALID' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('--history 空与有记录两种输出；human 摘要含保留异议', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-decide-inproc-'));
    try {
      await seed(root);
      const ctx = context(root, { MEDIADESK_CHIEF_EDITOR: 'chief' });

      const empty = await invoke(['--account', ACCOUNT, '--proposal', PROPOSAL_ID, '--history'], ctx);
      expect((empty as CommandResult).human).toContain('暂无裁决记录');

      const decided = await invoke(
        ['--account', ACCOUNT, '--proposal', PROPOSAL_ID, '--outcome', 'needs_evidence', '--reason', '先补拍', '--by', 'chief'],
        ctx,
      );
      expect((decided as CommandResult).human).toContain('保留异议');

      const history = await invoke(['--account', ACCOUNT, '--proposal', PROPOSAL_ID, '--history'], ctx);
      expect((history as CommandResult).human).toContain('needs_evidence');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
