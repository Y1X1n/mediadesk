import {
  WECHAT_COVER_HEIGHT,
  WECHAT_COVER_WIDTH,
  WECHAT_THEME_LABELS,
  type WechatTheme,
} from '@mediadesk/core';
import { THEME_TOKENS } from './html.js';
import { wechatError, WECHAT_INVALID } from './errors.js';

export interface WechatCoverInput {
  title: string;
  author: string;
  theme: WechatTheme;
  subtitle?: string;
}

export interface WechatCoverPlan {
  width: number;
  height: number;
  ratio: number;
  svg: string;
  /** 若用户提供原图，按 2.35:1 居中裁剪的百分比（微信 cover_info.crop_percent_list 兼容）。 */
  cropPercent: { left: number; right: number; top: number; bottom: number };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** 计算 2.35:1 居中裁剪的百分比（原图宽高比不足/超出都居中裁）。 */
export function cropPercentFor2_35(
  sourceWidth: number,
  sourceHeight: number,
): { left: number; right: number; top: number; bottom: number } {
  if (!(sourceWidth > 0) || !(sourceHeight > 0)) {
    throw wechatError(WECHAT_INVALID, '封面原图尺寸非法', {
      details: { width: sourceWidth, height: sourceHeight },
    });
  }
  const target = WECHAT_COVER_WIDTH / WECHAT_COVER_HEIGHT;
  const current = sourceWidth / sourceHeight;
  if (current > target) {
    // 过宽：左右各裁 (1 - target/current)/2。
    const cut = ((1 - target / current) / 2) * 100;
    return { left: round(cut), right: round(cut), top: 0, bottom: 0 };
  }
  if (current < target) {
    // 过高：上下各裁 (1 - current/target)/2。
    const cut = ((1 - current / target) / 2) * 100;
    return { left: 0, right: 0, top: round(cut), bottom: round(cut) };
  }
  return { left: 0, right: 0, top: 0, bottom: 0 };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * 生成 2.35:1 封面 SVG（940×400），纯本地模板、系统安全字体，不依赖外链字体/图片。
 * 文本经 XML 转义；不写任何用户绝对路径。
 */
export function buildWechatCover(input: WechatCoverInput): WechatCoverPlan {
  const tokens = THEME_TOKENS[input.theme];
  const title = escapeXml(input.title.slice(0, 32));
  const author = escapeXml(input.author.slice(0, 16));
  const subtitle = escapeXml((input.subtitle ?? WECHAT_THEME_LABELS[input.theme]).slice(0, 40));
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(WECHAT_COVER_WIDTH)}" height="${String(WECHAT_COVER_HEIGHT)}" viewBox="0 0 ${String(WECHAT_COVER_WIDTH)} ${String(WECHAT_COVER_HEIGHT)}" role="img" aria-label="${title}">`,
    `  <rect width="${String(WECHAT_COVER_WIDTH)}" height="${String(WECHAT_COVER_HEIGHT)}" fill="${tokens.background}"/>`,
    `  <rect x="0" y="0" width="10" height="${String(WECHAT_COVER_HEIGHT)}" fill="${tokens.accent}"/>`,
    `  <text x="48" y="120" font-family="${escapeXml(tokens.headingFont)}" font-size="18" fill="${tokens.muted}">${subtitle}</text>`,
    `  <text x="48" y="196" font-family="${escapeXml(tokens.headingFont)}" font-size="44" font-weight="700" fill="${tokens.accent}">${title}</text>`,
    `  <text x="48" y="330" font-family="${escapeXml(tokens.bodyFont)}" font-size="20" fill="${tokens.text}">${author}</text>`,
    `  <rect x="48" y="352" width="96" height="4" fill="${tokens.quoteBorder}"/>`,
    '</svg>',
  ].join('\n');
  return {
    width: WECHAT_COVER_WIDTH,
    height: WECHAT_COVER_HEIGHT,
    ratio: round(WECHAT_COVER_WIDTH / WECHAT_COVER_HEIGHT),
    svg,
    cropPercent: cropPercentFor2_35(WECHAT_COVER_WIDTH, WECHAT_COVER_HEIGHT),
  };
}
