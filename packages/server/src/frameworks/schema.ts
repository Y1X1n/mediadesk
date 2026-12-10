import { z } from 'zod';

export const FRAMEWORK_CATEGORIES = [
  'pain_reversal',
  'case_demo',
  'checklist',
  'story_empathy',
  'opinion_debate',
  'store_local',
  'compare_review',
  'long_article',
] as const;

export type FrameworkCategory = (typeof FRAMEWORK_CATEGORIES)[number];

export const FRAMEWORK_CATEGORY_LABELS: Record<FrameworkCategory, string> = {
  pain_reversal: '痛点反转',
  case_demo: '案例实操',
  checklist: '清单盘点',
  story_empathy: '故事共鸣',
  opinion_debate: '观点争议',
  store_local: '门店/同城引流',
  compare_review: '对比测评',
  long_article: '公众号深度长文',
};

export const FRAMEWORK_ROLE_LABELS = {
  hook: '钩子',
  pain: '痛点',
  proof: '证据',
  method: '方法',
  turn: '转折',
  cta: '行动收口',
} as const;

export const FrameworkSlotSchema = z.object({
  stepNo: z.number().int().positive(),
  name: z.string().min(1),
  pct: z.number().int().min(5).max(60),
  roleTag: z.enum(['hook', 'pain', 'proof', 'method', 'turn', 'cta']),
  formula: z.string().min(4),
  writingTips: z.string(),
  exampleSnippet: z.string(),
});

export type FrameworkSlot = z.infer<typeof FrameworkSlotSchema>;

export const RequiredFactSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  placeholder: z.string().min(1),
  required: z.boolean(),
});

export type RequiredFact = z.infer<typeof RequiredFactSchema>;

const slotsSchema = z
  .array(FrameworkSlotSchema)
  .min(3)
  .max(7)
  .refine((slots) => slots.reduce((sum, slot) => sum + slot.pct, 0) === 100, {
    message: '框架槽位时长占比合计必须为 100。',
  });

export const FrameworkDraftSchema = z.object({
  name: z.string().min(2),
  category: z.enum(FRAMEWORK_CATEGORIES),
  summary: z.string().min(1),
  platformFit: z.array(z.string().min(1)).min(1),
  targetDurationSec: z.number().int().positive(),
  slots: slotsSchema,
  requiredFacts: z.array(RequiredFactSchema).min(2),
  constraints: z.array(z.string()),
});

export type FrameworkDraft = z.infer<typeof FrameworkDraftSchema>;

export const CopyFrameworkSchema = FrameworkDraftSchema.extend({
  id: z.string(),
  isBuiltin: z.boolean(),
  sourceRefId: z.string().nullable(),
  usageCount: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type CopyFramework = z.infer<typeof CopyFrameworkSchema>;

export const UpdateFrameworkInputSchema = FrameworkDraftSchema.partial();

export type UpdateFrameworkInput = z.infer<typeof UpdateFrameworkInputSchema>;

export const GeneratedScriptSchema = z.object({
  versions: z
    .array(
      z.object({
        label: z.string().min(1).max(30),
        angle: z.string().min(2).max(60),
        segments: z
          .array(
            z.object({
              stepNo: z.number().int().positive(),
              name: z.string().min(1),
              pct: z.number().int().min(5).max(60),
              spokenText: z.string().min(10),
            }),
          )
          .min(3),
        fullText: z.string().min(50),
      }),
    )
    .min(3)
    .max(3),
});

export type GeneratedScript = z.infer<typeof GeneratedScriptSchema>;
