import { z } from 'zod';
import { formatZodIssues } from './common.js';
import { MdeskError } from '../errors.js';

export const CAPABILITY_NAMES = ['video_render', 'jianying_export'] as const;

/** 能力开关文件：`config/capabilities.json`（默认全部 false）。 */
export const capabilitiesFileSchema = z
  .object({
    schema_version: z.literal(1).default(1),
    features: z
      .object({
        video_render: z.boolean().default(false),
        jianying_export: z.boolean().default(false),
      })
      .strict()
      .default({ video_render: false, jianying_export: false }),
  })
  .strict();

export type CapabilitiesFileInput = z.infer<typeof capabilitiesFileSchema>;

/** 严格解析能力文件；非法结构抛 MD_SCHEMA_INVALID（调用方决定是否降级为默认关闭）。 */
export function parseCapabilitiesFile(value: unknown): CapabilitiesFileInput {
  const result = capabilitiesFileSchema.safeParse(value);
  if (!result.success) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'capabilities 配置校验失败', {
      remediation: '按 config/capabilities.example.json 修正 features 布尔值',
      details: { contract: 'capabilities', issues: formatZodIssues(result.error) },
    });
  }
  return result.data;
}
