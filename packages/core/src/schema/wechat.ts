import { z } from 'zod';
import {
  accountIdSchema,
  isoUtcSchema,
  parseContract,
  relativePathSchema,
  schemaVersionSchema,
} from './common.js';

export const WECHAT_THEMES = ['minimal', 'magazine', 'warm', 'tech', 'editorial'] as const;
export type WechatTheme = (typeof WECHAT_THEMES)[number];

export const WECHAT_THEME_LABELS: Record<WechatTheme, string> = {
  minimal: '极简',
  magazine: '杂志',
  warm: '暖调',
  tech: '科技',
  editorial: '社论',
};

export const WECHAT_TITLE_MAX = 32;
export const WECHAT_AUTHOR_MAX = 16;
export const WECHAT_DIGEST_MAX = 120;
export const WECHAT_CONTENT_MAX_CHARS = 20_000;
export const WECHAT_CONTENT_MAX_BYTES = 1024 * 1024;
export const WECHAT_IMAGE_MAX_BYTES = 1024 * 1024;
export const WECHAT_COVER_WIDTH = 940;
export const WECHAT_COVER_HEIGHT = 400;

export const WECHAT_IMAGE_TYPES = ['image/jpeg', 'image/png'] as const;

const HTTP_URL = /^https?:\/\/[^\s]+$/i;

const wechatImageSchema = z
  .object({
    name: z.string().min(1).max(200),
    /** 本地图片为工作区相对路径；外链图片为 http(s) URL（仅标记，不抓取）。 */
    path: z.union([relativePathSchema, z.string().regex(HTTP_URL, { message: '外链图片必须是 http(s) URL' })]),
    mime: z.enum(WECHAT_IMAGE_TYPES),
    bytes: z.number().int().min(1).max(WECHAT_IMAGE_MAX_BYTES),
    external: z.boolean(),
    /** 外链原地址（仅记录，不抓取）；本地图片为空。 */
    source_url: z.string().max(2000).optional(),
  })
  .strict()
  .superRefine((image, ctx) => {
    if (image.external && !HTTP_URL.test(image.path)) {
      ctx.addIssue({ code: 'custom', message: '外链图片 path 必须是 http(s) URL', path: ['path'] });
    }
    if (!image.external && HTTP_URL.test(image.path)) {
      ctx.addIssue({ code: 'custom', message: '本地图片 path 不得为 URL', path: ['path'] });
    }
  });

const wechatTitleCandidateSchema = z
  .object({
    title: z.string().min(1).max(WECHAT_TITLE_MAX),
    style: z.enum(['curiosity', 'result', 'conflict', 'howto', 'question', 'list']),
  })
  .strict();

export const wechatArticleSchema = z
  .object({
    schema_version: schemaVersionSchema,
    article_id: z.string().regex(/^wa_[a-f0-9]{8}$/, {
      message: 'article_id 必须匹配 ^wa_[a-f0-9]{8}$',
    }),
    account_id: accountIdSchema.optional(),
    sheet_id: z.string().max(40).optional(),
    title: z.string().min(1).max(WECHAT_TITLE_MAX),
    author: z.string().min(1).max(WECHAT_AUTHOR_MAX),
    digest: z.string().min(1).max(WECHAT_DIGEST_MAX),
    html: z.string().min(1),
    theme: z.enum(WECHAT_THEMES),
    title_candidates: z.array(wechatTitleCandidateSchema).length(6),
    images: z.array(wechatImageSchema).max(100),
    /** 微信接口返回的素材 ID（WX2 前为空）。 */
    cover_media_id: z.string().max(200).nullable().optional(),
    image_media_ids: z.array(z.string().min(1).max(200)).max(100).optional(),
    /** 正文图片转存映射（path→微信 URL）；失败重试复用已上传，避免重复转存。 */
    image_uploads: z
      .array(z.object({ path: z.string().min(1).max(2000), url: z.string().min(1).max(2000) }).strict())
      .max(100)
      .optional(),
    draft_media_id: z.string().max(200).nullable().optional(),
    publish_id: z.string().max(200).nullable().optional(),
    status: z.enum(['draft', 'ready', 'exported']),
    /** 已成功发布时的内容指纹（title/author/digest/html/图片路径）；用于按内容判重。 */
    published_content_hash: z.string().regex(/^[a-f0-9]{64}$/).nullable().optional(),
    readback_url: z.string().max(2000).nullable().optional(),
    last_error: z.string().max(1000).nullable().optional(),
    created_at: isoUtcSchema,
    updated_at: isoUtcSchema,
  })
  .strict()
  .superRefine((article, ctx) => {
    const chars = Array.from(article.html).length;
    if (chars > WECHAT_CONTENT_MAX_CHARS) {
      ctx.addIssue({
        code: 'custom',
        message: `正文超过 ${String(WECHAT_CONTENT_MAX_CHARS)} 字符`,
        path: ['html'],
      });
    }
    if (Buffer.byteLength(article.html, 'utf8') > WECHAT_CONTENT_MAX_BYTES) {
      ctx.addIssue({ code: 'custom', message: '正文超过 1MB', path: ['html'] });
    }
  });

export type WechatArticle = z.infer<typeof wechatArticleSchema>;
export type WechatImage = z.infer<typeof wechatImageSchema>;
export type WechatTitleCandidate = z.infer<typeof wechatTitleCandidateSchema>;

export function parseWechatArticle(value: unknown): WechatArticle {
  return parseContract(wechatArticleSchema, value, 'wechat_article');
}
