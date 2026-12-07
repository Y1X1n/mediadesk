import { z } from 'zod';
import {
  accountIdSchema,
  corpusIdSchema,
  isoUtcSchema,
  parseContract,
  relativePathSchema,
  schemaVersionSchema,
  sheetIdSchema,
} from './common.js';

export const SHEET_STATUSES = [
  '1_brief',
  '2_scripted',
  '3_prepped',
  '4_shot_asr',
  '5_edited',
  '6_reviewed',
] as const;

export const sheetStatusSchema = z.enum(SHEET_STATUSES);
export type SheetStatus = z.infer<typeof sheetStatusSchema>;

export const goalTypeSchema = z.enum(['traffic', 'persona', 'conversion']);
export type GoalType = z.infer<typeof goalTypeSchema>;

const publicPoolPathSchema = relativePathSchema.refine((value) => value.startsWith('public_pool/'), {
  message: 'framework_ref 必须是 public_pool/ 下的相对路径',
});

const draftNameSchema = z
  .string()
  .min(1)
  .max(200)
  .refine((value) => !value.includes('/') && !value.includes('\\'), {
    message: '草稿名不是路径，不得包含分隔符',
  });

const mediaPathSchema = relativePathSchema.refine((value) => value.startsWith('media/'), {
  message: 'raw_video_path 必须位于 media/ 下',
});

export const statusHistoryEntrySchema = z
  .object({
    from: sheetStatusSchema.nullable(),
    to: sheetStatusSchema,
    at: isoUtcSchema,
    reason: z.string().max(500).optional(),
  })
  .strict();

export const step1BriefSchema = z
  .object({
    goal_type: goalTypeSchema.nullable().optional(),
    core_story: z
      .string()
      .max(2000)
      .refine((value) => value.trim().length > 0, { message: 'core_story 不能为空' }),
    framework_ref: publicPoolPathSchema.nullable().optional(),
    hit_corpus_ids: z.array(corpusIdSchema).max(10).optional(),
    confirmed_at: isoUtcSchema.nullable().optional(),
    /** F05 立项带入（可选；旧制片单无这些字段仍可读写）。 */
    angle_ids: z.array(z.string().regex(/^ang_[a-f0-9]{8}$/)).max(10).optional(),
    reference_ids: z.array(z.string().regex(/^ref_[a-f0-9]{8}$/)).max(20).optional(),
    evidence_ids: z.array(z.string().regex(/^ev_[a-f0-9]{8}$/)).max(50).optional(),
    /** 立项来源提案（唯一关联）。 */
    proposal_id: z.string().regex(/^prp_[a-f0-9]{8}$/).optional(),
    decision_id: z.string().regex(/^dec_[a-f0-9]{8}$/).optional(),
    /** 自有素材 ID（F05 带入）。 */
    own_media_ids: z.array(z.string().min(1).max(100)).max(50).optional(),
    /** 时间段（相对来源/素材的毫秒范围；F05 带入）。 */
    time_range: z
      .object({ start_ms: z.number().int().min(0), end_ms: z.number().int().min(1) })
      .strict()
      .refine((range) => range.end_ms > range.start_ms, {
        message: 'time_range.end_ms 必须大于 start_ms',
      })
      .optional(),
  })
  .strict();

export const step2ScriptSchema = z
  .object({
    variants_generated: z.array(relativePathSchema).optional(),
    selected_final: relativePathSchema.nullable().optional(),
    deai_passed: z.boolean().optional(),
  })
  .strict();

export const generatedImageSchema = z
  .object({
    id: z.string().min(1),
    role: z.enum(['cover', 'broll']),
    cue: z.string().max(200).optional(),
    path: relativePathSchema,
  })
  .strict();

export const step3PrepSchema = z
  .object({
    teleprompter_file: relativePathSchema.nullable().optional(),
    shot_list_file: relativePathSchema.nullable().optional(),
    generated_images: z.array(generatedImageSchema).optional(),
  })
  .strict();

export const step4AsrSchema = z
  .object({
    jianying_source_draft: draftNameSchema.nullable().optional(),
    raw_video_path: mediaPathSchema.nullable().optional(),
    raw_video_duration_ms: z.number().int().min(1).nullable().optional(),
    asr_segments_file: relativePathSchema.optional(),
    asr_segments_count: z.number().int().min(0).optional(),
  })
  .strict();

export const validationIssueSchema = z
  .object({
    code: z.string().min(1),
    path: z.string().min(1),
    message: z.string().min(1),
  })
  .strict();

export const editValidationSchema = z
  .object({
    passed: z.boolean(),
    attempts: z.number().int().min(0).max(2),
    issues: z.array(validationIssueSchema),
  })
  .strict();

export const step5EditSchema = z
  .object({
    edit_plan_path: relativePathSchema.optional(),
    output_jianying_draft: draftNameSchema.nullable().optional(),
    director_summary: z.string().max(500).optional(),
    validation: editValidationSchema.optional(),
  })
  .strict();

export const step6ReviewSchema = z
  .object({
    review_file: z.literal('review.json'),
    published_url: z.string().min(1).nullable().optional(),
    takeaway_synced: z.boolean().optional(),
  })
  .strict();

export const sheetSchema = z
  .object({
    schema_version: schemaVersionSchema,
    sheet_id: sheetIdSchema,
    account_id: accountIdSchema,
    status: sheetStatusSchema,
    created_at: isoUtcSchema,
    updated_at: isoUtcSchema,
    status_history: z.array(statusHistoryEntrySchema).optional(),
    step1_brief: step1BriefSchema,
    step2_script: step2ScriptSchema.optional(),
    step3_prep: step3PrepSchema.optional(),
    step4_asr: step4AsrSchema.optional(),
    step5_edit: step5EditSchema.optional(),
    step6_review: step6ReviewSchema.nullable().optional(),
  })
  .strict();

export type Sheet = z.infer<typeof sheetSchema>;
export type SheetStep1Brief = z.infer<typeof step1BriefSchema>;
export type SheetStep2Script = z.infer<typeof step2ScriptSchema>;
export type SheetStep3Prep = z.infer<typeof step3PrepSchema>;
export type SheetStep4Asr = z.infer<typeof step4AsrSchema>;
export type SheetStep5Edit = z.infer<typeof step5EditSchema>;
export type SheetStep6Review = z.infer<typeof step6ReviewSchema>;
export type StatusHistoryEntry = z.infer<typeof statusHistoryEntrySchema>;
export type GeneratedImage = z.infer<typeof generatedImageSchema>;
export type EditValidation = z.infer<typeof editValidationSchema>;

export function parseSheet(value: unknown): Sheet {
  return parseContract(sheetSchema, value, 'sheet');
}