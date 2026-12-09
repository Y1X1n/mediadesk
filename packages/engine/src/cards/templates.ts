import { escapeHtml } from '../publish/html.js';
import type { CardSlide, CardThemeId } from './types.js';

export const CARD_THEMES: Record<
  CardThemeId,
  {
    name: string;
    desc: string;
    bg: string;
    cardBg: string;
    ink: string;
    sub: string;
    accent: string;
    accentSoft: string;
    border: string;
    isDark: boolean;
  }
> = {
  editorial_paper: {
    name: '纸感杂志',
    desc: '暖米纸底 · 出版级留白与陶橙点缀',
    bg: '#F7F4EE',
    cardBg: '#FFFDF9',
    ink: '#1C1917',
    sub: '#57534E',
    accent: '#C96442',
    accentSoft: '#F9ECE6',
    border: '#E5DFD5',
    isDark: false,
  },
  swiss_minimal: {
    name: '瑞士极简',
    desc: '高对比黑白秩序 · 醒目序号与粗横线',
    bg: '#FFFFFF',
    cardBg: '#F8FAFC',
    ink: '#0F172A',
    sub: '#475569',
    accent: '#0F172A',
    accentSoft: '#E2E8F0',
    border: '#CBD5E1',
    isDark: false,
  },
  warm_spark: {
    name: '暖橙笔记',
    desc: '小绿书爆款干货风 · 奶油底配暖橙高亮',
    bg: '#FFFBF5',
    cardBg: '#FFFFFF',
    ink: '#1E293B',
    sub: '#475569',
    accent: '#EA580C',
    accentSoft: '#FFF7ED',
    border: '#FED7AA',
    isDark: false,
  },
  ink_tech: {
    name: '墨黑极客',
    desc: '深石墨黑 · 适合 AI 工具与效率教程',
    bg: '#0F172A',
    cardBg: '#1E293B',
    ink: '#F8FAFC',
    sub: '#CBD5E1',
    accent: '#FB923C',
    accentSoft: 'rgba(251, 146, 60, 0.16)',
    border: 'rgba(248, 250, 252, 0.14)',
    isDark: true,
  },
  clean_tutorial: {
    name: '清爽教程',
    desc: '淡雾灰底 · 清晰步骤卡与翡翠绿提示',
    bg: '#F1F5F9',
    cardBg: '#FFFFFF',
    ink: '#0F172A',
    sub: '#475569',
    accent: '#047857',
    accentSoft: '#ECFDF5',
    border: '#CBD5E1',
    isDark: false,
  },
};

function pageLabel(index: number, total: number): string {
  return `P${String(index).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;
}

function bulletsHtml(slide: CardSlide, theme: (typeof CARD_THEMES)[CardThemeId]): string {
  if (slide.bullets.length === 0) {
    return '';
  }
  return slide.bullets
    .slice(0, 5)
    .map(
      (
        bullet,
        index,
      ) => `<div style="display:flex;gap:10px;align-items:flex-start;background:${theme.isDark ? 'rgba(248,250,252,0.06)' : '#FFFFFF'};border:1px solid ${theme.border};border-radius:10px;padding:9px 12px;margin-bottom:8px;">
        <span style="flex:0 0 auto;font-family:'Cascadia Mono',Consolas,monospace;font-size:11px;color:${theme.accent};padding-top:1px;">${String(index + 1).padStart(2, '0')}</span>
        <span style="font-size:14px;line-height:1.55;color:${theme.ink};">${escapeHtml(bullet)}</span>
      </div>`,
    )
    .join('');
}

/** 预览与 1080×1440 PNG 导出共用此函数，确保像素一致。 */
export function renderCardSlideHtml(
  slide: CardSlide,
  themeId: CardThemeId,
  totalCount: number,
): string {
  const theme = CARD_THEMES[themeId] ?? CARD_THEMES.editorial_paper;
  const isCover = slide.kind === 'cover';
  const image =
    slide.imageDataUrl !== undefined && slide.imageDataUrl !== null && slide.imageDataUrl.length > 0
      ? `<div style="margin-top:14px;flex:0 0 auto;"><img src="${slide.imageDataUrl}" alt="" style="width:100%;height:210px;object-fit:cover;border-radius:12px;display:block;" /></div>`
      : '';
  const headline = isCover
    ? `<h1 style="margin:0;font-size:38px;line-height:1.25;letter-spacing:-0.03em;font-weight:600;color:${theme.ink};">${escapeHtml(slide.heading)}</h1>`
    : `<h2 style="margin:0;font-size:26px;line-height:1.35;letter-spacing:-0.01em;font-weight:600;color:${theme.ink};">${escapeHtml(slide.heading)}</h2>`;
  const body =
    slide.body.trim().length > 0
      ? `<p style="margin:12px 0 0;font-size:${isCover ? '15px' : '14px'};line-height:1.75;color:${theme.sub};">${escapeHtml(slide.body)}</p>`
      : '';
  const highlight =
    slide.highlightBox.trim().length > 0
      ? `<div style="margin-top:auto;background:${theme.accentSoft};border:1px solid ${theme.border};border-radius:12px;padding:12px 14px;font-size:13px;line-height:1.6;color:${theme.ink};">${escapeHtml(slide.highlightBox)}</div>`
      : '<div style="margin-top:auto;"></div>';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" /><style>
*{box-sizing:border-box;}
html,body{margin:0;padding:0;background:${theme.bg};font-family:'PingFang SC','Microsoft YaHei','Segoe UI',system-ui,sans-serif;-webkit-font-smoothing:antialiased;}
.card{width:540px;height:720px;background:${theme.cardBg};padding:40px 36px 32px;display:flex;flex-direction:column;overflow:hidden;position:relative;}
.kicker{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 11px;border-radius:999px;background:${theme.accentSoft};color:${theme.accent};font-size:11px;font-weight:600;letter-spacing:0.04em;align-self:flex-start;margin-bottom:18px;}
.head-row{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px;}
.page{font-family:'Cascadia Mono',Consolas,monospace;font-size:11px;color:${theme.sub};letter-spacing:0.04em;}
.rule{height:2px;background:${theme.accent};width:46px;margin:16px 0 0;}
.foot{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:18px;padding-top:12px;border-top:1px solid ${theme.border};font-size:10px;color:${theme.sub};}
</style></head><body><div class="card">
  ${
    isCover
      ? `<div class="kicker">${escapeHtml(slide.kicker || 'COVER')}</div>`
      : `<div class="head-row"><span class="kicker" style="margin:0;">${escapeHtml(slide.kicker)}</span><span class="page">${pageLabel(slide.index, totalCount)}</span></div>`
  }
  ${headline}
  ${!isCover ? '<div class="rule"></div>' : ''}
  ${body}
  ${image}
  <div style="margin-top:18px;">${isCover ? '' : bulletsHtml(slide, theme)}</div>
  ${highlight}
  <div class="foot"><span>${escapeHtml(slide.footnote)}</span><span style="font-family:'Cascadia Mono',Consolas,monospace;">MediaDesk</span></div>
</div></body></html>`;
}
