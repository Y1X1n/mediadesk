export interface SubtitleCue {
  startMs: number;
  endMs: number;
  text: string;
}

function pad(value: number, length = 2): string {
  return String(value).padStart(length, '0');
}

export function formatSrtTimestamp(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const hours = Math.floor(clamped / 3_600_000);
  const minutes = Math.floor((clamped % 3_600_000) / 60_000);
  const seconds = Math.floor((clamped % 60_000) / 1000);
  const millis = clamped % 1000;
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)},${pad(millis, 3)}`;
}

export function parseSrtTimestamp(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/.exec(value.trim());
  if (match === null) {
    return null;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const millisText = match[4] ?? '0';
  const millis = Number(millisText.padEnd(3, '0'));
  if (
    !Number.isFinite(hours) ||
    !Number.isFinite(minutes) ||
    !Number.isFinite(seconds) ||
    !Number.isFinite(millis)
  ) {
    return null;
  }
  return hours * 3_600_000 + minutes * 60_000 + seconds * 1000 + millis;
}

/** 解析 SRT；自动修正越界/倒置时间轴，末段不越界。 */
export function parseSrt(text: string): SubtitleCue[] {
  const normalized = text.replace(/\r\n/g, '\n').replace(/^\uFEFF/, '');
  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];
  for (const block of blocks) {
    const lines = block.split('\n').filter((line) => line.trim().length > 0);
    if (lines.length < 2) {
      continue;
    }
    const first = lines[0] ?? '';
    const timeLine =
      /^\d+$/.test(first.trim()) && !first.includes('-->') ? (lines[1] ?? '') : first;
    const match = /^(.+?)\s*-->\s*(.+?)(?:\s+.*)?$/.exec(timeLine.trim());
    if (match === null) {
      continue;
    }
    const start = parseSrtTimestamp(match[1] ?? '');
    const end = parseSrtTimestamp(match[2] ?? '');
    if (start === null || end === null) {
      continue;
    }
    const textLines = lines
      .slice(first === timeLine ? 1 : 2)
      .join('\n')
      .trim();
    if (textLines.length === 0) {
      continue;
    }
    const safeEnd = Math.max(start + 200, end);
    cues.push({ startMs: start, endMs: safeEnd, text: textLines });
  }
  cues.sort((a, b) => a.startMs - b.startMs);
  const result: SubtitleCue[] = [];
  for (const cue of cues) {
    const previous = result[result.length - 1];
    const startMs =
      previous === undefined ? Math.max(0, cue.startMs) : Math.max(cue.startMs, previous.startMs);
    const endMs = Math.max(startMs + 200, cue.endMs);
    result.push({ startMs, endMs, text: cue.text });
  }
  return result;
}

export function formatSrt(cues: SubtitleCue[]): string {
  if (cues.length === 0) {
    return '';
  }
  const lines: string[] = [];
  const sorted = [...cues].sort((a, b) => a.startMs - b.startMs);
  sorted.forEach((cue, index) => {
    const startMs = Math.max(0, Math.round(cue.startMs));
    const endMs = Math.max(startMs + 200, Math.round(cue.endMs));
    lines.push(String(index + 1));
    lines.push(`${formatSrtTimestamp(startMs)} --> ${formatSrtTimestamp(endMs)}`);
    lines.push(cue.text.trim());
    lines.push('');
  });
  return lines.join('\n');
}

export function validateCues(cues: SubtitleCue[]): string[] {
  const errors: string[] = [];
  let previousEnd = -1;
  cues.forEach((cue, index) => {
    if (!Number.isFinite(cue.startMs) || !Number.isFinite(cue.endMs)) {
      errors.push(`第 ${index + 1} 段时间轴不是有效数字`);
      return;
    }
    if (cue.startMs < 0) {
      errors.push(`第 ${index + 1} 段开始时间不能为负`);
    }
    if (cue.endMs <= cue.startMs) {
      errors.push(`第 ${index + 1} 段结束时间必须大于开始时间`);
    }
    if (cue.startMs < previousEnd) {
      errors.push(`第 ${index + 1} 段与上一段时间轴重叠`);
    }
    if (cue.text.trim().length === 0) {
      errors.push(`第 ${index + 1} 段文本为空`);
    }
    previousEnd = cue.endMs;
  });
  return errors;
}

export function mergeCues(cues: SubtitleCue[], index: number): SubtitleCue[] {
  const next = cues[index + 1];
  const current = cues[index];
  if (current === undefined || next === undefined) {
    return cues;
  }
  const merged: SubtitleCue = {
    startMs: current.startMs,
    endMs: Math.max(current.endMs, next.endMs),
    text: `${current.text.trim()}\n${next.text.trim()}`,
  };
  return [...cues.slice(0, index), merged, ...cues.slice(index + 2)];
}

export function splitCue(cues: SubtitleCue[], index: number): SubtitleCue[] {
  const current = cues[index];
  if (current === undefined) {
    return cues;
  }
  const middle = current.startMs + Math.floor((current.endMs - current.startMs) / 2);
  const chars = [...current.text];
  const cut = Math.max(1, Math.floor(chars.length / 2));
  const firstText = chars.slice(0, cut).join('').trim();
  const secondText = chars.slice(cut).join('').trim();
  if (firstText.length === 0 || secondText.length === 0 || middle <= current.startMs) {
    return cues;
  }
  const first: SubtitleCue = { startMs: current.startMs, endMs: middle, text: firstText };
  const second: SubtitleCue = { startMs: middle, endMs: current.endMs, text: secondText };
  return [...cues.slice(0, index), first, second, ...cues.slice(index + 1)];
}
