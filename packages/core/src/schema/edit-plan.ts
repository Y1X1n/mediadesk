import { z } from 'zod';
import {
  accountIdSchema,
  parseContract,
  relativePathSchema,
  schemaVersionSchema,
  sheetIdSchema,
} from './common.js';

export const SOURCE_MEDIA_KEY_PATTERN = /^[a-z][a-z0-9_]*$/;

const templateDraftSchema = relativePathSchema.refine((value) => value.startsWith('templates/'), {
  message: 'template_draft 必须位于 templates/ 下',
});

const sourceMediaSchema = z
  .record(z.string().regex(SOURCE_MEDIA_KEY_PATTERN), relativePathSchema)
  .refine((media) => Object.keys(media).length >= 1, { message: 'source_media 至少需要一个条目' });

export const overlaySchema = z
  .object({
    media: z.string().regex(SOURCE_MEDIA_KEY_PATTERN),
    offset_ms: z.number().int().min(0),
    duration_ms: z.number().int().min(300),
    motion: z.enum(['none', 'slow_zoom_in', 'slow_zoom_out']),
  })
  .strict();

export const timelineItemSchema = z
  .object({
    order: z.number().int().min(1),
    role: z.enum(['hook_reordered', 'body', 'broll', 'cta']),
    source: z.string().regex(SOURCE_MEDIA_KEY_PATTERN),
    start_ms: z.number().int().min(0),
    end_ms: z.number().int().min(1),
    scale: z.number().min(0.8).max(2.0).optional(),
    reason: z.string().min(1).optional(),
    sfx: z.string().min(1).optional(),
    // 30 是 handbook.subtitle_max_chars_per_line 的契约上限；
    // 各账号的实际上限（5–30）由 Step 5 确定性校验读取 handbook 处理（S3）。
    subtitle_override: z.string().min(1).max(30).optional(),
    emphasis_words: z.array(z.string().min(1)).max(3).optional(),
    overlay: overlaySchema.optional(),
  })
  .strict()
  .superRefine((item, ctx) => {
    if (item.end_ms <= item.start_ms) {
      ctx.addIssue({ code: 'custom', message: 'end_ms 必须大于 start_ms', path: ['end_ms'] });
    } else if (item.end_ms - item.start_ms < 300) {
      ctx.addIssue({ code: 'custom', message: '片段时长不得小于 300ms', path: ['end_ms'] });
    }
  });

export const editPlanSchema = z
  .object({
    schema_version: schemaVersionSchema,
    sheet_id: sheetIdSchema,
    account_id: accountIdSchema,
    template_draft: templateDraftSchema,
    source_media: sourceMediaSchema,
    director_summary: z.string().min(1).max(2000),
    timeline: z.array(timelineItemSchema).min(1),
  })
  .strict()
  .superRefine((plan, ctx) => {
    plan.timeline.forEach((item, index) => {
      if (item.order !== index + 1) {
        ctx.addIssue({
          code: 'custom',
          message: 'timeline.order 必须从 1 开始连续递增且不重复',
          path: ['timeline', index, 'order'],
        });
      }
      if (!Object.hasOwn(plan.source_media, item.source)) {
        ctx.addIssue({
          code: 'custom',
          message: `timeline[${index}].source 未在 source_media 中定义`,
          path: ['timeline', index, 'source'],
        });
      }
      if (
        item.overlay !== undefined &&
        !Object.hasOwn(plan.source_media, item.overlay.media)
      ) {
        ctx.addIssue({
          code: 'custom',
          message: `timeline[${index}].overlay.media 未在 source_media 中定义`,
          path: ['timeline', index, 'overlay', 'media'],
        });
      }
    });
  });

export type EditPlan = z.infer<typeof editPlanSchema>;
export type TimelineItem = z.infer<typeof timelineItemSchema>;
export type Overlay = z.infer<typeof overlaySchema>;

export function parseEditPlan(value: unknown): EditPlan {
  return parseContract(editPlanSchema, value, 'edit_plan');
}