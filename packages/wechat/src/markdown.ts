import { MdeskError, WECHAT_IMAGE_MAX_BYTES, WECHAT_IMAGE_TYPES, type WechatImage } from '@mediadesk/core';
import { wechatError, WECHAT_IMAGE, WECHAT_IMPORT } from './errors.js';

/** 内联图片：占位符出现在正文，渲染时替换为 `<img>`。 */
export interface InlineImage {
  name: string;
  /** 图片相对路径（用户自有/授权本地文件）或外链 URL（仅记录不抓取）。 */
  path: string;
  mime: (typeof WECHAT_IMAGE_TYPES)[number];
  bytes: number;
  external: boolean;
  sourceUrl?: string;
  alt: string;
}

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'quote'; text: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'code'; text: string }
  | { type: 'image'; image: InlineImage };

export interface ParsedMarkdown {
  blocks: MarkdownBlock[];
  images: InlineImage[];
}

const IMAGE_LINE = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/;
const MIME_BY_EXT: Record<string, (typeof WECHAT_IMAGE_TYPES)[number]> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
};

function mimeFor(path: string): (typeof WECHAT_IMAGE_TYPES)[number] {
  const lower = path.toLowerCase();
  const dot = lower.lastIndexOf('.');
  const ext = dot === -1 ? '' : lower.slice(dot);
  const mime = MIME_BY_EXT[ext];
  if (mime === undefined) {
    throw wechatError(WECHAT_IMAGE, '仅支持 jpg/png 图片', {
      remediation: '转换为 jpg 或 png 后重新导入',
      details: { path },
    });
  }
  return mime;
}

function isExternal(path: string): boolean {
  return /^https?:\/\//i.test(path);
}

/**
 * 解析 md/txt：支持标题/段落/引用/列表/代码块/内联图片。
 * 外链图片只记录标记（external=true），不抓取；本地图片需在 images 元数据中给出体积。
 */
export function parseMarkdown(
  source: string,
  images: readonly { path: string; bytes?: number; alt?: string }[] = [],
): ParsedMarkdown {
  const byPath = new Map(images.map((image) => [image.path, image]));
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  const collected: InlineImage[] = [];
  let index = 0;
  let paragraph: string[] = [];

  const flushParagraph = (): void => {
    if (paragraph.length > 0) {
      blocks.push({ type: 'paragraph', text: paragraph.join('\n').trim() });
      paragraph = [];
    }
  };

  const makeImage = (alt: string, path: string): InlineImage => {
    const external = isExternal(path);
    const meta = byPath.get(path);
    const bytes = meta?.bytes ?? 0;
    if (!external && bytes <= 0) {
      throw wechatError(WECHAT_IMPORT, '本地图片缺少体积信息', {
        remediation: '导入时提供图片字节数；或使用外链图片标记（不抓取）',
        details: { path },
      });
    }
    if (bytes > WECHAT_IMAGE_MAX_BYTES) {
      throw wechatError(WECHAT_IMAGE, '图片超过 1MB', {
        remediation: '压缩到 ≤1MB 或替换图片后重试',
        details: { path, bytes, max: WECHAT_IMAGE_MAX_BYTES },
      });
    }
    const mime = mimeFor(external ? path.split('?')[0] ?? path : path);
    const image: InlineImage = {
      name: meta?.alt ?? (alt.length > 0 ? alt : path.split('/').pop() ?? 'image'),
      path,
      mime,
      bytes,
      external,
      alt: alt.length > 0 ? alt : meta?.alt ?? '',
      ...(external ? { sourceUrl: path } : {}),
    };
    collected.push(image);
    return image;
  };

  while (index < lines.length) {
    const line = lines[index] as string;
    if (line.trim().length === 0) {
      flushParagraph();
      index += 1;
      continue;
    }
    if (line.startsWith('```')) {
      flushParagraph();
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !(lines[index] as string).startsWith('```')) {
        code.push(lines[index] as string);
        index += 1;
      }
      index += 1;
      blocks.push({ type: 'code', text: code.join('\n') });
      continue;
    }
    const imageMatch = IMAGE_LINE.exec(line.trim());
    if (imageMatch !== null) {
      flushParagraph();
      const alt = imageMatch[1] ?? '';
      const path = imageMatch[2] as string;
      blocks.push({ type: 'image', image: makeImage(alt, path) });
      index += 1;
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading !== null) {
      flushParagraph();
      blocks.push({
        type: 'heading',
        level: heading[1]?.length === 1 ? 1 : heading[1]?.length === 2 ? 2 : 3,
        text: heading[2] ?? '',
      });
      index += 1;
      continue;
    }
    if (line.startsWith('> ')) {
      flushParagraph();
      const quote: string[] = [];
      while (index < lines.length && (lines[index] as string).startsWith('> ')) {
        quote.push((lines[index] as string).slice(2));
        index += 1;
      }
      blocks.push({ type: 'quote', text: quote.join('\n') });
      continue;
    }
    const ordered = /^\d+\.\s+/.test(line);
    const bullet = /^[-*]\s+/.test(line);
    if (ordered || bullet) {
      flushParagraph();
      const items: string[] = [];
      const pattern = ordered ? /^\d+\.\s+(.*)$/ : /^[-*]\s+(.*)$/;
      while (index < lines.length) {
        const match = pattern.exec(lines[index] as string);
        if (match === null) {
          break;
        }
        items.push(match[1] ?? '');
        index += 1;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }
    paragraph.push(line);
    index += 1;
  }
  flushParagraph();
  return { blocks, images: collected };
}

/** 由解析结果生成 wechat_article.images 契约（不含正文/密钥）。 */
export function toWechatImages(parsed: ParsedMarkdown): WechatImage[] {
  return parsed.images.map((image) => ({
    name: image.name,
    path: image.path,
    mime: image.mime,
    bytes: Math.max(1, image.bytes),
    external: image.external,
    ...(image.sourceUrl === undefined ? {} : { source_url: image.sourceUrl }),
  }));
}

/** 外链图片提示：必须先在微信后台转存后才能用于草稿。 */
export function externalImageWarnings(parsed: ParsedMarkdown): string[] {
  return parsed.images
    .filter((image) => image.external)
    .map((image) => `外链图片需先转存到微信素材库：${image.path}`);
}

export function assertNoScript(html: string): void {
  if (/<script[\s>]/i.test(html) || /javascript:/i.test(html)) {
    throw new MdeskError('MD_WECHAT_INVALID', 'HTML 含 script/javascript 协议', {
      remediation: '排版模板不得注入脚本；移除后重试',
      details: { field: 'html' },
    });
  }
}
