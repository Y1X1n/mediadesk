import { WECHAT_THEMES, type WechatTheme } from '@mediadesk/core';
import type { MarkdownBlock, ParsedMarkdown } from './markdown.js';
import { assertNoScript } from './markdown.js';

export interface ThemeTokens {
  background: string;
  text: string;
  muted: string;
  accent: string;
  quoteBackground: string;
  quoteBorder: string;
  headingFont: string;
  bodyFont: string;
  headingWeight: number;
  headingAlign: 'left' | 'center';
  lineHeight: number;
  bodySize: number;
  h1Size: number;
  h2Size: number;
  radius: number;
  paragraphGap: number;
  listMarker: 'disc' | 'decimal';
}

/** 自研主题：只用系统安全字体，不依赖外链字体/目标站点样式。 */
export const THEME_TOKENS: Record<WechatTheme, ThemeTokens> = {
  minimal: {
    background: '#ffffff',
    text: '#1f2328',
    muted: '#6b7280',
    accent: '#111827',
    quoteBackground: '#f6f7f9',
    quoteBorder: '#d0d7de',
    headingFont: "-apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif",
    bodyFont: "-apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif",
    headingWeight: 600,
    headingAlign: 'left',
    lineHeight: 1.8,
    bodySize: 16,
    h1Size: 24,
    h2Size: 19,
    radius: 4,
    paragraphGap: 18,
    listMarker: 'disc',
  },
  magazine: {
    background: '#fbf8f3',
    text: '#2a2118',
    muted: '#8a7a66',
    accent: '#a0522d',
    quoteBackground: '#f3e9dc',
    quoteBorder: '#c98a5e',
    headingFont: "'Songti SC', 'SimSun', Georgia, serif",
    bodyFont: "'Songti SC', 'SimSun', Georgia, serif",
    headingWeight: 700,
    headingAlign: 'center',
    lineHeight: 1.9,
    bodySize: 16,
    h1Size: 26,
    h2Size: 20,
    radius: 0,
    paragraphGap: 20,
    listMarker: 'disc',
  },
  warm: {
    background: '#fff9f5',
    text: '#3a2b25',
    muted: '#9a7b6d',
    accent: '#c0563c',
    quoteBackground: '#fdeee7',
    quoteBorder: '#e8a98f',
    headingFont: "-apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif",
    bodyFont: "-apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif",
    headingWeight: 600,
    headingAlign: 'left',
    lineHeight: 1.85,
    bodySize: 16,
    h1Size: 25,
    h2Size: 19,
    radius: 10,
    paragraphGap: 18,
    listMarker: 'disc',
  },
  tech: {
    background: '#0f172a',
    text: '#e2e8f0',
    muted: '#94a3b8',
    accent: '#38bdf8',
    quoteBackground: '#1e293b',
    quoteBorder: '#38bdf8',
    headingFont: "'SF Mono', Menlo, Consolas, monospace",
    bodyFont: "-apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif",
    headingWeight: 700,
    headingAlign: 'left',
    lineHeight: 1.8,
    bodySize: 15,
    h1Size: 24,
    h2Size: 18,
    radius: 6,
    paragraphGap: 16,
    listMarker: 'disc',
  },
  editorial: {
    background: '#ffffff',
    text: '#141414',
    muted: '#5c5c5c',
    accent: '#8b1e1e',
    quoteBackground: '#f5f2ee',
    quoteBorder: '#8b1e1e',
    headingFont: "'Songti SC', 'SimSun', Georgia, serif",
    bodyFont: "-apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif",
    headingWeight: 700,
    headingAlign: 'left',
    lineHeight: 1.9,
    bodySize: 16,
    h1Size: 27,
    h2Size: 20,
    radius: 0,
    paragraphGap: 20,
    listMarker: 'decimal',
  },
};

export function isWechatTheme(value: string): value is WechatTheme {
  return (WECHAT_THEMES as readonly string[]).includes(value);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function inline(value: string): string {
  // 仅支持 **加粗** 与 `行内代码`；其余按文本转义，避免注入。
  return escapeHtml(value)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code style="background:#f1f3f5;padding:1px 4px;border-radius:3px;">$1</code>')
    .replace(/\n/g, '<br/>');
}

function stylePairs(pairs: Record<string, string | number>): string {
  return Object.entries(pairs)
    .map(([key, value]) => `${key}:${String(value)}`)
    .join(';');
}

/**
 * 渲染微信兼容 HTML：所有样式内联、无 `<script>`、无外部字体/样式表；
 * 图片使用 `<img>`（外链保留原地址，需转存后再用于草稿）。
 */
export function renderWechatHtml(parsed: ParsedMarkdown, theme: WechatTheme): string {
  const tokens = THEME_TOKENS[theme];
  const sectionStyle = stylePairs({
    background: tokens.background,
    color: tokens.text,
    'font-family': tokens.bodyFont,
    'font-size': `${String(tokens.bodySize)}px`,
    'line-height': String(tokens.lineHeight),
    padding: '20px 16px',
    'word-break': 'break-word',
  });
  const parts: string[] = [`<section style="${sectionStyle}">`];
  for (const block of parsed.blocks) {
    parts.push(renderBlock(block, tokens));
  }
  parts.push('</section>');
  const html = parts.join('\n');
  assertNoScript(html);
  return html;
}

function renderBlock(block: MarkdownBlock, tokens: ThemeTokens): string {
  switch (block.type) {
    case 'heading': {
      const size = block.level === 1 ? tokens.h1Size : block.level === 2 ? tokens.h2Size : tokens.bodySize + 1;
      const margin = block.level === 1 ? '8px 0 18px' : '22px 0 12px';
      const style = stylePairs({
        'font-family': tokens.headingFont,
        'font-size': `${String(size)}px`,
        'font-weight': tokens.headingWeight,
        color: tokens.accent,
        'text-align': tokens.headingAlign,
        margin,
        'line-height': '1.4',
      });
      const tag = block.level === 1 ? 'h1' : block.level === 2 ? 'h2' : 'h3';
      return `<${tag} style="${style}">${inline(block.text)}</${tag}>`;
    }
    case 'paragraph': {
      const style = stylePairs({
        margin: `0 0 ${String(tokens.paragraphGap)}px`,
        'text-align': 'justify',
      });
      return `<p style="${style}">${inline(block.text)}</p>`;
    }
    case 'quote': {
      const style = stylePairs({
        margin: `0 0 ${String(tokens.paragraphGap)}px`,
        padding: '12px 14px',
        'background-color': tokens.quoteBackground,
        'border-left': `4px solid ${tokens.quoteBorder}`,
        'border-radius': `${String(tokens.radius)}px`,
        color: tokens.muted,
      });
      return `<blockquote style="${style}">${inline(block.text)}</blockquote>`;
    }
    case 'list': {
      const tag = block.ordered ? 'ol' : 'ul';
      const style = stylePairs({
        margin: `0 0 ${String(tokens.paragraphGap)}px`,
        'padding-left': '22px',
        'list-style-type': block.ordered ? 'decimal' : tokens.listMarker,
      });
      const items = block.items
        .map((item) => `<li style="margin:0 0 6px;">${inline(item)}</li>`)
        .join('');
      return `<${tag} style="${style}">${items}</${tag}>`;
    }
    case 'code': {
      const style = stylePairs({
        margin: `0 0 ${String(tokens.paragraphGap)}px`,
        padding: '12px',
        'background-color': tokens.quoteBackground,
        'border-radius': `${String(tokens.radius)}px`,
        'font-family': "'SF Mono', Menlo, Consolas, monospace",
        'font-size': '13px',
        'white-space': 'pre-wrap',
        overflow: 'auto',
      });
      return `<pre style="${style}"><code>${escapeHtml(block.text)}</code></pre>`;
    }
    case 'image': {
      const { image } = block;
      const figureStyle = stylePairs({
        margin: `0 0 ${String(tokens.paragraphGap)}px`,
        'text-align': 'center',
      });
      const imgStyle = stylePairs({
        'max-width': '100%',
        'border-radius': `${String(tokens.radius)}px`,
        display: 'block',
        margin: '0 auto',
      });
      const caption =
        image.alt.length > 0
          ? `<figcaption style="font-size:12px;color:${tokens.muted};margin-top:6px;">${escapeHtml(image.alt)}</figcaption>`
          : '';
      return `<figure style="${figureStyle}"><img src="${escapeHtml(image.path)}" alt="${escapeHtml(image.alt)}" style="${imgStyle}"/>${caption}</figure>`;
    }
    default: {
      return '';
    }
  }
}

/** 6 组标题候选（≤32 字），基于标题/正文关键词，不复制目标站点。 */
export function buildWechatTitles(
  subject: string,
  result: string,
): Array<{ title: string; style: 'curiosity' | 'result' | 'conflict' | 'howto' | 'question' | 'list' }> {
  const clean = (value: string): string => value.replace(/[。！？!?，,；;：:\n]/g, '').trim();
  const topic = clean(subject).slice(0, 14) || '这件事';
  const outcome = clean(result).slice(0, 14) || '真实结果';
  const candidates: Array<{ title: string; style: 'curiosity' | 'result' | 'conflict' | 'howto' | 'question' | 'list' }> = [
    { title: `${outcome}的真实记录`, style: 'result' },
    { title: `为什么${topic}值得重做一次`, style: 'curiosity' },
    { title: `${topic}：被忽略的现场细节`, style: 'conflict' },
    { title: `我是怎么把${topic}讲清楚的`, style: 'howto' },
    { title: `${topic}真的有效吗？`, style: 'question' },
    { title: `${outcome}背后的 5 个细节`, style: 'list' },
  ];
  return candidates.map((entry) => ({ ...entry, title: Array.from(entry.title).slice(0, 32).join('') }));
}
