import type { AsrSegment } from '../types.js';

/** 字符权重（char-weight-v1）：CJK/emoji 1.0，ASCII 字母数字 0.5，空白 0.25，标点 0.5。 */
export function charWeight(char: string): number {
  const code = char.codePointAt(0) ?? 0;
  if (code === 0x20 || code === 0x09 || code === 0x0a) {
    return 0.25;
  }
  if (code < 0x80) {
    if (/[A-Za-z0-9]/.test(char)) {
      return 0.5;
    }
    return 0.5;
  }
  return 1;
}

export function textWeight(text: string): number {
  let total = 0;
  for (const char of text) {
    total += charWeight(char);
  }
  return total;
}

export interface DeepseekPartText {
  index: number;
  offsetMs: number;
  durationMs: number;
  text: string;
  requestId?: string;
}

export interface EstimatedTimelineResult {
  segments: Array<AsrSegment & { timing: 'estimated' }>;
  parts: Array<{
    index: number;
    offset_ms: number;
    duration_ms: number;
    chars: number;
    request_id?: string;
  }>;
  /** 重叠去重异常（公共片段 >30 字符）时的警告。 */
  mergeWarning?: string;
  durationMs: number;
}

const SENTENCE_END = /[，。！？；、,.!?;\n]/;
const MIN_SEGMENT_MS = 300;
const MAX_SEGMENT_MS = 8_000;
const MERGE_LIMIT_CHARS = 30;

/** 轻量清洗：合并空白、去片首尾孤立标点；不改写用词。 */
export function cleanText(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/^[\s，。！？；、,.!?;]+/u, '')
    .replace(/[\s，、,;；]+$/u, '')
    .trim();
}

/**
 * 相邻片重叠去重：最长公共后缀（前片）/前缀（后片），2–30 字符；
 * 超过 30 字符视为异常，保留原文并返回警告。
 */
export function dedupeOverlap(previous: string, next: string): { text: string; warning?: string } {
  const max = Math.min(previous.length, next.length, MERGE_LIMIT_CHARS);
  for (let length = max; length >= 2; length -= 1) {
    if (previous.slice(-length) === next.slice(0, length)) {
      return { text: next.slice(length) };
    }
  }
  // 检测异常重叠（>30 字符）：仅用于告警，不改写文本。
  const longer = Math.min(previous.length, next.length);
  for (let length = longer; length > MERGE_LIMIT_CHARS; length -= 1) {
    if (previous.slice(-length) === next.slice(0, length)) {
      return { text: next, warning: `重叠片段超过 ${String(MERGE_LIMIT_CHARS)} 字符，已保留原文` };
    }
  }
  return { text: next };
}

/**
 * 拼接分片并按“分片偏移 + 字符权重”估算时间轴（char-weight-v1）。
 * 无时间戳来源；输出严格单调、不重叠、不越界，并按标点切句（300ms–8s）。
 */
export function estimateTimeline(parts: readonly DeepseekPartText[]): EstimatedTimelineResult {
  let previousText = '';
  let warning: string | undefined;
  const merged: Array<{ offsetMs: number; durationMs: number; text: string; index: number; requestId?: string }> = [];
  for (const part of parts) {
    const cleaned = cleanText(part.text);
    const { text, warning: partWarning } = dedupeOverlap(previousText, cleaned);
    if (partWarning !== undefined) {
      warning = partWarning;
    }
    previousText = cleaned;
    if (text.trim() !== '') {
      merged.push({
        offsetMs: part.offsetMs,
        durationMs: part.durationMs,
        text,
        index: part.index,
        ...(part.requestId === undefined ? {} : { requestId: part.requestId }),
      });
    }
  }

  const rawSegments: Array<{ startMs: number; endMs: number; text: string }> = [];
  let cursorMs = 0;
  for (const part of merged) {
    const partStart = Math.max(part.offsetMs, cursorMs);
    const partEnd = Math.max(partStart + 1, part.offsetMs + part.durationMs);
    const chars = [...part.text];
    const weights = chars.map((char) => charWeight(char));
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
    const spanMs = partEnd - partStart;
    // 逐字符区间。
    let acc = 0;
    const charStart: number[] = [];
    const charEnd: number[] = [];
    for (const weight of weights) {
      const start = partStart + Math.round((acc / totalWeight) * spanMs);
      acc += weight;
      const end = partStart + Math.round((acc / totalWeight) * spanMs);
      charStart.push(start);
      charEnd.push(Math.max(start + 1, end));
    }
    // 按标点切句。
    let sentenceStart = 0;
    for (let index = 0; index < chars.length; index += 1) {
      const isEnd = SENTENCE_END.test(chars[index] as string);
      const sentence = chars.slice(sentenceStart, index + 1).join('');
      const startMs = charStart[sentenceStart] as number;
      const endMs = charEnd[index] as number;
      const tooLong = endMs - startMs > MAX_SEGMENT_MS;
      if (isEnd || tooLong || index === chars.length - 1) {
        if (cleanText(sentence) !== '') {
          rawSegments.push({ startMs, endMs, text: cleanText(sentence) });
        }
        sentenceStart = index + 1;
      }
    }
    cursorMs = partEnd;
  }

  // 约束：最短 300ms（向后延展）、最长 8s（按字符比例再切），不重叠不越界。
  const segments: Array<AsrSegment & { timing: 'estimated' }> = [];
  for (let index = 0; index < rawSegments.length; index += 1) {
    const current = rawSegments[index] as { startMs: number; endMs: number; text: string };
    const next = rawSegments[index + 1];
    const startMs = current.startMs;
    let endMs = current.endMs;
    const maxEnd = next === undefined ? Number.POSITIVE_INFINITY : next.startMs;
    if (endMs - startMs < MIN_SEGMENT_MS) {
      endMs = Math.min(startMs + MIN_SEGMENT_MS, maxEnd === Number.POSITIVE_INFINITY ? startMs + MIN_SEGMENT_MS : maxEnd);
    }
    if (endMs <= startMs) {
      continue;
    }
    if (endMs - startMs > MAX_SEGMENT_MS) {
      // 按字符比例切分为 ≤8s 的子段。
      const chars = [...current.text];
      const totalWeight = chars.reduce((sum, char) => sum + charWeight(char), 0);
      const pieces = Math.ceil((endMs - startMs) / MAX_SEGMENT_MS);
      let charIndex = 0;
      let acc = 0;
      for (let piece = 0; piece < pieces; piece += 1) {
        const pieceStart = startMs + Math.round(((endMs - startMs) * piece) / pieces);
        const pieceEnd = startMs + Math.round(((endMs - startMs) * (piece + 1)) / pieces);
        const targetWeight = (totalWeight * (piece + 1)) / pieces;
        const begin = charIndex;
        while (charIndex < chars.length && acc < targetWeight - 0.001) {
          acc += charWeight(chars[charIndex] as string);
          charIndex += 1;
        }
        const text = cleanText(chars.slice(begin, Math.max(begin + 1, charIndex)).join(''));
        if (text !== '' && pieceEnd > pieceStart) {
          segments.push({ startMs: pieceStart, endMs: pieceEnd, text, timing: 'estimated' });
        }
      }
      continue;
    }
    segments.push({ startMs, endMs, text: current.text, timing: 'estimated' });
  }

  const lastEnd = segments.at(-1)?.endMs ?? 0;
  return {
    segments,
    parts: merged.map((part) => ({
      index: part.index,
      offset_ms: part.offsetMs,
      duration_ms: part.durationMs,
      chars: [...part.text].length,
      ...(part.requestId === undefined ? {} : { request_id: part.requestId }),
    })),
    ...(warning === undefined ? {} : { mergeWarning: warning }),
    durationMs: Math.max(lastEnd, parts.at(-1)?.offsetMs ?? 0),
  };
}
