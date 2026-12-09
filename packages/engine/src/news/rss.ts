export interface ParsedFeedItem {
  title: string;
  url: string;
  summary: string;
  publishedAt: string;
}

function decodeXml(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_match, dec: string) => String.fromCodePoint(Number(dec)));
}

function stripHtml(text: string): string {
  return decodeXml(text.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function tagText(block: string, tag: string): string {
  const match = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(block);
  return match?.[1] === undefined ? '' : decodeXml(match[1]).trim();
}

function atomLink(block: string): string {
  const links = [...block.matchAll(/<link\b([^>]*)\/?>/gi)].map((match) => match[1] ?? '');
  const alternate = links.find((attrs) => !/rel="?self"?/.test(attrs));
  const href = /href="([^"]+)"/.exec(alternate ?? links[0] ?? '')?.[1];
  return href === undefined ? '' : decodeXml(href);
}

function normalizeDate(value: string, fallback: string): string {
  if (value.trim().length === 0) {
    return fallback;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : fallback;
}

function validHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/** 零依赖 RSS 2.0 + Atom 解析器：剥离 CDATA/HTML/实体，按 URL 去重。 */
export function parseFeedXml(xml: string, fetchedAt: string): ParsedFeedItem[] {
  const source = xml.replace(/^\uFEFF/, '');
  const isAtom = /<feed\b/i.test(source);
  const blockPattern = isAtom
    ? /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi
    : /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  const items: ParsedFeedItem[] = [];
  const seen = new Set<string>();
  for (const match of source.matchAll(blockPattern)) {
    const block = match[1] ?? '';
    const title = stripHtml(tagText(block, 'title'));
    const url = isAtom
      ? atomLink(block)
      : stripHtml(tagText(block, 'link')) || (/<link\b[^>]*href="([^"]+)"/i.exec(block)?.[1] ?? '');
    if (title.length === 0 || !validHttpUrl(url) || seen.has(url)) {
      continue;
    }
    seen.add(url);
    const summaryRaw = isAtom
      ? tagText(block, 'summary') || tagText(block, 'content')
      : tagText(block, 'description') || tagText(block, 'content:encoded');
    const published = isAtom
      ? tagText(block, 'updated') || tagText(block, 'published')
      : tagText(block, 'pubDate');
    items.push({
      title,
      url,
      summary: stripHtml(summaryRaw).slice(0, 500),
      publishedAt: normalizeDate(published, fetchedAt),
    });
  }
  return items;
}
