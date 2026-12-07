import type {
  DeconstructReport,
  DeconstructScore,
  DeconstructSourceKind,
  DeconstructVariant,
  DeconstructVariantStyle,
} from '@mediadesk/core';
import type { AuthorizedComment } from '@mediadesk/core';

export type {
  AuthorizedComment,
  DeconstructReport,
  DeconstructScore,
  DeconstructSourceKind,
  DeconstructVariant,
  DeconstructVariantStyle,
};

export interface DeconstructSegment {
  start_ms: number;
  end_ms: number;
  text: string;
}

export interface DeconstructSource {
  kind: DeconstructSourceKind;
  accountId: string;
  sheetId: string;
  /** 逐字稿来源段（毫秒）；来自 ASR 或用户授权导出。 */
  segments: DeconstructSegment[];
  durationMs: number;
  /** 时间轴来源；缺省视为 exact（授权导出通常为精确时间）。 */
  timingMode?: 'exact' | 'estimated';
  /** 源内容哈希；缓存键组成部分。 */
  sourceHash: string;
  /** 仅授权评论（官方 API/用户导出）。 */
  comments: AuthorizedComment[];
}

export interface DeconstructAnalysisInput {
  accountId: string;
  sheetId: string;
  transcript: {
    segments: DeconstructSegment[];
    text: string;
  };
  comments: AuthorizedComment[];
  systemPrompt: string;
  signal?: AbortSignal;
}

export interface DeconstructAnalysis {
  hook: { text: string; start_ms: number; end_ms: number; why: string };
  structure: Array<{
    role: 'hook' | 'setup' | 'conflict' | 'evidence' | 'turn' | 'cta' | 'other';
    start_ms: number;
    end_ms: number;
    summary: string;
    quote: string;
  }>;
  emotion_turns: Array<{
    at_ms: number;
    emotion: 'curiosity' | 'tension' | 'empathy' | 'relief' | 'urgency' | 'neutral';
    reason: string;
    quote: string;
  }>;
  conversion: { cta: string | null; design: string };
  reuse_suggestions: string[];
}

/** 分析引擎：LLM 注入式实现；测试用离线 fake。 */
export interface DeconstructEngine {
  analyze(input: DeconstructAnalysisInput): Promise<DeconstructAnalysis>;
}

/** 7 天缓存接口（#38 合并后适配）；未注入时仅内存/不缓存。 */
export interface DeconstructCacheStore {
  get(key: string): Promise<unknown | undefined>;
  set(key: string, value: unknown): Promise<void>;
}

/** 积分账本接口（#38 合并后适配）；未注入时不计费。 */
export interface DeconstructCreditLedger {
  reserve(input: { taskId: string; units: number }): Promise<{ id: string; units: number }>;
  commit(reservation: { id: string; units: number }): Promise<void>;
  rollback(reservation: { id: string; units: number }): Promise<void>;
}

export interface DeconstructOptions {
  root: string;
  accountId: string;
  sheetId: string;
  engine: DeconstructEngine;
  /** 可选的 3 版新稿引擎；提供时生成 variants/ 并写评分。 */
  variantEngine?: import('./variants.js').DeconstructVariantEngine;
  /** 3 版风格顺序；默认 oral/insight/story。 */
  variantStyles?: readonly DeconstructVariantStyle[];
  /** 去 AI 味黑名单；缺省读取仓库 config/deai_blacklist.json。 */
  deaiBlacklist?: import('@mediadesk/core').DeaiBlacklist;
  /** 3 版生成失败重试次数；默认 1。 */
  variantMaxRetries?: number;
  /** 直接提供源（已解析 asr.json / 授权导出）；缺省时从 sheet.step4_asr 读取。 */
  source?: DeconstructSource;
  comments?: AuthorizedComment[];
  systemPrompt?: string;
  cache?: DeconstructCacheStore;
  credits?: DeconstructCreditLedger;
  /** 预扣单位；缺省 DECONSTRUCT_DEFAULT_CREDIT_UNITS（2，与 #38 成本表一致）。 */
  creditUnits?: number;
  now?: () => Date;
  appDir?: string;
  signal?: AbortSignal;
}

export interface DeconstructResult {
  reportPath: string;
  report: DeconstructReport;
}
