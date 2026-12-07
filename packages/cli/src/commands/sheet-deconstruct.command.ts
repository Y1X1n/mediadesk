import {
  deconstruct,
  readDeconstructReport,
  type AuthorizedComment,
  type DeconstructAnalysis,
  type DeconstructEngine,
} from '@mediadesk/deconstruct';
import { MdeskError, loadPromptTemplate } from '@mediadesk/core';
import type { Command } from 'commander';
import { defineCommand } from '../define.js';

interface SheetDeconstructFlags {
  account: string;
  sheet: string;
  comments: string | undefined;
  url: string | undefined;
  show: boolean;
}

const flags: SheetDeconstructFlags = {
  account: '',
  sheet: '',
  comments: undefined,
  url: undefined,
  show: false,
};

/** 离线 fixture 引擎：引用逐字稿原文，不编造数字/评论。 */
export function createDeconstructFixtureEngine(): DeconstructEngine {
  return {
    async analyze(input): Promise<DeconstructAnalysis> {
      const first = input.transcript.segments[0];
      const last = input.transcript.segments[input.transcript.segments.length - 1];
      const quote = (index: number): string =>
        input.transcript.segments[index]?.text ?? first?.text ?? '';
      return {
        hook: {
          text: quote(0),
          start_ms: first?.start_ms ?? 0,
          end_ms: first?.end_ms ?? 1000,
          why: '开场直接给出结果，制造反差',
        },
        structure: [
          { role: 'hook', start_ms: first?.start_ms ?? 0, end_ms: first?.end_ms ?? 1000, summary: '结果开场', quote: quote(0) },
          { role: 'conflict', start_ms: first?.end_ms ?? 1000, end_ms: last?.end_ms ?? 2000, summary: '冲突与细节', quote: quote(1) },
          { role: 'turn', start_ms: last?.start_ms ?? 2000, end_ms: last?.end_ms ?? 3000, summary: '行动建议', quote: quote(input.transcript.segments.length - 1) },
        ],
        emotion_turns: input.transcript.segments.length > 1
          ? [{ at_ms: quote(1) === '' ? 0 : (input.transcript.segments[1]?.start_ms ?? 0), emotion: 'tension', reason: '冲突出现', quote: quote(1) }]
          : [],
        conversion: {
          cta: input.transcript.text.includes('关注') ? '关注' : null,
          design: '用问题引导评论，避免硬导流',
        },
        reuse_suggestions: ['用结果开场替换平铺直叙', '保留真实细节与数字'],
      };
    },
  };
}

function parseComments(raw: string | undefined): AuthorizedComment[] {
  if (raw === undefined || raw.trim().length === 0) {
    return [];
  }
  let value: unknown;
  try {
    value = JSON.parse(raw) as unknown;
  } catch {
    throw new MdeskError('MD_DECONSTRUCT_INVALID', '--comments 必须是 JSON 数组', {
      details: { field: 'comments' },
    });
  }
  if (!Array.isArray(value)) {
    throw new MdeskError('MD_DECONSTRUCT_INVALID', '--comments 必须是 JSON 数组', {
      details: { field: 'comments' },
    });
  }
  return value as AuthorizedComment[];
}

export const command = defineCommand({
  path: ['sheet', 'deconstruct'],
  summary: '授权视频/音频拆解：逐字稿/结构/评论痛点/复用建议（V22-DEC1）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--sheet <sheet_id>', '制片单 ID');
    cmd.option('--account <id>', '账号 ID（必填）');
    cmd.option('--comments <json>', '授权评论 JSON 数组（official_api/user_export）');
    cmd.option('--url <url>', '授权导出链接（仅提示；不抓取受保护页面）');
    cmd.option('--show', '仅读取已有 deconstruct_report.json');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as {
        account?: string;
        sheet?: string;
        comments?: string;
        url?: string;
        show?: boolean;
      };
      flags.account = opts.account ?? '';
      flags.sheet = opts.sheet ?? '';
      flags.comments = opts.comments;
      flags.url = opts.url;
      flags.show = opts.show === true;
    });
  },
  async run(_argv, ctx) {
    if (flags.account.length === 0) {
      throw new MdeskError('MD_DECONSTRUCT_INVALID', '需要 --account', {
        details: { field: 'account_id' },
      });
    }
    if (flags.show) {
      const report = await readDeconstructReport(ctx.root, flags.account, flags.sheet);
      return {
        data: report,
        human: [
          `报告：钩子「${report.hook.text}」；结构 ${report.structure.length} 段；复用建议 ${report.reuse_suggestions.length} 条`,
          `时间轴：${report.timing_mode === 'estimated' ? '估算（非精确，镜头切分以原片为准）' : '精确'}`,
        ].join('\n'),
      };
    }
    if (flags.url !== undefined) {
      throw new MdeskError('MD_DECONSTRUCT_SOURCE_UNAVAILABLE', '不抓取网页/受保护链接', {
        exitCode: 4,
        remediation: '请上传自有/授权文件，或提供用户导出的字幕/评论；链接仅接受官方 API 可取内容',
        details: { url: flags.url },
      });
    }
    const fixture =
      ctx.env['MEDIADESK_DECONSTRUCT_FIXTURE'] === '1' || ctx.env['MEDIADESK_OFFLINE'] === '1';
    if (!fixture) {
      throw new MdeskError('MD_MODEL_NOT_FOUND', '真实拆解模型尚未接入', {
        exitCode: 5,
        remediation: '设置 MEDIADESK_DECONSTRUCT_FIXTURE=1 使用离线夹具，或等待真实 provider 适配',
      });
    }
    // 提示词只读仓库模板，用户数据不进提示词常量。
    await loadPromptTemplate('script_writer.md').catch(() => '');
    const comments = parseComments(flags.comments);
    const { report, reportPath } = await deconstruct({
      root: ctx.root,
      accountId: flags.account,
      sheetId: flags.sheet,
      engine: createDeconstructFixtureEngine(),
      comments,
    });
    return {
      data: {
        reportPath,
        accountId: report.account_id,
        sheetId: report.sheet_id,
        sourceKind: report.source_kind,
        durationMs: report.duration_ms,
        timingMode: report.timing_mode ?? 'exact',
        transcriptChars: report.transcript.chars,
        segments: report.transcript.segments.length,
        hook: report.hook,
        structure: report.structure,
        emotionTurns: report.emotion_turns,
        conversion: report.conversion,
        commentsUsed: report.comments_used,
        painPoints: report.pain_points,
        reuseSuggestions: report.reuse_suggestions,
        cacheHit: report.cache_hit,
      },
      human: [
        `已生成拆解报告：${reportPath}`,
        `逐字稿 ${report.transcript.segments.length} 段 / ${report.transcript.chars} 字；结构 ${report.structure.length} 段`,
        `时间轴：${(report.timing_mode ?? 'exact') === 'estimated' ? '估算（非精确，镜头切分以原片为准）' : '精确'}`,
        `评论痛点 ${report.pain_points.length} 条；复用建议 ${report.reuse_suggestions.length} 条`,
      ].join('\n'),
    };
  },
});
