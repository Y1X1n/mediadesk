import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import type { Command } from 'commander';
import { defineCommand } from '../define.js';

interface DecideFlags {
  account: string | undefined;
  proposal: string | undefined;
  outcome: string | undefined;
  reason: string | undefined;
  by: string | undefined;
  chief: string | undefined;
  facts: string | undefined;
  reshoot: string | undefined;
  history: boolean;
}

const flags: DecideFlags = {
  account: undefined,
  proposal: undefined,
  outcome: undefined,
  reason: undefined,
  by: undefined,
  chief: undefined,
  facts: undefined,
  reshoot: undefined,
  history: false,
};

const OUTCOMES = new Set(['approve', 'needs_evidence', 'reject']);

async function readJsonArg(path: string | undefined, field: string): Promise<unknown> {
  if (path === undefined) {
    return undefined;
  }
  try {
    return JSON.parse(await readFile(resolve(path), 'utf8')) as unknown;
  } catch (error) {
    throw new MdeskError('MD_DIRECTOR_INVALID', `${field} 文件不可读或不是合法 JSON`, {
      cause: error,
      details: { field },
    });
  }
}

export const command = defineCommand({
  path: ['proposal', 'decide'],
  summary: '人工裁决：主编对提案立项/待补/淘汰（保留异议与理由；--history 查看历史）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--account <id>', '归属账号（跨账号隔离）');
    cmd.requiredOption('--proposal <prp_id>', '提案 ID（prp_xxxxxxxx）');
    cmd.option('--outcome <approve|needs_evidence|reject>', '裁决结果');
    cmd.option('--reason <text>', '最终理由（必填）');
    cmd.option('--by <who>', '裁决人标识（必须等于主编，否则拒绝）');
    cmd.option('--chief <who>', '主编标识（缺省 MEDIADESK_CHIEF_EDITOR 或 chief）');
    cmd.option('--facts <path>', 'confirmed_facts JSON 文件（字符串数组；approve 必填）');
    cmd.option('--reshoot <path>', '补拍清单 JSON 文件（[{kind,note}]；needs_evidence 用）');
    cmd.option('--history', '仅查看该提案的裁决历史');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as {
        account?: string;
        proposal?: string;
        outcome?: string;
        reason?: string;
        by?: string;
        chief?: string;
        facts?: string;
        reshoot?: string;
        history?: boolean;
      };
      flags.account = opts.account;
      flags.proposal = opts.proposal;
      flags.outcome = opts.outcome;
      flags.reason = opts.reason;
      flags.by = opts.by;
      flags.chief = opts.chief;
      flags.facts = opts.facts;
      flags.reshoot = opts.reshoot;
      flags.history = opts.history === true;
    });
  },
  async run(_argv, ctx) {
    const accountId = flags.account ?? '';
    const proposalId = flags.proposal ?? '';
    if (accountId.length === 0 || proposalId.length === 0) {
      throw new MdeskError('MD_USAGE', '需要 --account 与 --proposal', {
        remediation: 'mdesk proposal decide --account <id> --proposal <prp_id> --outcome ... --reason ... --by <chief>',
      });
    }
    // 懒加载：避免所有 CLI 命令启动时装载 director 依赖。
    const { decideProposal, listDecisions } = await import('@mediadesk/director');

    if (flags.history) {
      const decisions = await listDecisions(ctx.root, accountId, proposalId);
      return {
        data: { accountId, proposalId, decisions },
        human:
          decisions.length === 0
            ? `提案 ${proposalId} 暂无裁决记录`
            : decisions
                .map(
                  (decision) =>
                    `${decision.decided_at} ${decision.outcome} by ${decision.decided_by}：${decision.reason}`,
                )
                .join('\n'),
      };
    }

    const outcome = flags.outcome;
    if (outcome === undefined || !OUTCOMES.has(outcome)) {
      throw new MdeskError('MD_USAGE', '需要 --outcome approve|needs_evidence|reject', {
        details: { field: 'outcome' },
      });
    }
    if (flags.reason === undefined || flags.reason.trim().length === 0) {
      throw new MdeskError('MD_USAGE', '需要 --reason', { details: { field: 'reason' } });
    }
    const decidedBy = flags.by ?? '';
    const chiefEditorId = flags.chief ?? ctx.env['MEDIADESK_CHIEF_EDITOR'] ?? 'chief';
    const factsRaw = await readJsonArg(flags.facts, 'facts');
    const reshootRaw = await readJsonArg(flags.reshoot, 'reshoot');
    if (factsRaw !== undefined && (!Array.isArray(factsRaw) || factsRaw.some((v) => typeof v !== 'string'))) {
      throw new MdeskError('MD_DIRECTOR_INVALID', '--facts 必须是字符串数组', {
        details: { field: 'facts' },
      });
    }
    if (
      reshootRaw !== undefined &&
      (!Array.isArray(reshootRaw) ||
        reshootRaw.some(
          (v) =>
            typeof v !== 'object' ||
            v === null ||
            typeof (v as { kind?: unknown }).kind !== 'string' ||
            typeof (v as { note?: unknown }).note !== 'string',
        ))
    ) {
      throw new MdeskError('MD_DIRECTOR_INVALID', '--reshoot 必须是 [{kind,note}] 数组', {
        details: { field: 'reshoot' },
      });
    }

    const result = await decideProposal(ctx.root, {
      accountId,
      proposalId,
      decidedBy,
      chiefEditorId,
      outcome: outcome as 'approve' | 'needs_evidence' | 'reject',
      reason: flags.reason,
      ...(factsRaw === undefined ? {} : { confirmedFacts: factsRaw as string[] }),
      ...(reshootRaw === undefined
        ? {}
        : { reshootList: reshootRaw as Array<{ kind: 'missing_shot' | 'missing_fact' | 'missing_time'; note: string }> }),
    });
    const { decision, proposal } = result;
    return {
      data: { decision, proposal, history: result.history },
      human: [
        `裁决完成：${decision.outcome}（${decision.decision_id}）`,
        `提案状态：${proposal.status}`,
        ...(decision.confirmed_facts.length > 0
          ? [`已确认事实：${decision.confirmed_facts.join('；')}`]
          : []),
        ...(decision.reshoot_list.length > 0
          ? [`补拍清单：${decision.reshoot_list.map((item) => `${item.kind}:${item.note}`).join('；')}`]
          : []),
        ...(decision.objections_kept.length > 0
          ? [`保留异议：${decision.objections_kept.map((item) => `${item.by}:${item.reason}`).join('；')}`]
          : []),
      ].join('\n'),
    };
  },
});
