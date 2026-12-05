import { z } from 'zod';
import { asrError, ASR_OUTPUT_INVALID } from './errors.js';

const timestamp = z
  .number()
  .refine((value) => Number.isFinite(value) && value >= 0, { message: '时间戳必须为非负有限数字' });

const verboseSegmentSchema = z
  .object({
    start: timestamp,
    end: timestamp,
    text: z.string().min(1),
  })
  .passthrough()
  .superRefine((segment, ctx) => {
    if (segment.end <= segment.start) {
      ctx.addIssue({
        code: 'custom',
        message: 'end 必须大于 start',
        path: ['end'],
      });
    }
  });

const verboseJsonSchema = z
  .object({
    language: z.string().min(1).optional(),
    duration: z.number().optional(),
    segments: z.array(verboseSegmentSchema).min(1),
  })
  .passthrough();

export interface VerboseSegment {
  start: number;
  end: number;
  text: string;
}

export interface VerboseJson {
  language?: string;
  duration?: number;
  segments: VerboseSegment[];
}

/** 解析 OpenAI-compatible verbose_json；错误不回显响应正文。 */
export function parseVerboseJson(value: unknown): VerboseJson {
  const result = verboseJsonSchema.safeParse(value);
  if (!result.success) {
    throw asrError(ASR_OUTPUT_INVALID, 'ASR 响应不是合法 verbose_json', {
      remediation: '检查云 ASR 端点是否返回 response_format=verbose_json',
      details: {
        issues: result.error.issues.map((issue) => ({
          path: issue.path.map(String).join('.'),
          code: issue.code,
          message: issue.message,
        })),
      },
    });
  }
  return {
    segments: result.data.segments,
    ...(result.data.language === undefined ? {} : { language: result.data.language }),
    ...(result.data.duration === undefined ? {} : { duration: result.data.duration }),
  };
}
