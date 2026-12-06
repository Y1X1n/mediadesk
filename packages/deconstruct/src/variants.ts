import { MdeskError, numbersGrounded } from '@mediadesk/core';
import type {
  DeconstructReport,
  DeconstructScore,
  DeconstructVariant,
  DeconstructVariantStyle,
} from '@mediadesk/core';

export const DECONSTRUCT_STYLES: readonly DeconstructVariantStyle[] = ['oral', 'insight', 'story'];

export interface DeconstructVariantInput {
  report: DeconstructReport;
  style: DeconstructVariantStyle;
  variantId: 'v1' | 'v2' | 'v3';
  /** handbook 人设（角色/受众/口头禅），用于口吻一致。 */
  persona: { role: string; targetAudience: string };
  attempt: number;
  systemPrompt: string;
  signal?: AbortSignal;
}

export interface DeconstructVariantDraft {
  title: string;
  hook: string;
  body_markdown: string;
  cta: string;
  estimated_duration_sec: number;
}

/** 3 版生成引擎：与 #18 同形状，可注入 fake/真实模型。 */
export interface DeconstructVariantEngine {
  generateVariant(input: DeconstructVariantInput): Promise<DeconstructVariantDraft>;
  /** 去 AI 味复用 #18 接口形状（deaiQa）。 */
  deaiQa(input: {
    accountId: string;
    sheetId: string;
    text: string;
    blacklistHits: string[];
    catchphrases: string[];
    systemPrompt: string;
    signal?: AbortSignal;
  }): Promise<string>;
}

export interface DeconstructVariantFailure {
  variantId: 'v1' | 'v2' | 'v3';
  style: DeconstructVariantStyle;
  code: string;
  message: string;
}

const STYLE_HINTS: Record<DeconstructVariantStyle, string> = {
  oral: '口语化：短句、第一人称、像和熟人聊天，保留真实细节。',
  insight: '干货型：先给结论/清单，再逐条解释可操作步骤，数字与事实来自源。',
  story: '故事型：从具体场景和人物起笔，冲突→转折→行动，不编造情节。',
};

/** 结构化提示：只拼常量与风格说明，源内容经 untrusted 上下文传入引擎。 */
export function buildVariantPrompt(style: DeconstructVariantStyle): string {
  return [
    '任务：基于已授权视频的拆解报告，写一版可直接开拍的新稿。',
    `风格：${STYLE_HINTS[style]}`,
    '输出 JSON：{title,hook,body_markdown,cta,estimated_duration_sec}',
    '约束：事实/数字/评论只能来自拆解报告与逐字稿，不得新增或改写；不承诺爆款或过审。',
  ].join('\n');
}

function charCount(value: string): number {
  return Array.from(value).length;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * 可解释评分：钩子/结构/复用/口播，各 0–25，总分四项之和。
 * 只使用报告内已有证据，不引入平台流量信号；附非官方免责声明。
 */
export function scoreDeconstructReport(report: DeconstructReport): DeconstructScore {
  const hookChars = charCount(report.hook.text);
  const hookScore = clamp(
    (hookChars >= 8 && hookChars <= 40 ? 18 : hookChars > 0 ? 10 : 0) +
      (/(?:结果|反转|居然|别再|为什么|差点|卖出|关门)/.test(report.hook.text) ? 7 : 0),
    0,
    25,
  );
  const roles = new Set(report.structure.map((node) => node.role));
  const structureScore = clamp(
    Math.min(15, report.structure.length * 4) +
      (roles.has('hook') ? 4 : 0) +
      (roles.has('turn') || roles.has('cta') ? 4 : 0) +
      (report.emotion_turns.length > 0 ? 2 : 0),
    0,
    25,
  );
  const reuseScore = clamp(
    Math.min(12, report.reuse_suggestions.length * 4) +
      (report.conversion.cta !== null ? 6 : 0) +
      (report.conversion.design.trim().length >= 8 ? 7 : 3),
    0,
    25,
  );
  const transcriptChars = report.transcript.chars;
  const speakabilityScore = clamp(
    (transcriptChars > 0 && transcriptChars <= 260 ? 15 : transcriptChars <= 400 ? 10 : 5) +
      (report.pain_points.length > 0 ? 5 : 0) +
      (report.emotion_turns.length > 0 ? 5 : 0),
    0,
    25,
  );
  const items: DeconstructScore['items'] = [
    {
      key: 'hook',
      score: hookScore,
      reason:
        hookChars === 0
          ? '缺少钩子'
          : `钩子 ${hookChars} 字，${hookScore >= 18 ? '长度与冲突合适' : '建议更具体的结果/冲突'}`,
    },
    {
      key: 'structure',
      score: structureScore,
      reason: `结构 ${report.structure.length} 段，角色 ${[...roles].join('/')}`,
    },
    {
      key: 'reuse',
      score: reuseScore,
      reason: `复用建议 ${report.reuse_suggestions.length} 条，${report.conversion.cta === null ? '无明确 CTA' : '含 CTA'}`,
    },
    {
      key: 'speakability',
      score: speakabilityScore,
      reason: `逐字稿 ${transcriptChars} 字，痛点 ${report.pain_points.length} 条`,
    },
  ];
  return {
    total: items.reduce((sum, item) => sum + item.score, 0),
    items,
    disclaimer:
      '本地可解释评分，仅基于授权输入与规则，不代表平台官方流量预测或爆款承诺。',
  };
}

export function validateVariantDraft(value: DeconstructVariantDraft): void {
  if (
    value.title.trim().length === 0 ||
    value.hook.trim().length === 0 ||
    value.body_markdown.trim().length === 0 ||
    value.cta.trim().length === 0 ||
    !Number.isInteger(value.estimated_duration_sec) ||
    value.estimated_duration_sec < 5 ||
    value.estimated_duration_sec > 600
  ) {
    throw new MdeskError('MD_DECONSTRUCT_ENGINE_FAILED', '拆解新稿输出非法', {
      remediation: '引擎必须返回完整 title/hook/body/cta/estimated_duration_sec',
      details: { field: 'variant' },
    });
  }
}

/**
 * 事实守卫：新稿的标题/钩子/正文/CTA 数字必须来自源逐字稿（保序+单位）。
 * 复用 #44 numbersGrounded：允许省略未用到的源数字，但新增/改动/重排即拒绝。
 */
export function assertVariantFacts(sourceText: string, draft: DeconstructVariantDraft): void {
  const fields: Array<[string, string]> = [
    ['title', draft.title],
    ['hook', draft.hook],
    ['body_markdown', draft.body_markdown],
    ['cta', draft.cta],
  ];
  const mismatched = fields
    .filter(([, text]) => !numbersGrounded(sourceText, text))
    .map(([field]) => field);
  if (mismatched.length > 0) {
    throw new MdeskError('MD_DECONSTRUCT_ENGINE_FAILED', '新稿数字与源逐字稿不一致', {
      remediation: '新稿只能复用源事实与数字，不得改动或编造',
      details: { fields: mismatched },
    });
  }
}

export interface BuildVariantOptions {
  report: DeconstructReport;
  engine: DeconstructVariantEngine;
  persona: { role: string; targetAudience: string };
  styles?: readonly DeconstructVariantStyle[];
  deai: {
    blacklist: import('@mediadesk/core').DeaiBlacklist;
    catchphrases: string[];
    systemPrompt: string;
  };
  maxRetries?: number;
  now?: () => Date;
  signal?: AbortSignal;
}

export interface BuildVariantResult {
  variants: DeconstructVariant[];
  failures: DeconstructVariantFailure[];
}

const VARIANT_IDS = ['v1', 'v2', 'v3'] as const;

/** 生成 3 版新稿；单版失败隔离，不阻断其余版本；事实/数字守卫复用 #18。 */
export async function buildDeconstructVariants(
  options: BuildVariantOptions,
): Promise<BuildVariantResult> {
  const styles = options.styles ?? DECONSTRUCT_STYLES;
  if (styles.length !== 3 || new Set(styles).size !== 3) {
    throw new MdeskError('MD_DECONSTRUCT_INVALID', '3 版风格必须互不相同', {
      details: { field: 'styles' },
    });
  }
  const sourceText = options.report.transcript.text;
  const maxRetries = Math.min(Math.max(options.maxRetries ?? 1, 0), 2);
  const now = options.now ?? (() => new Date());
  const outcomes = await Promise.allSettled(
    styles.map(async (style, index): Promise<DeconstructVariant> => {
      const variantId = VARIANT_IDS[index] as 'v1' | 'v2' | 'v3';
      let lastError: unknown;
      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        try {
          const draft = await options.engine.generateVariant({
            report: options.report,
            style,
            variantId,
            persona: options.persona,
            attempt,
            systemPrompt: buildVariantPrompt(style),
            ...(options.signal === undefined ? {} : { signal: options.signal }),
          });
          validateVariantDraft(draft);
          assertVariantFacts(sourceText, draft);
          const deaiText = (
            await options.engine.deaiQa({
              accountId: options.report.account_id,
              sheetId: options.report.sheet_id,
              text: draft.body_markdown,
              blacklistHits: [],
              catchphrases: options.deai.catchphrases,
              systemPrompt: options.deai.systemPrompt,
              ...(options.signal === undefined ? {} : { signal: options.signal }),
            })
          ).trim();
          if (deaiText.length === 0) {
            throw new MdeskError('MD_DECONSTRUCT_ENGINE_FAILED', '去 AI 味结果为空', {
              details: { variantId, style },
            });
          }
          if (!numbersGrounded(sourceText, deaiText)) {
            throw new MdeskError('MD_DECONSTRUCT_ENGINE_FAILED', '去 AI 味后数字与源不一致', {
              details: { variantId, style },
            });
          }
          const blacklistHits = options.deai.blacklist.terms.filter((term) =>
            deaiText.includes(term),
          );
          return {
            variant_id: variantId,
            style,
            title: draft.title.trim(),
            hook: draft.hook.trim(),
            body_markdown: deaiText,
            cta: draft.cta.trim(),
            estimated_duration_sec: draft.estimated_duration_sec,
            deai: {
              passed: blacklistHits.length === 0,
              blacklist_hits: blacklistHits,
              rewrites: ['deai_qa'],
              checked_at: now().toISOString(),
            },
          };
        } catch (error) {
          lastError = error;
        }
      }
      throw lastError instanceof Error ? lastError : new Error(String(lastError));
    }),
  );
  const variants: DeconstructVariant[] = [];
  const failures: DeconstructVariantFailure[] = [];
  outcomes.forEach((outcome, index) => {
    const style = styles[index] as DeconstructVariantStyle;
    const variantId = VARIANT_IDS[index] as 'v1' | 'v2' | 'v3';
    if (outcome.status === 'fulfilled') {
      variants.push(outcome.value);
      return;
    }
    const error = outcome.reason as { code?: string; message?: string };
    failures.push({
      variantId,
      style,
      code: typeof error.code === 'string' ? error.code : 'MD_DECONSTRUCT_ENGINE_FAILED',
      message: typeof error.message === 'string' ? error.message : String(error),
    });
  });
  return { variants, failures };
}
