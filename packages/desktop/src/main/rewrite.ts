import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  CreditsLedger,
  creditCostFor,
  DEFAULT_CREDIT_COSTS,
} from '@mediadesk/credits';
import {
  MdeskError,
  acquireAccountLock,
  atomicWriteJson,
  finalizeRewrite,
  parseHandbook,
  parseRewriteReport,
  parseSheet,
  resolveAccountPath,
  runRewrite,
  rewriteReportPath,
  transitionSheet,
  type RewriteEngine,
  type RewriteReport,
  type RewriteStyle,
} from '@mediadesk/core';
import type {
  RewriteFinalizeInput,
  RewriteFinalizeResultDto,
  RewriteReportDto,
  RewriteRunInput,
  RewriteSixPointDto,
  RewriteVariantDto,
  RewriteReviewDto,
  RewriteScoreDto,
  RewriteTitleDto,
  RewriteTopicDto,
  RewriteCreditsDto,
  RewriteCommentInput,
} from '../shared/ipc.js';

export const REWRITE_CACHE_DIR = 'rewrite-cache';

/** 7 天文件缓存：命中免扣；键含账号/制片单/模型/内容/评论。 */
export class FileRewriteCache {
  constructor(
    private readonly dir: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private pathFor(key: string): string {
    if (!/^[a-f0-9]{64}$/.test(key)) {
      throw new MdeskError('MD_REWRITE_INVALID', '缓存键非法', { details: { field: 'cache_key' } });
    }
    return join(this.dir, `${key}.json`);
  }

  async get(key: string): Promise<unknown | undefined> {
    const path = this.pathFor(key);
    let raw: string;
    try {
      raw = await readFile(path, 'utf8');
    } catch {
      return undefined;
    }
    let value: unknown;
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      await rm(path, { force: true }).catch(() => undefined);
      return undefined;
    }
    const record = value as { created_at?: unknown };
    if (typeof record.created_at === 'string') {
      const expires = Date.parse(record.created_at) + 7 * 24 * 60 * 60 * 1000;
      if (expires <= this.now().getTime()) {
        await rm(path, { force: true }).catch(() => undefined);
        return undefined;
      }
    }
    return value;
  }

  async set(key: string, value: unknown): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await atomicWriteJson(this.pathFor(key), value);
  }
}

/** 改写离线 fixture 引擎：确定性六点/三版/标题；数字来自源，不联网。 */
export function createRewriteFixtureEngine(): RewriteEngine {
  let sequence = 0;
  return {
    async decompose(input) {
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
    async rewrite(input) {
      sequence += 1;
      const point = input.sixPoint;
      const label = input.style === 'oral' ? '口语' : input.style === 'insight' ? '干货' : '故事';
      return {
        body_markdown: [
          `【${label}版】${point.hook}`,
          point.pain,
          point.solution,
          point.evidence,
          point.turn,
          point.action,
        ].join(String.fromCharCode(10)),
        estimated_duration_sec: 35 + (sequence % 3) * 5,
      };
    },
    async metadata() {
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

export interface RewriteDataOptions {
  root: string;
  appDir: string;
  now?: () => Date;
}

function sixPointDto(report: RewriteReport): RewriteSixPointDto {
  return report.six_point;
}

function toVariantDto(variant: RewriteReport['variants'][number]): RewriteVariantDto {
  return {
    style: variant.style,
    styleLabel: variant.style_label,
    sixPoint: variant.six_point,
    bodyMarkdown: variant.body_markdown,
    estimatedDurationSec: variant.estimated_duration_sec,
    deaiPassed: variant.deai_passed,
    dedupMaxSimilarity: variant.dedup_max_similarity,
  };
}

function toReviewDto(report: RewriteReport): RewriteReviewDto {
  return {
    passed: report.review.passed,
    risks: report.review.risks,
    disclaimer: report.review.disclaimer,
    modelReviewed: report.review.model_reviewed,
    checkedAt: report.review.checked_at,
  };
}

function toScoreDto(report: RewriteReport): RewriteScoreDto {
  return {
    total: report.score.total,
    items: report.score.items,
    disclaimer: report.score.disclaimer,
  };
}

function toTitleDto(report: RewriteReport): RewriteTitleDto[] {
  return report.titles.map((entry) => ({ title: entry.title, style: entry.style }));
}

function toTopicDto(report: RewriteReport): RewriteTopicDto[] {
  return report.topics.map((topic) => ({ topic }));
}

export class RewriteData {
  private readonly root: string;
  private readonly appDir: string;
  private readonly now: () => Date;

  constructor(options: RewriteDataOptions) {
    this.root = options.root;
    this.appDir = options.appDir;
    this.now = options.now ?? (() => new Date());
  }

  private ledger(): CreditsLedger {
    return new CreditsLedger({ appDir: this.appDir, now: this.now });
  }

  private async creditsDto(accountId: string, cacheHit: boolean): Promise<RewriteCreditsDto> {
    const ledger = this.ledger();
    const summary = await ledger.getSummary(accountId);
    const transactions = await ledger.listTransactions({ platformAccountId: accountId });
    const recent = transactions
      .filter((entry) => entry.note.includes('rewrite') || entry.note === 'reserve' || entry.note === 'consume' || entry.note === 'refund')
      .slice(-10)
      .map((entry) => ({
        transactionId: entry.transaction_id,
        type: entry.type,
        units: entry.units,
        balanceAfter: entry.balance_after,
        note: entry.note,
        createdAt: entry.created_at,
      }));
    return {
      balance: summary.balance,
      cacheHit,
      disclaimer: summary.disclaimer,
      recent,
    };
  }

  private async toReportDto(report: RewriteReport, cacheHit: boolean): Promise<RewriteReportDto> {
    return {
      accountId: report.account_id,
      sheetId: report.sheet_id,
      sourceKind: report.source_kind,
      commentsUsed: report.comments_used,
      sixPoint: sixPointDto(report),
      variants: report.variants.map(toVariantDto),
      review: toReviewDto(report),
      score: toScoreDto(report),
      titles: toTitleDto(report),
      topics: toTopicDto(report),
      cacheHit,
      createdAt: report.created_at,
      credits: await this.creditsDto(report.account_id, cacheHit),
    };
  }

  async readReport(accountId: string, sheetId: string): Promise<RewriteReportDto> {
    const path = rewriteReportPath(this.root, accountId, sheetId);
    const raw = await readFile(path, 'utf8').catch((error: unknown) => {
      throw new MdeskError('MD_REWRITE_REPORT_INVALID', 'rewrite_report 不存在或不可读', {
        cause: error,
        remediation: '先运行改写生成报告',
        details: { field: 'rewrite_report' },
      });
    });
    let report: RewriteReport;
    try {
      report = parseRewriteReport(JSON.parse(raw) as unknown);
    } catch (error) {
      throw new MdeskError('MD_REWRITE_REPORT_INVALID', 'rewrite_report 非法', {
        cause: error,
        details: { field: 'rewrite_report' },
      });
    }
    if (report.account_id !== accountId || report.sheet_id !== sheetId) {
      throw new MdeskError('MD_REWRITE_REPORT_INVALID', 'rewrite_report 归属与目标不一致', {
        details: {
          report_account_id: report.account_id,
          report_sheet_id: report.sheet_id,
        },
      });
    }
    return this.toReportDto(report, report.cache_hit);
  }

  async run(input: RewriteRunInput): Promise<RewriteReportDto> {
    const ledger = this.ledger();
    // 首次使用领取试用（幂等），保证离线也能跑通预扣/结算。
    await ledger.claimTrial(input.accountId);
    const creditUnits = creditCostFor(DEFAULT_CREDIT_COSTS, 'rewrite');
    const credits = {
      reserve: async (value: { taskId: string; units: number }) => {
        const result = await ledger.reserve({
          taskId: value.taskId,
          taskType: 'rewrite',
          units: value.units,
          platformAccountId: input.accountId,
        });
        return result.cacheHit
          ? { id: `cache_${value.taskId}`, units: 0 }
          : { id: value.taskId, units: result.units };
      },
      commit: async (reservation: { id: string; units: number }) => {
        if (reservation.units === 0) {
          return;
        }
        await ledger.consume({ taskId: reservation.id, platformAccountId: input.accountId });
      },
      rollback: async (reservation: { id: string; units: number }) => {
        if (reservation.units === 0) {
          return;
        }
        await ledger.refund({ taskId: reservation.id, platformAccountId: input.accountId });
      },
    };
    const result = await runRewrite({
      root: this.root,
      accountId: input.accountId,
      sheetId: input.sheetId,
      engine: createRewriteFixtureEngine(),
      ...(input.sourceText === undefined ? {} : { sourceText: input.sourceText }),
      ...(input.comments === undefined
        ? {}
        : { comments: input.comments.map((comment: RewriteCommentInput) => comment) }),
      cache: new FileRewriteCache(join(this.appDir, REWRITE_CACHE_DIR), this.now),
      credits,
      creditUnits,
      now: this.now,
    });
    return this.toReportDto(result.report, result.report.cache_hit);
  }

  async finalize(input: RewriteFinalizeInput): Promise<RewriteFinalizeResultDto> {
    const result = await finalizeRewrite({
      root: this.root,
      accountId: input.accountId,
      sheetId: input.sheetId,
      style: input.style,
      ...(input.titleIndex === undefined ? {} : { titleIndex: input.titleIndex }),
      ...(input.force === true ? { force: true } : {}),
      now: this.now,
    });
    // 定稿成功后才推进 1_brief → 2_scripted（v2.1 状态机）；未定稿不推进。
    const status = await this.advanceToScripted(input.accountId, input.sheetId);
    return {
      accountId: result.accountId,
      sheetId: result.sheetId,
      style: result.style,
      title: result.title,
      scriptFinalPath: result.scriptFinalPath,
      status,
    };
  }

  /** 在账号锁内重读 sheet，仅当 1_brief 且状态机校验通过时推进到 2_scripted。 */
  private async advanceToScripted(accountId: string, sheetId: string): Promise<string> {
    const lock = await acquireAccountLock({
      root: this.root,
      accountId,
      command: 'desktop rewrite finalize',
      now: this.now,
    });
    try {
      const sheetPath = resolveAccountPath(
        this.root,
        accountId,
        `sheets/${sheetId}/sheet.json`,
        'sheet',
      );
      const sheet = parseSheet(JSON.parse(await readFile(sheetPath, 'utf8')) as unknown);
      if (sheet.status !== '1_brief') {
        return sheet.status;
      }
      // 状态机要求 Step 1 已人工确认且 goal 明确；不满足时只保留定稿、不推进。
      if (
        sheet.step1_brief.confirmed_at === null ||
        sheet.step1_brief.confirmed_at === undefined ||
        sheet.step1_brief.goal_type === null ||
        sheet.step1_brief.goal_type === undefined
      ) {
        return sheet.status;
      }
      const handbook = parseHandbook(
        JSON.parse(
          await readFile(resolveAccountPath(this.root, accountId, 'handbook.json', 'handbook'), 'utf8'),
        ) as unknown,
      );
      const updated = await transitionSheet({
        root: this.root,
        sheet,
        handbook,
        target: '2_scripted',
        now: this.now,
      });
      await atomicWriteJson(sheetPath, updated);
      return updated.status;
    } finally {
      await lock.release().catch(() => undefined);
    }
  }

  /** 与拆解页联动：读取拆解报告的钩子/逐字稿作为改写源（授权输入）。 */
  async sourceFromDeconstruct(
    accountId: string,
    sheetId: string,
  ): Promise<{ text: string; comments: RewriteCommentInput[] }> {
    const path = resolveAccountPath(
      this.root,
      accountId,
      `sheets/${sheetId}/deconstruct_report.json`,
      'deconstruct_report',
    );
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(path, 'utf8')) as unknown;
    } catch (error) {
      throw new MdeskError('MD_REWRITE_INVALID', '拆解报告不存在或不可读', {
        cause: error,
        remediation: '先在拆解页生成报告',
        details: { sheet_id: sheetId },
      });
    }
    const record = raw as { transcript?: { text?: unknown } };
    const text = typeof record.transcript?.text === 'string' ? record.transcript.text.trim() : '';
    if (text.length === 0) {
      throw new MdeskError('MD_REWRITE_INVALID', '拆解报告缺少逐字稿', {
        details: { sheet_id: sheetId },
      });
    }
    return { text, comments: [] };
  }

  /** 读取 handbook 人设（UI 展示）；缺失返回 null。 */
  async persona(accountId: string): Promise<{ role: string; targetAudience: string } | null> {
    try {
      const handbook = parseHandbook(
        JSON.parse(
          await readFile(resolveAccountPath(this.root, accountId, 'handbook.json', 'handbook'), 'utf8'),
        ) as unknown,
      );
      return { role: handbook.persona.role, targetAudience: handbook.persona.target_audience };
    } catch {
      return null;
    }
  }
}

export type { RewriteStyle };
