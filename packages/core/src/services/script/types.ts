import type { Handbook } from '../../schema/handbook.js';
import type { ScriptAngle, ScriptVariant, ScriptVariantId } from '../../schema/script-variant.js';
import type { ScriptVersion, ScriptVersionIndex } from '../../schema/script-version.js';
import type { Sheet } from '../../schema/sheet.js';

export interface GeneratedScript {
  title: string;
  hook: string;
  body_markdown: string;
  cta: string;
  estimated_duration_sec: number;
}

export interface ScriptGenerateInput {
  accountId: string;
  sheetId: string;
  variantId: ScriptVariantId;
  angle: ScriptAngle;
  attempt: number;
  systemPrompt: string;
  untrustedContext: string;
  sheet: Sheet;
  handbook: Handbook;
  signal?: AbortSignal;
}

export interface DeaiQaInput {
  accountId: string;
  sheetId: string;
  text: string;
  blacklistHits: string[];
  catchphrases: string[];
  systemPrompt: string;
  signal?: AbortSignal;
}

export interface DedupRewriteInput {
  accountId: string;
  sheetId: string;
  text: string;
  maxSimilarity: number;
  matchedSheetIds: string[];
  systemPrompt: string;
  signal?: AbortSignal;
}

/** 真实 provider 适配器与离线 fixture 均实现此接口。 */
export interface ScriptGenerationEngine {
  generate(input: ScriptGenerateInput): Promise<GeneratedScript>;
  deaiQa(input: DeaiQaInput): Promise<string>;
  dedupRewrite(input: DedupRewriteInput): Promise<string>;
}

export interface ScriptBudgetOptions {
  limitCny: number;
  appDir?: string;
  now?: () => Date;
}

export interface GenerateScriptVariantsOptions {
  root: string;
  accountId: string;
  sheetId: string;
  engine: ScriptGenerationEngine;
  angles?: readonly ScriptAngle[];
  maxRetries?: number;
  budget?: ScriptBudgetOptions;
  appDir?: string;
  now?: () => Date;
  /** 自定义提示词目录（测试可注入）；默认仓库 prompts/。 */
  promptsDir?: string;
  signal?: AbortSignal;
}

export interface ScriptVariantArtifact {
  variant: ScriptVariant;
  markdownPath: string;
  variantPath: string;
}

export interface ScriptVariantFailure {
  variantId: ScriptVariantId;
  angle: ScriptAngle;
  code: string;
  message: string;
}

export interface GenerateScriptVariantsResult {
  accountId: string;
  sheetId: string;
  requested: number;
  generated: number;
  variants: ScriptVariantArtifact[];
  failures: ScriptVariantFailure[];
}

export interface SelectScriptOptions {
  root: string;
  sheetId: string;
  accountId?: string;
  variantId: ScriptVariantId;
  now?: () => Date;
}

export interface SelectScriptResult {
  accountId: string;
  sheetId: string;
  variantId: ScriptVariantId;
  scriptFinalPath: string;
  status: '2_scripted';
}
export interface RecordScriptVersionInput {
  root: string;
  accountId: string;
  sheetId: string;
  /** model：模型初稿；human：人工修改。 */
  origin: 'model' | 'human';
  author: string;
  content: string;
  factRefs?: string[];
  parentVersionId?: string | null;
  /**
   * 迟到闸门：模型任务启动时捕获的 revision。
   * 若之后已有更新的人工版本，本次模型结果丢弃，不覆盖人工稿。
   */
  expectedRevision?: number;
  now?: () => Date;
}

export interface RecordScriptVersionResult {
  dropped: boolean;
  reason: string | null;
  index: ScriptVersionIndex;
  version: ScriptVersion | null;
}

export interface FactChange {
  fact: string;
  missing_numbers: string[];
}

export interface SelectVersionResult {
  index: ScriptVersionIndex;
  version: ScriptVersion;
}
