import { COVER_TEMPLATE_INVALID, coverError } from './errors.js';

export type CoverPreset = 'wechat_head' | 'video_vertical' | 'video_horizontal';
export type CoverTheme = 'ink' | 'paper' | 'brand';

export interface CoverPresetSpec {
  width: number;
  height: number;
  /** 图片生成通道请求尺寸（OpenAI 兼容端点常用尺寸）。 */
  channelSize: string;
}

export const COVER_PRESETS: Record<CoverPreset, CoverPresetSpec> = {
  /** 公众号头图 2.35:1。 */
  wechat_head: { width: 2350, height: 1000, channelSize: '1792x1024' },
  /** 视频竖封面 3:4。 */
  video_vertical: { width: 1080, height: 1440, channelSize: '1024x1536' },
  /** 横封面 16:9（导出包）。 */
  video_horizontal: { width: 1920, height: 1080, channelSize: '1536x1024' },
};

export interface CoverThemeTokens {
  background: string;
  band: string;
  accent: string;
  text: string;
  muted: string;
}

export const COVER_THEMES: Record<CoverTheme, CoverThemeTokens> = {
  ink: { background: '#0F1720', band: '#1B2A3A', accent: '#F2C14E', text: '#F5F7FA', muted: '#9FB0C0' },
  paper: { background: '#F7F3EA', band: '#EFE6D4', accent: '#B4441C', text: '#1F2328', muted: '#6B6257' },
  brand: { background: '#0B3D5C', band: '#0F5378', accent: '#6FD3C7', text: '#FFFFFF', muted: '#BFDDEA' },
};

/** 系统字体栈：不含任何外链或嵌入字体文件。 */
export const COVER_FONT_STACK =
  '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "Source Han Sans SC", "Hiragino Sans GB", system-ui, sans-serif';

/** 字号下限：28 px @1080 宽，按画布宽度等比放大。 */
export function minTitleFontPx(width: number): number {
  return Math.max(28, Math.round((28 * width) / 1080));
}

export interface CoverRequest {
  preset: CoverPreset;
  title: string;
  subtitle?: string;
  /** YYYY-MM-DD；不传则不绘制日期。 */
  date?: string;
  theme?: CoverTheme;
  /** 图片通道提示词；提供且通道可用时优先生成图片。 */
  imagePrompt?: string;
}

export interface CoverTitleLayout {
  lines: string[];
  fontSize: number;
  /** 是否因超过 2 行在字号下限处截断。 */
  truncated: boolean;
  lineHeight: number;
}

export interface CoverPlan {
  preset: CoverPreset;
  width: number;
  height: number;
  ratio: number;
  theme: CoverTheme;
  svg: string;
  title: CoverTitleLayout;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TITLE_MAX_CHARS = 120;

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** 字符宽度估算（em）：CJK/emoji 1.0，ASCII 字母数字 0.55，空白 0.28，其他标点 0.5。 */
export function charWidthEm(char: string): number {
  const code = char.codePointAt(0) ?? 0;
  if (code === 0x20 || code === 0x09) {
    return 0.28;
  }
  if (code < 0x80) {
    if (/[A-Za-z0-9]/.test(char)) {
      return 0.55;
    }
    return 0.5;
  }
  // CJK 统一表意文字、假名、谚文、全角符号与 emoji 按 1em。
  return 1;
}

export function measureText(text: string, fontSize: number): number {
  let width = 0;
  for (const char of text) {
    width += charWidthEm(char) * fontSize;
  }
  return width;
}

function tokenize(text: string): string[] {
  return text.match(/[A-Za-z0-9]+(?:[.'’-][A-Za-z0-9]+)*|\s+|./gu) ?? [];
}

/** 按宽度贪心换行；ASCII 词不拆，超长单词按字符硬切。 */
export function wrapText(text: string, fontSize: number, maxWidth: number): string[] {
  const lines: string[] = [];
  let current = '';
  const flush = (): void => {
    const trimmed = current.replace(/\s+$/u, '');
    if (trimmed !== '') {
      lines.push(trimmed);
    }
    current = '';
  };
  for (const token of tokenize(text)) {
    const candidate = current + token;
    if (measureText(candidate, fontSize) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (/^\s+$/u.test(token)) {
      flush();
      continue;
    }
    if (current.trim() === '') {
      // 单 token 超宽：按字符硬切。
      let chunk = '';
      for (const char of token) {
        if (measureText(chunk + char, fontSize) > maxWidth && chunk !== '') {
          lines.push(chunk);
          chunk = char;
        } else {
          chunk += char;
        }
      }
      current = chunk;
      continue;
    }
    flush();
    current = token;
  }
  flush();
  return lines;
}

function truncateToWidth(text: string, fontSize: number, maxWidth: number): string {
  const ellipsis = '…';
  let out = text;
  while (out !== '' && measureText(`${out}${ellipsis}`, fontSize) > maxWidth) {
    out = [...out].slice(0, -1).join('');
  }
  return `${out.trimEnd()}${ellipsis}`;
}

/** 标题最多 2 行：先逐级缩字号，到下限仍溢出则截断并标记 truncated。 */
export function layoutTitle(title: string, width: number, maxWidth: number): CoverTitleLayout {
  const minFont = minTitleFontPx(width);
  const startFont = Math.max(minFont, Math.round(width * 0.055));
  for (let fontSize = startFont; fontSize >= minFont; fontSize -= 4) {
    const lines = wrapText(title, fontSize, maxWidth);
    if (lines.length <= 2) {
      return {
        lines,
        fontSize,
        truncated: false,
        lineHeight: Math.round(fontSize * 1.18),
      };
    }
  }
  const lines = wrapText(title, minFont, maxWidth).slice(0, 2);
  const last = lines[1] ?? '';
  lines[1] = truncateToWidth(last, minFont, maxWidth);
  return { lines, fontSize: minFont, truncated: true, lineHeight: Math.round(minFont * 1.18) };
}

function assertRequest(request: CoverRequest): void {
  const preset = COVER_PRESETS[request.preset];
  if (preset === undefined) {
    throw coverError(COVER_TEMPLATE_INVALID, '封面预设非法', {
      remediation: '使用 wechat_head / video_vertical / video_horizontal',
      details: { preset: String(request.preset) },
    });
  }
  if (typeof request.title !== 'string' || request.title.trim() === '') {
    throw coverError(COVER_TEMPLATE_INVALID, '封面标题不能为空', {
      remediation: '提供 1–120 字标题',
      details: { field: 'title' },
    });
  }
  if (request.date !== undefined && !DATE_PATTERN.test(request.date)) {
    throw coverError(COVER_TEMPLATE_INVALID, '封面日期格式非法', {
      remediation: '使用 YYYY-MM-DD',
      details: { field: 'date' },
    });
  }
}

/**
 * 生成确定性封面 SVG：纯色/双色背景 + 几何装饰 + 标题（最多 2 行）+ 副标题/日期。
 * 不含外链字体/图片/脚本；同一输入输出完全一致。
 */
export function buildCoverPlan(request: CoverRequest): CoverPlan {
  assertRequest(request);
  const spec = COVER_PRESETS[request.preset];
  const theme: CoverTheme = request.theme ?? 'ink';
  const tokens = COVER_THEMES[theme];
  const padding = Math.max(28, Math.round(Math.min(spec.width, spec.height) * 0.06));
  const contentWidth = spec.width - padding * 2;
  const title = [...request.title.trim()].slice(0, TITLE_MAX_CHARS).join('');
  const layout = layoutTitle(title, spec.width, contentWidth);
  const eyebrowSize = Math.max(18, Math.round(spec.width * 0.018));
  const metaSize = Math.max(18, Math.round(spec.width * 0.017));
  const eyebrowY = padding + eyebrowSize;
  const titleStartY = Math.round(spec.height * 0.4);
  const titleElements = layout.lines.map((line, index) => {
    const y = titleStartY + index * layout.lineHeight;
    return `  <text x="${padding}" y="${y}" font-family="${COVER_FONT_STACK}" font-size="${layout.fontSize}" font-weight="700" fill="${tokens.text}">${escapeXml(line)}</text>`;
  });
  const subtitle =
    request.subtitle !== undefined && request.subtitle.trim() !== ''
      ? [...request.subtitle.trim()].slice(0, 60).join('')
      : '';
  const meta = [request.date, ...(subtitle === '' ? [] : [subtitle])].filter((part) => part !== '').join(' · ');
  const metaY = spec.height - padding;
  const bandWidth = Math.round(spec.width * 0.42);
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${spec.width}" height="${spec.height}" viewBox="0 0 ${spec.width} ${spec.height}" role="img" aria-label="${escapeXml(title)}">`,
    `  <title>${escapeXml(title)}</title>`,
    `  <rect width="${spec.width}" height="${spec.height}" fill="${tokens.background}"/>`,
    `  <polygon points="${spec.width - bandWidth},0 ${spec.width},0 ${spec.width},${spec.height} ${spec.width - bandWidth - Math.round(spec.height * 0.3)},${spec.height}" fill="${tokens.band}"/>`,
    `  <circle cx="${spec.width - padding}" cy="${padding}" r="${Math.round(spec.height * 0.12)}" fill="none" stroke="${tokens.accent}" stroke-width="${Math.max(4, Math.round(spec.width * 0.002))}" opacity="0.65"/>`,
    `  <rect x="${padding}" y="${padding}" width="${Math.round(spec.width * 0.06)}" height="${Math.max(6, Math.round(spec.width * 0.004))}" fill="${tokens.accent}"/>`,
    `  <text x="${padding}" y="${eyebrowY}" font-family="${COVER_FONT_STACK}" font-size="${eyebrowSize}" fill="${tokens.muted}" letter-spacing="${Math.max(1, Math.round(spec.width * 0.0008))}">MEDIADESK</text>`,
    ...titleElements,
    meta === ''
      ? ''
      : `  <text x="${padding}" y="${metaY}" font-family="${COVER_FONT_STACK}" font-size="${metaSize}" fill="${tokens.muted}">${escapeXml(meta)}</text>`,
    `  <rect x="${padding}" y="${metaY - Math.round(metaSize * 2.2)}" width="${Math.round(spec.width * 0.1)}" height="${Math.max(4, Math.round(spec.width * 0.003))}" fill="${tokens.accent}"/>`,
    '</svg>',
  ]
    .filter((line) => line !== '')
    .join('\n');
  return {
    preset: request.preset,
    width: spec.width,
    height: spec.height,
    ratio: Math.round((spec.width / spec.height) * 100) / 100,
    theme,
    svg,
    title: layout,
  };
}

/** 校验输出 SVG 的基本结构（尺寸/字体栈/无外链）。 */
export function assertCoverSvg(plan: CoverPlan): void {
  const svg = plan.svg;
  if (!svg.startsWith('<svg ') || !svg.includes(`width="${plan.width}"`) || !svg.includes(`height="${plan.height}"`)) {
    throw coverError(COVER_TEMPLATE_INVALID, '封面 SVG 尺寸与预设不一致', {
      details: { preset: plan.preset, width: plan.width, height: plan.height },
    });
  }
  // xmlns 是命名空间标识，不是外部资源；只拒绝真正的外链/脚本/嵌入字体。
  const withoutXmlns = svg.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '');
  if (/https?:\/\//i.test(withoutXmlns) || /@font-face/i.test(svg) || /<script/i.test(svg)) {
    throw coverError(COVER_TEMPLATE_INVALID, '封面 SVG 含外链/脚本/嵌入字体', {
      remediation: '模板必须离线、无外部字体与脚本',
      details: { preset: plan.preset },
    });
  }
}
