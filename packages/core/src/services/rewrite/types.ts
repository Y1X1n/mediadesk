import { MdeskError } from '../../errors.js';
import type {
  AuthorizedComment,
  RewriteRisk,
  RewriteReview,
  RewriteSixPoint,
  RewriteStyle,
  RewriteTitleCandidate,
} from '../../schema/rewrite.js';
import type { DeaiQaInput, DedupRewriteInput } from '../script/types.js';

export interface RewriteDecomposeInput {
  accountId: string;
  sheetId: string;
  /** 待改写原文（sheet 已确认的故事或授权文本）。 */
  text: string;
  /** 仅授权评论；未授权来源在入口即被拒绝。 */
  comments: AuthorizedComment[];
  systemPrompt: string;
  signal?: AbortSignal;
}

export interface RewriteBodyInput {
  accountId: string;
  sheetId: string;
  sixPoint: RewriteSixPoint;
  style: RewriteStyle;
  systemPrompt: string;
  signal?: AbortSignal;
}

export interface RewriteBody {
  body_markdown: string;
  estimated_duration_sec: number;
}

export interface RewriteMetadataInput {
  accountId: string;
  sheetId: string;
  sixPoint: RewriteSixPoint;
  systemPrompt: string;
  signal?: AbortSignal;
}

export interface RewriteMetadata {
  titles: RewriteTitleCandidate[];
  topics: string[];
}

export interface RewriteModelReviewInput {
  accountId: string;
  sheetId: string;
  text: string;
  systemPrompt: string;
  signal?: AbortSignal;
}

/** 改写引擎：拆解/三版/标题话题可选模型复核；deai/dedup 复用 #18 接口。 */
export interface RewriteEngine {
  /** 兼容 #18 引擎形状；改写流程不直接调用，可传占位实现。 */
  generate?(input: import('../script/types.js').ScriptGenerateInput): Promise<import('../script/types.js').GeneratedScript>;
  decompose(input: RewriteDecomposeInput): Promise<RewriteSixPoint>;
  rewrite(input: RewriteBodyInput): Promise<RewriteBody>;
  metadata(input: RewriteMetadataInput): Promise<RewriteMetadata>;
  /** 可选模型复核；未实现时仅本地规则。 */
  review?(input: RewriteModelReviewInput): Promise<RewriteRisk[]>;
  deaiQa(input: DeaiQaInput): Promise<string>;
  dedupRewrite(input: DedupRewriteInput): Promise<string>;
}

export interface RewriteReservation {
  id: string;
  units: number;
}

/** 积分账本可选注入（#38 合并后适配）；未注入时不做计费。 */
export interface RewriteCreditLedger {
  reserve(input: { taskId: string; units: number }): Promise<RewriteReservation>;
  commit(reservation: RewriteReservation): Promise<void>;
  rollback(reservation: RewriteReservation): Promise<void>;
}

/** 7 天缓存可选注入（#38 合并后适配）。 */
export interface RewriteCacheStore {
  get(key: string): Promise<unknown | undefined>;
  set(key: string, value: unknown): Promise<void>;
}

export interface RunRewriteOptions {
  root: string;
  accountId: string;
  sheetId: string;
  engine: RewriteEngine;
  /** 覆盖原文；默认读取 sheet.step1_brief.core_story。 */
  sourceText?: string;
  comments?: AuthorizedComment[];
  systemPrompt?: string;
  /** 本地规则阈值；默认复用 #18 DEDUP_THRESHOLD。 */
  dedupThreshold?: number;
  cache?: RewriteCacheStore;
  credits?: RewriteCreditLedger;
  now?: () => Date;
  appDir?: string;
  signal?: AbortSignal;
  /** 模型/通道版本，参与缓存键；更换模型不会串用旧缓存。 */
  modelVersion?: string;
  /** 预扣单位；缺省 REWRITE_DEFAULT_CREDIT_UNITS（2，与 #38 成本表一致）。 */
  creditUnits?: number;
}

export interface RunRewriteResult {
  reportPath: string;
  report: import('../../schema/rewrite.js').RewriteReport;
}

export interface FinalizeRewriteOptions {
  root: string;
  accountId: string;
  sheetId: string;
  style: RewriteStyle;
  /** 标题下标（report.titles）。默认 0。 */
  titleIndex?: number;
  /** 已推进（非 1_brief）后覆盖已存在的不同定稿需显式 force。 */
  force?: boolean;
  now?: () => Date;
}

export interface FinalizeRewriteResult {
  accountId: string;
  sheetId: string;
  style: RewriteStyle;
  title: string;
  scriptFinalPath: string;
  status: string;
}

export function rewriteError(
  code: 'MD_REWRITE_INVALID' | 'MD_REWRITE_ENGINE_FAILED' | 'MD_REWRITE_REVIEW_FAILED' | 'MD_REWRITE_REPORT_INVALID',
  message: string,
  options: { remediation?: string; details?: unknown; cause?: unknown } = {},
): MdeskError {
  return new MdeskError(code, message, {
    ...(options.remediation === undefined ? {} : { remediation: options.remediation }),
    ...(options.details === undefined ? {} : { details: options.details }),
    ...(options.cause === undefined ? {} : { cause: options.cause }),
  });
}

export type { RewriteReview };
