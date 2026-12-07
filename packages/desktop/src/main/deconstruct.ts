import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  CreditsLedger,
  creditCostFor,
  DEFAULT_CREDIT_COSTS,
} from '@mediadesk/credits';
import {
  MdeskError,
  atomicWriteJson,
  createSheet,
  loadDeaiBlacklist,
  parseDeconstructReport,
  parseHandbook,
  parseSheet,
  resolveAccountPath,
  type DeconstructReport,
} from '@mediadesk/core';
import {
  deconstruct,
  readDeconstructReport,
  type DeconstructAnalysis,
  type DeconstructCacheStore,
  type DeconstructCreditLedger,
  type DeconstructEngine,
  type DeconstructVariantEngine,
} from '@mediadesk/deconstruct';
import type {
  DeconstructCreateSheetInput,
  DeconstructReportDto,
  DeconstructScoreDto,
  DeconstructVariantDto,
} from '../shared/ipc.js';

export const DECONSTRUCT_CACHE_DIR = 'deconstruct-cache';

/** 文件缓存：每条报告一个 JSON；7 天过期由报告 cache_expires_at 判定。 */
export class FileDeconstructCache implements DeconstructCacheStore {
  constructor(
    private readonly dir: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private pathFor(key: string): string {
    if (!/^[a-f0-9]{64}$/.test(key)) {
      throw new MdeskError('MD_DECONSTRUCT_CACHE_INVALID', '缓存键非法', {
        details: { field: 'cache_key' },
      });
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
    const record = value as { cache_expires_at?: unknown };
    if (typeof record.cache_expires_at === 'string') {
      if (Date.parse(record.cache_expires_at) <= this.now().getTime()) {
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

/** 积分适配：把拆解预扣/结算/退回映射到本地账本（#38）。 */
export class LedgerDeconstructCredits implements DeconstructCreditLedger {
  /** reservation.id → 账本 task_id；commit/rollback 以 task_id 关联预扣。 */
  private readonly taskIds = new Map<string, string>();

  constructor(
    private readonly ledger: CreditsLedger,
    private readonly accountId: string,
  ) {}

  async reserve(input: { taskId: string; units: number }): Promise<{ id: string; units: number }> {
    const result = await this.ledger.reserve({
      taskId: input.taskId,
      taskType: 'deconstruct',
      units: input.units,
      platformAccountId: this.accountId,
    });
    if (result.cacheHit) {
      return { id: `cache_${input.taskId}`, units: 0 };
    }
    const id = result.transaction?.transaction_id ?? input.taskId;
    this.taskIds.set(id, input.taskId);
    return { id, units: result.units };
  }

  async commit(reservation: { id: string; units: number }): Promise<void> {
    const taskId = this.taskIds.get(reservation.id);
    if (reservation.units === 0 || taskId === undefined) {
      return;
    }
    await this.ledger.consume({ taskId, platformAccountId: this.accountId });
  }

  async rollback(reservation: { id: string; units: number }): Promise<void> {
    const taskId = this.taskIds.get(reservation.id);
    if (reservation.units === 0 || taskId === undefined) {
      return;
    }
    await this.ledger.refund({ taskId, platformAccountId: this.accountId });
  }
}

/**
 * 桌面离线拆解引擎：只引用逐字稿原文，不编造；与 CLI fixture 同语义。
 * 3 版按风格给出不同结构，数字全部来自源逐字稿。
 */
export function createFixtureDeconstructEngine(): {
  analysis: DeconstructEngine;
  variants: DeconstructVariantEngine;
} {
  const analysis: DeconstructEngine = {
    async analyze(input): Promise<DeconstructAnalysis> {
      const segments = input.transcript.segments;
      const first = segments[0];
      const second = segments[1] ?? first;
      const last = segments[segments.length - 1] ?? first;
      const quote = (index: number): string => segments[index]?.text ?? first?.text ?? '';
      return {
        hook: {
          text: first?.text ?? '',
          start_ms: first?.start_ms ?? 0,
          end_ms: first?.end_ms ?? 1000,
          why: '开场直接给出结果，制造反差',
        },
        structure: [
          {
            role: 'hook',
            start_ms: first?.start_ms ?? 0,
            end_ms: first?.end_ms ?? 1000,
            summary: '结果开场',
            quote: quote(0),
          },
          {
            role: 'conflict',
            start_ms: second?.start_ms ?? 0,
            end_ms: second?.end_ms ?? 2000,
            summary: '冲突与细节',
            quote: quote(1),
          },
          {
            role: 'turn',
            start_ms: last?.start_ms ?? 0,
            end_ms: last?.end_ms ?? 3000,
            summary: '行动建议',
            quote: quote(segments.length - 1),
          },
        ],
        emotion_turns:
          segments.length > 1
            ? [
                {
                  at_ms: second?.start_ms ?? 0,
                  emotion: 'tension',
                  reason: '冲突出现',
                  quote: quote(1),
                },
              ]
            : [],
        conversion: {
          cta: input.transcript.text.includes('关注') ? '关注' : null,
          design: '用问题引导评论，避免硬导流',
        },
        reuse_suggestions: ['用结果开场替换平铺直叙', '保留真实细节与数字'],
      };
    },
  };
  const variants: DeconstructVariantEngine = {
    async generateVariant(input) {
      const text = input.report.transcript.text;
      const hook = input.report.hook.text;
      const cta = input.report.conversion.cta ?? '评论区说说你的看法。';
      const titleByStyle = {
        oral: `${hook.slice(0, 18)}`,
        insight: '可直接开拍的拆解清单',
        story: '那天的现场，后来我这样改',
      } as const;
      // 正文只复用逐字稿原文 + 不含数字的风格引导，避免重复/新增数字。
      const bodyByStyle = {
        oral: text,
        insight: `一、先把现场讲清楚。\n${text}\n二、结尾用问题引导评论。`,
        story: `${text}\n后来我把这段经历整理成了可复用的步骤。`,
      } as const;
      return {
        title: titleByStyle[input.style],
        hook,
        body_markdown: bodyByStyle[input.style],
        cta,
        estimated_duration_sec: 35 + (input.style === 'story' ? 10 : 0),
      };
    },
    async deaiQa(input) {
      return input.text;
    },
  };
  return { analysis, variants };
}

export interface DeconstructDataOptions {
  root: string;
  appDir: string;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
}

function toVariantDto(variant: NonNullable<DeconstructReport['variants']>[number]): DeconstructVariantDto {
  return {
    variantId: variant.variant_id,
    style: variant.style,
    title: variant.title,
    hook: variant.hook,
    bodyMarkdown: variant.body_markdown,
    cta: variant.cta,
    estimatedDurationSec: variant.estimated_duration_sec,
    deaiPassed: variant.deai?.passed ?? false,
  };
}

function toScoreDto(report: DeconstructReport): DeconstructScoreDto | null {
  if (report.score === undefined) {
    return null;
  }
  return {
    total: report.score.total,
    items: report.score.items.map((item) => ({
      key: item.key,
      score: item.score,
      reason: item.reason,
    })),
    disclaimer: report.score.disclaimer,
  };
}

function toReportDto(report: DeconstructReport, reportFile: string): DeconstructReportDto {
  return {
    accountId: report.account_id,
    sheetId: report.sheet_id,
    sourceKind: report.source_kind,
    durationMs: report.duration_ms,
    timingMode: report.timing_mode === 'estimated' ? 'estimated' : 'exact',
    transcriptChars: report.transcript.chars,
    segments: report.transcript.segments.length,
    hook: report.hook,
    structure: report.structure.map((node) => ({
      role: node.role,
      start_ms: node.start_ms,
      end_ms: node.end_ms,
      summary: node.summary,
      quote: node.quote,
      ...(node.estimated === true ? { estimated: true } : {}),
    })),
    emotionTurns: report.emotion_turns,
    conversion: report.conversion,
    commentsUsed: report.comments_used,
    painPoints: report.pain_points,
    reuseSuggestions: report.reuse_suggestions,
    variants: (report.variants ?? []).map(toVariantDto),
    variantFailures: (report.variant_failures ?? []).map((failure) => ({
      variantId: failure.variant_id,
      style: failure.style,
      code: failure.code,
      message: failure.message,
    })),
    score: toScoreDto(report),
    cacheHit: report.cache_hit,
    cacheExpiresAt: report.cache_expires_at ?? null,
    disclaimer: report.disclaimer,
    createdAt: report.created_at,
    reportFile,
  };
}

export class DeconstructData {
  private readonly root: string;
  private readonly appDir: string;
  private readonly now: () => Date;

  constructor(options: DeconstructDataOptions) {
    this.root = options.root;
    this.appDir = options.appDir;
    this.now = options.now ?? (() => new Date());
  }

  private ledger(): CreditsLedger {
    return new CreditsLedger({ appDir: this.appDir, now: this.now });
  }

  async readReport(accountId: string, sheetId: string): Promise<DeconstructReportDto> {
    const report = await readDeconstructReport(this.root, accountId, sheetId);
    return toReportDto(report, 'deconstruct_report.json');
  }

  async run(accountId: string, sheetId: string): Promise<DeconstructReportDto> {
    // 首次使用自动领取试用积分（幂等），保证离线也能跑通预扣/结算。
    const ledger = this.ledger();
    await ledger.claimTrial(accountId);
    const cost = creditCostFor(DEFAULT_CREDIT_COSTS, 'deconstruct');
    const balance = await ledger.getBalance(accountId);
    if (balance < cost) {
      throw new MdeskError('MD_CREDITS_INSUFFICIENT', '积分不足，无法拆解', {
        remediation: '领取试用或手工授予积分后重试',
        details: { required_units: cost, balance },
      });
    }
    const engine = createFixtureDeconstructEngine();
    const blacklist = await loadDeaiBlacklist(
      process.env['MEDIADESK_DEAI_BLACKLIST'] ?? undefined,
    );
    const result = await deconstruct({
      root: this.root,
      accountId,
      sheetId,
      engine: engine.analysis,
      variantEngine: engine.variants,
      deaiBlacklist: blacklist,
      cache: new FileDeconstructCache(join(this.appDir, DECONSTRUCT_CACHE_DIR), this.now),
      credits: new LedgerDeconstructCredits(ledger, accountId),
      creditUnits: cost,
      now: this.now,
    });
    return toReportDto(result.report, 'deconstruct_report.json');
  }

  /** 加入选题：用拆解报告钩子/逐字稿创建 1_brief 制片单，返回新 sheet。 */
  async createSheetFromReport(input: DeconstructCreateSheetInput): Promise<{ sheetId: string; accountId: string }> {
    const report = await readDeconstructReport(this.root, input.accountId, input.sheetId);
    const idea = `${report.hook.text} ${report.transcript.text}`.trim().slice(0, 2000);
    if (idea.length === 0) {
      throw new MdeskError('MD_DECONSTRUCT_REPORT_INVALID', '拆解报告缺少可用素材', {
        details: { sheet_id: input.sheetId },
      });
    }
    const created = await createSheet({
      root: this.root,
      accountId: input.accountId,
      idea,
      goal: input.goal,
      now: this.now,
    });
    return { sheetId: created.sheetId, accountId: input.accountId };
  }
}

/** 读取 handbook 人设（供 UI 展示/校验；缺失时返回 null）。 */
export async function readHandbookPersona(
  root: string,
  accountId: string,
): Promise<{ role: string; targetAudience: string } | null> {
  try {
    const handbook = parseHandbook(
      JSON.parse(
        await readFile(resolveAccountPath(root, accountId, 'handbook.json', 'handbook'), 'utf8'),
      ) as unknown,
    );
    return { role: handbook.persona.role, targetAudience: handbook.persona.target_audience };
  } catch {
    return null;
  }
}

export { parseDeconstructReport, parseSheet };
