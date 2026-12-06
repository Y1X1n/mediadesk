import { z } from 'zod';
import { MdeskError } from '../errors.js';
import {
  SOURCE_MEDIA_KEY_PATTERN,
  overlaySchema,
} from './edit-plan.js';
import {
  accountIdSchema,
  formatZodIssues,
  isoUtcSchema,
  relativePathSchema,
  schemaVersionSchema,
  sheetIdSchema,
} from './common.js';
import { validationIssueSchema } from './sheet.js';

const sourceKeySchema = z.string().regex(SOURCE_MEDIA_KEY_PATTERN, {
  message: 'source 键必须匹配 ^[a-z][a-z0-9_]*$',
});

export const renderOutputSchema = z
  .object({
    width: z.literal(1080),
    height: z.literal(1920),
    fps: z.literal(30),
    video_codec: z.literal('h264'),
    crf: z.number().int().min(18).max(23).default(20),
    pix_fmt: z.literal('yuv420p'),
    audio_codec: z.literal('aac'),
    audio_bitrate_kbps: z.literal(192),
    sample_rate: z.literal(48000),
    channels: z.literal(2),
  })
  .strict();

export const renderTransitionSchema = z
  .object({
    type: z.enum(['hard_cut', 'xfade', 'acrossfade']),
    duration_ms: z.number().int().min(0).max(2000).default(200),
  })
  .strict();

export const renderTimelineItemSchema = z
  .object({
    order: z.number().int().min(1),
    role: z.enum(['hook_reordered', 'body', 'broll', 'cta']),
    source: sourceKeySchema,
    start_ms: z.number().int().min(0),
    end_ms: z.number().int().min(1),
    scale: z.number().min(0.8).max(2).optional(),
    transition: renderTransitionSchema.optional(),
    overlay: overlaySchema.optional(),
    subtitle: z.string().min(1).max(500).optional(),
  })
  .strict()
  .superRefine((item, ctx) => {
    if (item.end_ms <= item.start_ms) {
      ctx.addIssue({
        code: 'custom',
        message: 'end_ms 必须大于 start_ms',
        path: ['end_ms'],
      });
    }
  });

export const renderAudioSchema = z
  .object({
    bgm_source: sourceKeySchema,
    bgm_volume: z.number().min(0).max(1).default(0.18),
    loudnorm: z
      .object({
        I: z.literal(-14),
        TP: z.literal(-1.5),
        LRA: z.literal(11),
      })
      .strict()
      .default({ I: -14, TP: -1.5, LRA: 11 }),
  })
  .strict();

export const renderValidationSchema = z
  .object({
    passed: z.boolean(),
    issues: z.array(validationIssueSchema),
  })
  .strict();

export const renderManifestSchema = z
  .object({
    schema_version: schemaVersionSchema,
    sheet_id: sheetIdSchema,
    account_id: accountIdSchema,
    output: renderOutputSchema,
    sources: z
      .record(sourceKeySchema, relativePathSchema)
      .refine((sources) => Object.keys(sources).length >= 1, {
        message: 'sources 至少需要一个条目',
      }),
    timeline: z.array(renderTimelineItemSchema).min(1),
    audio: renderAudioSchema.optional(),
    /** 烧录用 ASS（由字幕包生成）；相对制片单目录。 */
    subtitle_file: relativePathSchema.optional(),
    ffmpeg_version: z.string().min(1).max(200),
    generated_at: isoUtcSchema,
    validation: renderValidationSchema.optional(),
  })
  .strict()
  .superRefine((manifest, ctx) => {
    manifest.timeline.forEach((item, index) => {
      if (item.order !== index + 1) {
        ctx.addIssue({
          code: 'custom',
          message: 'timeline.order 必须从 1 开始连续递增且不重复',
          path: ['timeline', index, 'order'],
        });
      }
      if (!Object.hasOwn(manifest.sources, item.source)) {
        ctx.addIssue({
          code: 'custom',
          message: `timeline[${index}].source 未在 sources 中定义`,
          path: ['timeline', index, 'source'],
        });
      }
      if (item.overlay !== undefined && !Object.hasOwn(manifest.sources, item.overlay.media)) {
        ctx.addIssue({
          code: 'custom',
          message: `timeline[${index}].overlay.media 未在 sources 中定义`,
          path: ['timeline', index, 'overlay', 'media'],
        });
      }
    });
    if (manifest.audio !== undefined && !Object.hasOwn(manifest.sources, manifest.audio.bgm_source)) {
      ctx.addIssue({
        code: 'custom',
        message: 'audio.bgm_source 未在 sources 中定义',
        path: ['audio', 'bgm_source'],
      });
    }
  });

export type RenderManifest = z.infer<typeof renderManifestSchema>;
export type RenderOutput = z.infer<typeof renderOutputSchema>;
export type RenderTimelineItem = z.infer<typeof renderTimelineItemSchema>;
export type RenderTransition = z.infer<typeof renderTransitionSchema>;
export type RenderAudio = z.infer<typeof renderAudioSchema>;

/** manifest 非法统一 MD_RENDER_VALIDATION（退出 1），不生成命令。 */
export function parseRenderManifest(value: unknown): RenderManifest {
  const result = renderManifestSchema.safeParse(value);
  if (!result.success) {
    throw new MdeskError('MD_RENDER_VALIDATION', 'render_manifest 校验失败', {
      remediation: '按 render_manifest 契约修正输出规格、素材或时间线后重试',
      details: {
        contract: 'render_manifest',
        issues: formatZodIssues(result.error),
      },
    });
  }
  return result.data;
}
