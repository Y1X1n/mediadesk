import { escapeHtml, stripMarkdown } from './html.js';

export type WechatThemeId = 'ink' | 'magazine' | 'warm_gray' | 'tech_notes' | 'classic';

export interface WechatTheme {
  id: WechatThemeId;
  label: string;
  accent: string;
  text: string;
  muted: string;
  background: string;
  quoteBackground: string;
  codeBackground: string;
  fontFamily: string;
  titleSize: string;
  bodySize: string;
  lineHeight: string;
  paragraphGap: string;
}

export const WECHAT_THEMES: ReadonlyArray<WechatTheme> = [
  {
    id: 'ink',
    label: '墨蓝商务',
    accent: '#1e3a5f',
    text: '#1f2933',
    muted: '#6b7280',
    background: '#ffffff',
    quoteBackground: '#f2f5f9',
    codeBackground: '#f6f8fa',
    fontFamily: '"PingFang SC","Microsoft YaHei",system-ui,sans-serif',
    titleSize: '22px',
    bodySize: '16px',
    lineHeight: '1.85',
    paragraphGap: '1.1em',
  },
  {
    id: 'magazine',
    label: '极简杂志',
    accent: '#111111',
    text: '#222222',
    muted: '#8a8a8a',
    background: '#ffffff',
    quoteBackground: '#f7f6f3',
    codeBackground: '#f7f6f3',
    fontFamily: 'Georgia,"Songti SC","SimSun",serif',
    titleSize: '24px',
    bodySize: '16px',
    lineHeight: '1.9',
    paragraphGap: '1.2em',
  },
  {
    id: 'warm_gray',
    label: '暖灰叙事',
    accent: '#8a5a44',
    text: '#3b3632',
    muted: '#8f847c',
    background: '#fdfcfb',
    quoteBackground: '#f4efea',
    codeBackground: '#f4efea',
    fontFamily: '"PingFang SC","Microsoft YaHei",system-ui,sans-serif',
    titleSize: '22px',
    bodySize: '16px',
    lineHeight: '1.9',
    paragraphGap: '1.15em',
  },
  {
    id: 'tech_notes',
    label: '技术笔记',
    accent: '#0f766e',
    text: '#1f2933',
    muted: '#64748b',
    background: '#ffffff',
    quoteBackground: '#f0fdfa',
    codeBackground: '#f1f5f9',
    fontFamily: '"JetBrains Mono","Cascadia Code","Microsoft YaHei",monospace',
    titleSize: '21px',
    bodySize: '15px',
    lineHeight: '1.85',
    paragraphGap: '1em',
  },
  {
    id: 'classic',
    label: '经典阅读',
    accent: '#7c2d12',
    text: '#292524',
    muted: '#78716c',
    background: '#fffefb',
    quoteBackground: '#faf5ef',
    codeBackground: '#f5f5f4',
    fontFamily: '"Songti SC","SimSun",Georgia,serif',
    titleSize: '23px',
    bodySize: '17px',
    lineHeight: '2',
    paragraphGap: '1.2em',
  },
];

export function getTheme(id: string): WechatTheme {
  return WECHAT_THEMES.find((theme) => theme.id === id) ?? (WECHAT_THEMES[0] as WechatTheme);
}

export interface RenderedWechatArticle {
  title: string;
  digest: string;
  htmlBody: string;
  themeId: WechatThemeId;
}

export type ImageResolver = (src: string) => string | null;

function renderInline(text: string, theme: WechatTheme, resolveImage: ImageResolver): string {
  let output = escapeHtml(text);
  output = output.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_match, alt: string, src: string) => {
    const resolved = resolveImage(src.trim());
    if (resolved === null) {
      return '';
    }
    return `<img src="${resolved.replace(/"/g, '&quot;')}" alt="${alt}" style="max-width:100%;height:auto;border-radius:6px;display:block;margin:10px auto;" />`;
  });
  output = output.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, label: string, href: string) => {
    const safe = /^https?:\/\//i.test(href.trim()) ? href.trim() : null;
    if (safe === null) {
      return label;
    }
    return `<a href="${safe.replace(/"/g, '&quot;')}" style="color:${theme.accent};text-decoration:none;border-bottom:1px solid ${theme.accent};">${label}</a>`;
  });
  output = output.replace(
    /`([^`]+)`/g,
    `<code style="background:${theme.codeBackground};padding:1px 5px;border-radius:4px;font-size:90%;">$1</code>`,
  );
  output = output.replace(
    /\*\*([^*]+)\*\*/g,
    `<strong style="color:${theme.text};font-weight:600;">$1</strong>`,
  );
  output = output.replace(/(^|[^*])\*([^*]+)\*/g, `$1<em style="font-style:italic;">$2</em>`);
  return output;
}

function paragraphStyle(theme: WechatTheme): string {
  return `margin:0 0 ${theme.paragraphGap};color:${theme.text};font-size:${theme.bodySize};line-height:${theme.lineHeight};letter-spacing:0.02em;`;
}

export function renderWechatMarkdown(
  markdown: string,
  themeId: string,
  resolveImage: ImageResolver,
): RenderedWechatArticle {
  const theme = getTheme(themeId);
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: string[] = [];
  let title = '';
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      index += 1;
      continue;
    }
    if (trimmed.startsWith('```')) {
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !(lines[index] ?? '').trim().startsWith('```')) {
        code.push(lines[index] ?? '');
        index += 1;
      }
      index += 1;
      blocks.push(
        `<pre style="margin:0 0 ${theme.paragraphGap};padding:14px 16px;background:${theme.codeBackground};border-radius:8px;overflow-x:auto;font-size:13px;line-height:1.7;color:${theme.text};"><code>${escapeHtml(code.join('\n'))}</code></pre>`,
      );
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (heading !== null) {
      const level = heading[1]?.length ?? 1;
      const text = heading[2] ?? '';
      const inline = renderInline(text, theme, resolveImage);
      if (level === 1) {
        if (title.length === 0) {
          title = stripMarkdown(text);
        }
        blocks.push(
          `<h1 style="margin:0 0 0.6em;color:${theme.accent};font-size:${theme.titleSize};font-weight:600;line-height:1.5;letter-spacing:-0.01em;">${inline}</h1>`,
        );
      } else if (level === 2) {
        blocks.push(
          `<h2 style="margin:1.6em 0 0.6em;color:${theme.accent};font-size:19px;font-weight:600;border-left:3px solid ${theme.accent};padding-left:10px;line-height:1.5;">${inline}</h2>`,
        );
      } else {
        blocks.push(
          `<h3 style="margin:1.3em 0 0.5em;color:${theme.text};font-size:17px;font-weight:600;line-height:1.5;">${inline}</h3>`,
        );
      }
      index += 1;
      continue;
    }
    if (/^([-*_])\1{2,}$/.test(trimmed)) {
      blocks.push(`<hr style="border:none;border-top:1px solid #e5e7eb;margin:1.6em 0;" />`);
      index += 1;
      continue;
    }
    if (trimmed.startsWith('>')) {
      const quote: string[] = [];
      while (index < lines.length && (lines[index] ?? '').trim().startsWith('>')) {
        quote.push((lines[index] ?? '').trim().replace(/^>\s?/, ''));
        index += 1;
      }
      blocks.push(
        `<blockquote style="margin:0 0 ${theme.paragraphGap};padding:12px 16px;background:${theme.quoteBackground};border-left:3px solid ${theme.accent};color:${theme.muted};font-size:${theme.bodySize};line-height:${theme.lineHeight};">${quote
          .map((item) => renderInline(item, theme, resolveImage))
          .join('<br/>')}</blockquote>`,
      );
      continue;
    }
    const listMatch = /^([-*]|\d+\.)\s+/.exec(trimmed);
    if (listMatch !== null) {
      const ordered = /\d+\./.test(listMatch[1] ?? '');
      const items: string[] = [];
      while (index < lines.length) {
        const candidate = (lines[index] ?? '').trim();
        const match = /^([-*]|\d+\.)\s+(.*)$/.exec(candidate);
        if (match === null) {
          break;
        }
        items.push(renderInline(match[2] ?? '', theme, resolveImage));
        index += 1;
      }
      const tag = ordered ? 'ol' : 'ul';
      const marker = ordered ? 'decimal' : 'disc';
      blocks.push(
        `<${tag} style="margin:0 0 ${theme.paragraphGap};padding-left:1.4em;color:${theme.text};font-size:${theme.bodySize};line-height:${theme.lineHeight};list-style-type:${marker};">${items
          .map((item) => `<li style="margin:0.3em 0;">${item}</li>`)
          .join('')}</${tag}>`,
      );
      continue;
    }
    const paragraph: string[] = [];
    while (index < lines.length) {
      const candidate = (lines[index] ?? '').trim();
      if (
        candidate.length === 0 ||
        candidate.startsWith('#') ||
        candidate.startsWith('>') ||
        candidate.startsWith('```') ||
        /^([-*]|\d+\.)\s+/.test(candidate) ||
        /^([-*_])\1{2,}$/.test(candidate)
      ) {
        break;
      }
      paragraph.push(candidate);
      index += 1;
    }
    if (paragraph.length > 0) {
      blocks.push(
        `<p style="${paragraphStyle(theme)}">${paragraph
          .map((item) => renderInline(item, theme, resolveImage))
          .join('<br/>')}</p>`,
      );
    }
  }
  const htmlBody = `<section style="background:${theme.background};color:${theme.text};font-family:${theme.fontFamily};padding:6px 2px;">${blocks.join('')}</section>`;
  return {
    title,
    digest: stripMarkdown(markdown).slice(0, 120),
    htmlBody,
    themeId: theme.id,
  };
}

export { stripMarkdown };
