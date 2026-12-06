import { MdeskError } from '@mediadesk/core';
import type { Command } from 'commander';
import { defineCommand } from '../define.js';

interface AdoptFlags {
  account: string | undefined;
  proposal: string | undefined;
  coreStory: string | undefined;
  ownMedia: string | undefined;
  timeRange: string | undefined;
}

const flags: AdoptFlags = {
  account: undefined,
  proposal: undefined,
  coreStory: undefined,
  ownMedia: undefined,
  timeRange: undefined,
};

export const command = defineCommand({
  path: ['proposal', 'adopt'],
  summary: '立项：把已批准提案转为 1_brief 制片单（幂等，连续点击只建一张）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--account <id>', '归属账号（跨账号隔离）');
    cmd.requiredOption('--proposal <prp_id>', '提案 ID（prp_xxxxxxxx）');
    cmd.option('--core-story <text>', '核心事实（缺省用提案标题+受众理由）');
    cmd.option('--own-media <ids>', '自有素材 ID，逗号分隔（带入 step1_brief）');
    cmd.option('--time-range <start-end>', '时间段毫秒，如 0-2000（带入 step1_brief）');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as {
        account?: string;
        proposal?: string;
        coreStory?: string;
        ownMedia?: string;
        timeRange?: string;
      };
      flags.account = opts.account;
      flags.proposal = opts.proposal;
      flags.coreStory = opts.coreStory;
      flags.ownMedia = opts.ownMedia;
      flags.timeRange = opts.timeRange;
    });
  },
  async run(_argv, ctx) {
    const accountId = flags.account ?? '';
    const proposalId = flags.proposal ?? '';
    if (accountId.length === 0 || proposalId.length === 0) {
      throw new MdeskError('MD_USAGE', '需要 --account 与 --proposal', {
        remediation: 'mdesk proposal adopt --account <id> --proposal <prp_id>',
      });
    }
    let timeRange: { start_ms: number; end_ms: number } | undefined;
    if (flags.timeRange !== undefined) {
      const match = /^(\d+)-(\d+)$/.exec(flags.timeRange.trim());
      if (match === null) {
        throw new MdeskError('MD_DIRECTOR_INVALID', '--time-range 格式应为 start-end', {
          details: { field: 'time_range' },
        });
      }
      timeRange = { start_ms: Number(match[1]), end_ms: Number(match[2]) };
    }
    const ownMediaIds =
      flags.ownMedia === undefined
        ? undefined
        : flags.ownMedia
            .split(',')
            .map((value) => value.trim())
            .filter((value) => value.length > 0);

    const { fileProposal } = await import('@mediadesk/director');
    const result = await fileProposal(ctx.root, {
      accountId,
      proposalId,
      ...(flags.coreStory === undefined ? {} : { coreStory: flags.coreStory }),
      ...(ownMediaIds === undefined ? {} : { ownMediaIds }),
      ...(timeRange === undefined ? {} : { timeRange }),
    });
    return {
      data: {
        proposalId: result.proposalId,
        sheetId: result.sheetId,
        created: result.created,
      },
      human: result.created
        ? `已立项：新建制片单 ${result.sheetId}（1_brief）`
        : `提案已立项，返回既有制片单 ${result.sheetId}（幂等，不重复建单）`,
    };
  },
});
