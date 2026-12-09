const DANGEROUS_TAGS = [
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'svg',
  'math',
  'template',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'link',
  'meta',
  'base',
  'video',
  'audio',
  'source',
];

/** 补全 XSS 过滤：禁用 script/svg/iframe/on* 事件、javascript: 协议与 srcdoc。 */
export function sanitizeHtml(html: string): string {
  let output = html;
  output = output.replace(/<!--[\s\S]*?-->/g, '');
  for (const tag of DANGEROUS_TAGS) {
    output = output.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi'), '');
    output = output.replace(new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi'), '');
  }
  output = output.replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '');
  output = output.replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '');
  output = output.replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '');
  output = output.replace(/\ssrcdoc\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  output = output.replace(
    /\s(?:href|src|xlink:href)\s*=\s*"\s*(?:javascript|vbscript|data:text\/html)[^"]*"/gi,
    ' href="#"',
  );
  output = output.replace(
    /\s(?:href|src|xlink:href)\s*=\s*'\s*(?:javascript|vbscript|data:text\/html)[^']*'/gi,
    " href='#'",
  );
  output = output.replace(/style\s*=\s*"([^"]*)"/gi, (_match, declarations: string) =>
    /expression\s*\(|url\s*\(\s*['"]?\s*javascript:/i.test(declarations)
      ? 'style=""'
      : `style="${declarations}"`,
  );
  return output;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function stripMarkdown(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
