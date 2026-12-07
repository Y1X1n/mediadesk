import { MdeskError } from '@mediadesk/core';
import type { Command } from 'commander';
import { defineCommand } from '../define.js';

interface RadarListFlags {
  account: string | undefined;
  lowFan: boolean;
  minLikes: string | undefined;
  limit: string | undefined;
}

const flags: RadarListFlags = {
  account: undefined,
  lowFan: false,
  minLikes: undefined,
  limit: undefined,
};

type ExclusionReason = 'fans_unknown' | 'followers_above_threshold' | 'likes_below_min' | null;

function parseNonNegInt(raw: string | undefined, field: string): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new MdeskError('MD_USAGE', `--${field} 必须是非负整数`, { details: { field } });
  }
  return value;
}

export const command = defineCommand({
  path: ['radar', 'list'],
  summary: '列出参考作品（支持低粉/最低点赞筛选；粉丝未知不参与低粉筛选）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--account <id>', '归属账号（跨账号隔离）');
    cmd.option('--low-fan', '仅保留低粉作品（粉丝未知（null）不参与低粉筛选）');
    cmd.option('--min-likes <n>', '仅保留点赞数 ≥ n 的作品（点赞未知视为不满足）');
    cmd.option('--limit <n>', '最多返回 n 条（按观察时间倒序）');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as {
        account?: string;
        lowFan?: boolean;
        minLikes?: string;
        limit?: string;
      };
      flags.account = opts.account;
      flags.lowFan = opts.lowFan === true;
      flags.minLikes = opts.minLikes;
      flags.limit = opts.limit;
    });
  },
  async run(_argv, ctx) {
    const accountId = flags.account ?? '';
    if (accountId.length === 0) {
      throw new MdeskError('MD_USAGE', '需要 --account', { details: { field: 'account_id' } });
    }
    const minLikes = parseNonNegInt(flags.minLikes, 'min-likes');
    const limit = parseNonNegInt(flags.limit, 'limit');

    // 懒加载雷达包：避免所有 CLI 命令启动时都装载 radar 依赖。
    const { listReferences } = await import('@mediadesk/radar');

    // 先取全部（带 fansUnknown），再用雷达自身 lowFanOnly 过滤得到“入选集”，
    // 从而对每条给出被排除原因（复用 radar 的阈值逻辑，不重复实现）。
    const all = await listReferences({ root: ctx.root, accountId });
    const includedIds = flags.lowFan
      ? new Set((await listReferences({ root: ctx.root, accountId, lowFanOnly: true })).map((entry) => entry.item.reference_id))
      : null;

    const rows = all.map((entry) => {
      const likes = entry.item.metrics.likes;
      const followers = entry.item.metrics.followers;
      let reason: ExclusionReason = null;
      if (includedIds !== null && !includedIds.has(entry.item.reference_id)) {
        reason = entry.fansUnknown ? 'fans_unknown' : 'followers_above_threshold';
      } else if (minLikes !== undefined) {
        // 点赞未知（null）视为不满足最低点赞。
        if (likes === null || likes < minLikes) {
          reason = 'likes_below_min';
        }
      }
      return {
        referenceId: entry.item.reference_id,
        title: entry.item.title,
        author: entry.item.author,
        followers,
        likes,
        fansUnknown: entry.fansUnknown,
        likeFanRatio: entry.likeFanRatio,
        observedAt: entry.item.observed_at,
        included: reason === null,
        excludedReason: reason,
      };
    });

    const included = rows.filter((row) => row.included);
    const limited = limit === undefined ? included : included.slice(0, limit);

    return {
      data: {
        accountId,
        total: all.length,
        included: included.length,
        returned: limited.length,
        items: limited,
        excluded: rows.filter((row) => !row.included),
      },
      human: [
        `参考作品：共 ${String(all.length)} 条，符合筛选 ${String(included.length)} 条${
          limit === undefined ? '' : `，返回前 ${String(limited.length)} 条`
        }`,
        '粉丝未知（followers=null）不参与低粉筛选（未知 ≠ 0）',
        ...limited.map((row, index) => {
          const fans = row.followers === null ? '粉丝未知' : `粉丝 ${String(row.followers)}`;
          const likes = row.likes === null ? '赞未知' : `赞 ${String(row.likes)}`;
          return `  ${String(index + 1)}. ${row.title}（${row.referenceId}）· ${fans} · ${likes}`;
        }),
      ].join('\n'),
    };
  },
});
