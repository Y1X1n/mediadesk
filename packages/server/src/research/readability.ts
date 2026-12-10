export interface ExtractedPage {
  canonicalUrl: string;
  title: string;
  author: string;
  publishedAt: string | null;
  excerpt: string;
  contentMarkdown: string;
  charCount: number;
}

const ENTITY_MAP: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  middot: '·',
};

function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_match, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&([a-zA-Z]+);/g, (match, name: string) => ENTITY_MAP[name] ?? match);
}

function stripNoise(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(
      /<(script|style|noscript|svg|iframe|form|nav|aside|footer|header)\b[^>]*>[\s\S]*?<\/\1>/gi,
      '',
    )
    .replace(/<(script|style|noscript|svg|iframe|form|nav|aside|footer|header)\b[^>]*\/>/gi, '');
}

function textLength(html: string): number {
  return decodeEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim().length;
}

function extractBalancedDiv(html: string, identifier: string): string | null {
  const opening = new RegExp(
    `<div[^>]*(?:id|class)=["'][^"']*${identifier}[^"']*["'][^>]*>`,
    'i',
  ).exec(html);
  if (opening === null) {
    return null;
  }
  const start = opening.index + opening[0].length;
  let depth = 1;
  const tagPattern = /<div\b[^>]*>|<\/div>/gi;
  tagPattern.lastIndex = start;
  let match: RegExpExecArray | null = tagPattern.exec(html);
  while (match !== null) {
    depth += match[0].startsWith('</') ? -1 : 1;
    if (depth === 0) {
      return html.slice(start, match.index);
    }
    match = tagPattern.exec(html);
  }
  return null;
}

function extractByTag(html: string, tag: string): string | null {
  const match = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(html);
  return match?.[1] ?? null;
}

function metaContent(html: string, patterns: RegExp[]): string {
  for (const pattern of patterns) {
    const match = pattern.exec(html);
    if (match?.[1] !== undefined && match[1].trim().length > 0) {
      return decodeEntities(match[1].trim());
    }
  }
  return '';
}

function toMarkdown(html: string): string {
  let output = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi, (_m, text: string) => `\n# ${text}\n`)
    .replace(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi, (_m, text: string) => `\n## ${text}\n`)
    .replace(/<h3\b[^>]*>([\s\S]*?)<\/h3>/gi, (_m, text: string) => `\n### ${text}\n`)
    .replace(/<h4\b[^>]*>([\s\S]*?)<\/h4>/gi, (_m, text: string) => `\n#### ${text}\n`)
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/li>/gi, '\n')
    .replace(/<p\b[^>]*>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<blockquote\b[^>]*>/gi, '\n> ')
    .replace(/<\/blockquote>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  output = decodeEntities(output)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return output;
}

/**
 * 自研轻量 Readability：剔除噪声 → 指定容器/正文标签候选 → 文字密度择优 → Markdown 化。
 * 纯函数，可用真实 HTML 单测；不依赖任何 DOM 库或原生模块。
 */
export function extractReadableContent(html: string, url: string): ExtractedPage {
  const capped = html.slice(0, 3_000_000);
  const cleaned = stripNoise(capped);
  const candidates: Array<{ html: string; score: number; label: string }> = [];
  const push = (content: string | null, label: string): void => {
    if (content === null) {
      return;
    }
    const length = textLength(content);
    const paragraphs = (content.match(/<\/(?:p|div|li|h[1-6])>/gi) ?? []).length;
    if (length > 80) {
      candidates.push({ html: content, score: length + paragraphs * 30, label });
    }
  };
  for (const identifier of [
    'js_content',
    'RichText',
    'markdown-body',
    'article-content',
    'post-content',
    'article-body',
    'content',
  ]) {
    push(extractBalancedDiv(cleaned, identifier), identifier);
  }
  push(extractByTag(cleaned, 'article'), 'article');
  push(extractByTag(cleaned, 'main'), 'main');
  const body = extractByTag(cleaned, 'body') ?? cleaned;
  push(body, 'body');
  const best = candidates.sort((left, right) => right.score - left.score)[0];
  const bodyLength = textLength(body);
  const mainHtml =
    best !== undefined && (best.label === 'body' || textLength(best.html) >= bodyLength * 0.2)
      ? best.html
      : body;
  const contentMarkdown = toMarkdown(mainHtml);
  const title =
    metaContent(cleaned, [
      /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+name=["']twitter:title["'][^>]+content=["']([^"']+)["']/i,
      /<title[^>]*>([\s\S]*?)<\/title>/i,
    ]) || '未命名页面';
  const author = metaContent(cleaned, [
    /<meta[^>]+name=["']author["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+property=["']article:author["'][^>]+content=["']([^"']+)["']/i,
    /<span[^>]+id=["']js_name["'][^>]*>([\s\S]*?)<\/span>/i,
  ]);
  const publishedAt = metaContent(cleaned, [
    /<meta[^>]+property=["']article:published_time["'][^>]+content=["']([^"']+)["']/i,
    /<time[^>]+datetime=["']([^"']+)["']/i,
    /<em[^>]+id=["']publish_time["'][^>]*>([\s\S]*?)<\/em>/i,
  ]);
  const canonical = metaContent(cleaned, [
    /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i,
    /<meta[^>]+property=["']og:url["'][^>]+content=["']([^"']+)["']/i,
  ]);
  return {
    canonicalUrl: canonical.length > 0 ? canonical : url,
    title,
    author,
    publishedAt: publishedAt.length > 0 ? publishedAt : null,
    excerpt: contentMarkdown.slice(0, 180),
    contentMarkdown,
    charCount: contentMarkdown.length,
  };
}
