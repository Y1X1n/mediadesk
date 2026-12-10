import { z } from 'zod';

export const MaitianCoverPathsSchema = z.object({
  '3x4': z.string().optional(),
  '4x3': z.string().optional(),
  '16x9': z.string().optional(),
});

const PlatformObject = z.record(z.string(), z.unknown());

export const MaitianPublishJsonSchema = z.object({
  version: z.literal(1),
  id: z.string().min(1),
  name: z.string().min(1),
  source: z.string().optional(),
  source_backup: z.string().optional(),
  video: z.string().nullable(),
  durationSec: z.number().positive().optional(),
  subtitle: z.string().nullable().optional(),
  requiredTags: z.array(z.string()),
  schedule: z.string().optional(),
  covers: MaitianCoverPathsSchema,
  platforms: PlatformObject,
});

export type MaitianPublishJson = z.infer<typeof MaitianPublishJsonSchema>;

export interface PublishProjectBuildInput {
  id: string;
  name: string;
  script: string;
  tags: string[];
  video: string | null;
  durationSec: number | null;
  subtitle: string | null;
  schedule: string | null;
  covers: { '3x4': string | null; '4x3': string | null; '16x9': string | null };
}

/** 把 "2026-12-10 18:00" 规范为麦田 v1 的 +08:00 ISO 字符串。 */
export function normalizeSchedule(raw: string | null | undefined): string | null {
  const value = (raw ?? '').trim();
  if (value.length === 0) {
    return null;
  }
  const compact = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(value);
  if (compact !== null) {
    return `${compact[1]}-${compact[2]}-${compact[3]}T${compact[4]}:${compact[5]}:00+08:00`;
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  if (/[zZ]$|[+-]\d{2}:\d{2}$/.test(value)) {
    return value;
  }
  return value;
}

function coverArray(
  covers: PublishProjectBuildInput['covers'],
  keys: Array<'3x4' | '4x3' | '16x9'>,
): string[] {
  const result: string[] = [];
  for (const key of keys) {
    const value = covers[key];
    if (value !== null && !result.includes(value)) {
      result.push(value);
    }
  }
  return result;
}

/**
 * 麦田兼容 publish.json v1：字段名、六平台对象与封面优先级严格对齐。
 * covers 只是路径引用，不内嵌内容；缺失平台字段用空字符串/空数组诚实表达。
 */
export function buildPublishJson(input: PublishProjectBuildInput): MaitianPublishJson {
  const tags = [...new Set(input.tags.map((tag) => tag.replace(/^#/, '').trim()).filter(Boolean))];
  const body = input.script.trim();
  const desc = body.slice(0, 1000);
  const shortTitle = input.name.slice(0, 16);
  const topCovers = {
    ...(input.covers['3x4'] === null ? {} : { '3x4': input.covers['3x4'] }),
    ...(input.covers['4x3'] === null ? {} : { '4x3': input.covers['4x3'] }),
    ...(input.covers['16x9'] === null ? {} : { '16x9': input.covers['16x9'] }),
  };
  return {
    version: 1,
    id: input.id,
    name: input.name,
    source_backup: '发布素材.md',
    video: input.video,
    ...(input.durationSec === null ? {} : { durationSec: input.durationSec }),
    subtitle: input.subtitle,
    requiredTags: tags,
    ...(input.schedule === null ? {} : { schedule: input.schedule }),
    covers: topCovers,
    platforms: {
      bilibili: {
        covers: coverArray(input.covers, ['16x9']),
        title: input.name,
        desc,
        tags,
      },
      xhs: {
        covers: coverArray(input.covers, ['3x4']),
        title: input.name,
        body,
        topics: tags,
      },
      douyin: {
        covers: coverArray(input.covers, ['4x3', '3x4']),
        title: input.name,
        body,
        topics: tags,
      },
      channels: {
        covers: coverArray(input.covers, ['4x3', '3x4']),
        shortTitle,
        body,
        topics: tags,
      },
      youtube: {
        covers: coverArray(input.covers, ['16x9']),
        title: input.name,
        desc,
        tags,
      },
      x: {
        covers: [],
        text: `${input.name}\n\n${body.slice(0, 180)}${tags.length > 0 ? `\n\n${tags.map((tag) => `#${tag}`).join(' ')}` : ''}`,
      },
    },
  };
}

export function buildPublishMarkdown(input: PublishProjectBuildInput): string {
  const tags = input.tags.map((tag) => `#${tag}`).join(' ');
  const lines = [
    `# ${input.name}`,
    '',
    '## 一、发布信息',
    `- 成片：${input.video ?? '未提供'}`,
    `- 字幕：${input.subtitle ?? '未提供'}`,
    `- 定时发布：${input.schedule ?? '不定时'}`,
    `- 必需标签：${tags || '无'}`,
    '',
    '## 二、通用文案',
    '```',
    input.script.trim(),
    '```',
    '',
    '## 三、B站',
    `标题：${input.name}`,
    '',
    '简介：',
    input.script.trim().slice(0, 1000),
    '',
    `标签：${tags || '无'}`,
    `封面：${input.covers['16x9'] ?? '未提供'}`,
    '',
    '## 四、小红书',
    `标题：${input.name}`,
    '',
    '正文：',
    input.script.trim(),
    '',
    `话题：${tags || '无'}`,
    `封面：${input.covers['3x4'] ?? '未提供'}`,
    '',
    '## 五、抖音',
    `标题：${input.name}`,
    '',
    '正文：',
    input.script.trim(),
    '',
    `话题：${tags || '无'}`,
    `封面：${input.covers['4x3'] ?? input.covers['3x4'] ?? '未提供'}`,
    '',
    '## 六、视频号',
    `短标题：${input.name.slice(0, 16)}`,
    '',
    '正文：',
    input.script.trim(),
    '',
    `话题：${tags || '无'}`,
    `封面：${input.covers['4x3'] ?? input.covers['3x4'] ?? '未提供'}`,
    '',
    '## 七、YouTube',
    `Title：${input.name}`,
    '',
    'Description：',
    input.script.trim().slice(0, 1000),
    '',
    `Tags：${tags || '无'}`,
    `Cover：${input.covers['16x9'] ?? '未提供'}`,
    '',
    '## 八、X',
    `${input.name}`,
    '',
    input.script.trim().slice(0, 180),
    '',
    tags,
    '',
  ];
  return lines.join('\n');
}
