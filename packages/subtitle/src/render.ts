import type { SubtitleCue } from './segment.js';

function srtTime(ms: number): string {
  const total = Math.max(0, Math.round(ms));
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor((total % 3_600_000) / 60_000);
  const seconds = Math.floor((total % 60_000) / 1_000);
  const millis = total % 1_000;
  const pad = (value: number, size = 2) => String(value).padStart(size, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)},${pad(millis, 3)}`;
}

/** SRT：UTF-8、LF 换行；序号从 1 开始，文本原样（不注入 HTML）。 */
export function renderSrt(cues: SubtitleCue[]): string {
  const blocks = cues.map((cue, index) =>
    [
      String(index + 1),
      `${srtTime(cue.startMs)} --> ${srtTime(cue.endMs)}`,
      cue.lines.join('\n'),
      '',
    ].join('\n'),
  );
  return blocks.length === 0 ? '' : `${blocks.join('\n')}\n`;
}

export interface AssStyle {
  fontName: string;
  fontSize: number;
  outline: number;
  shadow: number;
  primaryColor: string;
  outlineColor: string;
  alignment: number;
  marginV: number;
  marginL: number;
  marginR: number;
}

export const DEFAULT_ASS_STYLE: AssStyle = {
  fontName: 'Noto Sans SC',
  fontSize: 56,
  outline: 2,
  shadow: 0,
  primaryColor: '&H00FFFFFF',
  outlineColor: '&H00000000',
  alignment: 2,
  marginV: 80,
  marginL: 60,
  marginR: 60,
};

function assTime(ms: number): string {
  const total = Math.max(0, Math.round(ms));
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor((total % 3_600_000) / 60_000);
  const seconds = Math.floor((total % 60_000) / 1_000);
  const centis = Math.floor((total % 1_000) / 10);
  const pad = (value: number, size = 2) => String(value).padStart(size, '0');
  return `${hours}:${pad(minutes)}:${pad(seconds)}.${pad(centis)}`;
}

function escapeAssText(value: string): string {
  // 字幕文本不可信：转义大括号/反斜杠，禁止覆盖/绘图/特效注入。
  return value.replace(/\\/g, '＼').replace(/\{/g, '｛').replace(/\}/g, '｝').replace(/\r?\n/g, '\\N');
}

/** ASS：1080×1920 竖屏模板，样式来自 DEFAULT_ASS_STYLE；文本经转义防注入。 */
export function renderAss(
  cues: SubtitleCue[],
  style: AssStyle = DEFAULT_ASS_STYLE,
  options: { estimated?: boolean } = {},
): string {
  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    'PlayResX: 1080',
    'PlayResY: 1920',
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,${style.fontName},${style.fontSize},${style.primaryColor},&H000000FF,${style.outlineColor},&H64000000,0,0,0,0,100,100,0,0,1,${style.outline},${style.shadow},${style.alignment},${style.marginL},${style.marginR},${style.marginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    // 估算时间轴：用标准 Comment 行标注（Events 段），不污染 Dialogue，播放器仍按常规解析。
    ...(options.estimated === true
      ? ['Comment: 0,0:00:00.00,0:00:00.00,Default,,0,0,0,,时间轴为估算，非精确']
      : []),
  ];
  const events = cues.map((cue) =>
    `Dialogue: 0,${assTime(cue.startMs)},${assTime(cue.endMs)},Default,,0,0,0,,${escapeAssText(
      cue.lines.join('\n'),
    )}`,
  );
  return `${[...header, ...events].join('\n')}\n`;
}
