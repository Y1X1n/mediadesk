import {
  MdeskError,
  REWRITE_STYLE_LABELS,
  REWRITE_STYLES,
  finalizeRewrite,
  findRewriteAccount,
  runRewrite,
  type RewriteBodyInput,
  type RewriteDecomposeInput,
  type RewriteEngine,
  type RewriteMetadataInput,
  type RewriteStyle,
} from '@mediadesk/core';
import type { Command } from 'commander';
import { defineCommand } from '../define.js';

interface SheetRewriteFlags {
  account: string | undefined;
  sheet: string;
  style: string | undefined;
  finalize: boolean;
  titleIndex: string | undefined;
  force: boolean;
}

const sheetRewriteFlags: SheetRewriteFlags = {
  account: undefined,
  sheet: '',
  style: undefined,
  finalize: false,
  titleIndex: undefined,
  force: false,
};

function parseStyle(value: string | undefined): RewriteStyle | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!(REWRITE_STYLES as readonly string[]).includes(value)) {
    throw new MdeskError('MD_REWRITE_INVALID', 'style 必须为 oral/insight/story', {
      details: { field: 'style' },
    });
  }
  return value as RewriteStyle;
}

/** 离线 fixture 改写引擎：确定性六点/三版/标题，不联网、不编造数字。 */
export function createRewriteFixtureEngine(): RewriteEngine {
  let sequence = 0;
  return {
    async decompose(input: RewriteDecomposeInput) {
      const story = input.text.trim();
      const comment = input.comments[0]?.text.trim();
      return {
        hook: story.slice(0, 24),
        pain: comment === undefined ? '最真实的阻力来自现场。' : `评论里说：${comment.slice(0, 40)}`,
        solution: '把流程拆成几步，先做能立刻出结果的一步。',
        evidence: '现场记录与出餐顺序可核对。',
        turn: '真正的问题不是努力不够，而是顺序错了。',
        action: '评论区说说你的做法，关注我继续拆。',
      };
    },
    async rewrite(input: RewriteBodyInput) {
      sequence += 1;
      const point = input.sixPoint;
      return {
        body_markdown: [
          `【${REWRITE_STYLE_LABELS[input.style]}版】${point.hook}`,
          point.pain,
          point.solution,
          point.evidence,
          point.turn,
          point.action,
          `（离线夹具：${input.style}）`,
        ].join('\n'),
        estimated_duration_sec: 35 + (sequence % 3) * 5,
      };
    },
    async metadata(_input: RewriteMetadataInput) {
      return {
        titles: [
          { title: '三小时的真实一天', style: 'result' as const },
          { title: '为什么越忙越乱？', style: 'question' as const },
          { title: '门店动线：被忽略的细节', style: 'conflict' as const },
        ],
        topics: ['门店动线', '备料', '真实记录'],
      };
    },
    async deaiQa(input) {
      return input.text;
    },
    async dedupRewrite(input) {
      return `${input.text}\n换一种讲法：先交代结果，再补现场细节。`;
    },
  };
}

export const command = defineCommand({
  path: ['sheet', 'rewrite'],
  summary: '六点改写/评论融合/过检/评分/标题；人工定稿（V22-RWD1）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--sheet <sheet_id>', '制片单 ID');
    cmd.option('--account <id>', '账号 ID（缺省自动定位）');
    cmd.option('--style <style>', '定稿版本：oral|insight|story（配合 --finalize）');
    cmd.option('--finalize', '人工定稿：写入 script_final.md 与 sheet');
    cmd.option('--title-index <n>', '标题候选下标（默认 0）');
    cmd.option('--force', '已推进后覆盖不同定稿（默认拒绝）');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as {
        account?: string;
        sheet?: string;
        style?: string;
        finalize?: boolean;
        titleIndex?: string;
        force?: boolean;
      };
      sheetRewriteFlags.account = opts.account;
      sheetRewriteFlags.sheet = opts.sheet ?? '';
      sheetRewriteFlags.style = opts.style;
      sheetRewriteFlags.finalize = opts.finalize === true;
      sheetRewriteFlags.titleIndex = opts.titleIndex;
      sheetRewriteFlags.force = opts.force === true;
    });
  },
  async run(_argv, ctx) {
    const fixture =
      ctx.env['MEDIADESK_REWRITE_FIXTURE'] === '1' || ctx.env['MEDIADESK_OFFLINE'] === '1';
    if (sheetRewriteFlags.finalize) {
      const style = parseStyle(sheetRewriteFlags.style);
      if (style === undefined) {
        throw new MdeskError('MD_REWRITE_INVALID', '定稿需要 --style oral|insight|story', {
          remediation: '使用 --finalize --style oral',
          details: { field: 'style' },
        });
      }
      const titleIndex =
        sheetRewriteFlags.titleIndex === undefined ? 0 : Number(sheetRewriteFlags.titleIndex);
      if (!Number.isInteger(titleIndex) || titleIndex < 0) {
        throw new MdeskError('MD_REWRITE_INVALID', 'title-index 必须为非负整数', {
          details: { field: 'title_index' },
        });
      }
      const accountId =
        sheetRewriteFlags.account ?? (await findRewriteAccount(ctx.root, sheetRewriteFlags.sheet));
      const result = await finalizeRewrite({
        root: ctx.root,
        accountId,
        sheetId: sheetRewriteFlags.sheet,
        style,
        titleIndex,
        ...(sheetRewriteFlags.force ? { force: true } : {}),
      });
      return {
        data: {
          accountId: result.accountId,
          sheetId: result.sheetId,
          style: result.style,
          title: result.title,
          scriptFinalPath: result.scriptFinalPath,
          status: result.status,
        },
        human: [`已定稿 ${REWRITE_STYLE_LABELS[style]}版：${result.title}`, `写入 script_final.md（${result.sheetId}）`].join('\n'),
      };
    }
    if (!fixture) {
      throw new MdeskError('MD_MODEL_NOT_FOUND', '真实改写模型尚未接入', {
        exitCode: 5,
        remediation: '设置 MEDIADESK_REWRITE_FIXTURE=1 使用离线夹具，或等待真实 provider 适配',
      });
    }
    if (sheetRewriteFlags.account === undefined) {
      throw new MdeskError('MD_REWRITE_INVALID', '生成改写报告需要 --account', {
        remediation: '使用 --account <id>（或先用 --finalize 时由 sheet 定位）',
        details: { field: 'account_id' },
      });
    }
    const result = await runRewrite({
      root: ctx.root,
      accountId: sheetRewriteFlags.account,
      sheetId: sheetRewriteFlags.sheet,
      engine: createRewriteFixtureEngine(),
    });
    return {
      data: {
        accountId: result.report.account_id,
        sheetId: result.report.sheet_id,
        reportPath: result.reportPath,
        sixPoint: result.report.six_point,
        variants: result.report.variants.map((variant) => ({
          style: variant.style,
          styleLabel: variant.style_label,
          deaiPassed: variant.deai_passed,
          dedupMaxSimilarity: variant.dedup_max_similarity,
        })),
        review: result.report.review,
        score: result.report.score,
        titles: result.report.titles,
        topics: result.report.topics,
        cacheHit: result.report.cache_hit,
      },
      human: [
        `已生成改写报告：${result.reportPath}`,
        `过检风险 ${result.report.review.risks.length} 项；评分 ${result.report.score.total}/100（不代表爆款承诺）`,
        `标题候选 ${result.report.titles.length} 个；定稿使用 --finalize --style oral|insight|story`,
      ].join('\n'),
    };
  },
});
