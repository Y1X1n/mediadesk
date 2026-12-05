import { subtitleError, SUBTITLE_INVALID } from './errors.js';

export const SUBTITLE_RULES_VERSION = 'v1';
export const DEFAULT_MAX_CHARS_PER_LINE = 11;
export const MIN_CUE_MS = 800;
export const MAX_CUE_MS = 6_000;

export interface SubtitleSourceSegment {
  start_ms: number;
  end_ms: number;
  text: string;
}

export interface SubtitleCue {
  startMs: number;
  endMs: number;
  lines: string[];
  /** 来源 ASR 段落下标；用于限定时间不跨段。 */
  segmentIndex: number;
}

export interface SegmentationOptions {
  maxCharsPerLine?: number;
}

export interface SegmentationResult {
  cues: SubtitleCue[];
  rulesVersion: string;
  maxCharsPerLine: number;
  lineWidths: number[];
}

const PUNCTUATION = new Set(
  Array.from('，。！？；：、,.!?;:…—–-“”‘’（）()[]【】《》「」『』〈〉·~～'),
);
const SENTENCE_END = new Set(Array.from('。！？!?…'));
const LATIN_START = /[A-Za-z0-9]/;

function charCount(value: string): number {
  return Array.from(value).length;
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function isLatin(char: string): boolean {
  return LATIN_START.test(char);
}

/**
 * 把文本切成不可再分的 token：英文/数字串保持完整，标点附着到前一个 token，
 * 连续空白归一；保证标点不会落在行首。
 */
export function tokenize(text: string): string[] {
  const normalized = normalizeText(text);
  const tokens: string[] = [];
  let pendingPrefix = '';
  let index = 0;
  const chars = Array.from(normalized);
  while (index < chars.length) {
    const char = chars[index] as string;
    if (char === ' ') {
      index += 1;
      continue;
    }
    if (PUNCTUATION.has(char)) {
      if (tokens.length > 0) {
        tokens[tokens.length - 1] = `${tokens[tokens.length - 1]}${char}`;
      } else {
        pendingPrefix += char;
      }
      index += 1;
      continue;
    }
    if (isLatin(char)) {
      let end = index;
      while (end < chars.length) {
        const current = chars[end] as string;
        if (isLatin(current)) {
          end += 1;
          continue;
        }
        const next = chars[end + 1];
        if (
          (current === '.' || current === '_' || current === '%' || current === '+' || current === '-') &&
          next !== undefined &&
          isLatin(next)
        ) {
          end += 2;
          continue;
        }
        break;
      }
      tokens.push(`${pendingPrefix}${chars.slice(index, end).join('')}`);
      pendingPrefix = '';
      index = end;
      continue;
    }
    tokens.push(`${pendingPrefix}${char}`);
    pendingPrefix = '';
    index += 1;
  }
  if (pendingPrefix.length > 0) {
    if (tokens.length > 0) {
      tokens[tokens.length - 1] = `${tokens[tokens.length - 1]}${pendingPrefix}`;
    } else {
      tokens.push(pendingPrefix);
    }
  }
  return tokens;
}

function joinTokens(tokens: string[]): string {
  let result = '';
  for (const token of tokens) {
    const previous = Array.from(result).at(-1);
    const next = Array.from(token)[0];
    if (
      previous !== undefined &&
      next !== undefined &&
      isLatin(previous) &&
      isLatin(next) &&
      PUNCTUATION.has(next) === false
    ) {
      result += ' ';
    }
    result += token;
  }
  return result;
}

/** 超长不可分 token 的兜底：按字符上限硬切，保证行宽上限不被突破。 */
function hardSplit(token: string, max: number): string[] {
  const chars = Array.from(token);
  const chunks: string[] = [];
  for (let start = 0; start < chars.length; start += max) {
    chunks.push(chars.slice(start, start + max).join(''));
  }
  return chunks;
}

/** 打包为行：贪心填充，行宽 ≤ max；标点已在 token 内，不会落行首。 */
export function packLines(tokens: string[], maxCharsPerLine: number): string[] {
  const lines: string[] = [];
  let current: string[] = [];
  const flush = (): void => {
    if (current.length > 0) {
      lines.push(joinTokens(current));
      current = [];
    }
  };
  for (const token of tokens) {
    const pieces = charCount(token) > maxCharsPerLine ? hardSplit(token, maxCharsPerLine) : [token];
    for (const piece of pieces) {
      if (charCount(piece) > maxCharsPerLine) {
        // 单个标点异常堆积时仍保证行宽。
        for (const chunk of hardSplit(piece, maxCharsPerLine)) {
          lines.push(chunk);
        }
        continue;
      }
      const candidate = joinTokens([...current, piece]);
      if (current.length > 0 && charCount(candidate) > maxCharsPerLine) {
        flush();
      }
      current.push(piece);
      if (charCount(joinTokens(current)) >= maxCharsPerLine) {
        flush();
      }
    }
  }
  flush();
  return lines;
}

function endsSentence(line: string): boolean {
  const last = Array.from(line).at(-1);
  return last !== undefined && SENTENCE_END.has(last);
}

interface DraftCue {
  lines: string[];
  chars: number;
  segmentIndex: number;
}

function linesToCues(lines: string[], segmentIndex: number): DraftCue[] {
  const cues: DraftCue[] = [];
  let buffer: string[] = [];
  const flush = (): void => {
    if (buffer.length === 0) {
      return;
    }
    cues.push({
      lines: buffer,
      chars: buffer.reduce((sum, line) => sum + charCount(line), 0),
      segmentIndex,
    });
    buffer = [];
  };
  for (const line of lines) {
    buffer.push(line);
    if (buffer.length >= 2 || endsSentence(line)) {
      flush();
    }
  }
  flush();
  return cues;
}

function allocateTimes(
  drafts: DraftCue[],
  segment: SubtitleSourceSegment,
  segmentIndex: number,
): SubtitleCue[] {
  const totalChars = drafts.reduce((sum, draft) => sum + Math.max(1, draft.chars), 0);
  const span = segment.end_ms - segment.start_ms;
  const cues: SubtitleCue[] = [];
  let cursor = segment.start_ms;
  drafts.forEach((draft, index) => {
    const isLast = index === drafts.length - 1;
    const share = Math.max(1, draft.chars) / totalChars;
    const end = isLast ? segment.end_ms : Math.min(segment.end_ms, cursor + Math.round(span * share));
    cues.push({ startMs: cursor, endMs: Math.max(cursor + 1, end), lines: draft.lines, segmentIndex });
    cursor = end;
  });
  return cues;
}

function mergeable(left: SubtitleCue, right: SubtitleCue, max: number): boolean {
  if (right.startMs < left.endMs) {
    return false;
  }
  if (left.lines.length + right.lines.length > 2) {
    return false;
  }
  if (right.endMs - left.startMs > MAX_CUE_MS) {
    return false;
  }
  return [...left.lines, ...right.lines].every((line) => charCount(line) <= max);
}

function fixShortCues(cues: SubtitleCue[], max: number): SubtitleCue[] {
  const result: SubtitleCue[] = [];
  for (const cue of cues) {
    const previous = result.at(-1);
    if (
      previous !== undefined &&
      cue.endMs - cue.startMs < MIN_CUE_MS &&
      mergeable(previous, cue, max) &&
      cue.endMs - previous.startMs <= MAX_CUE_MS
    ) {
      previous.lines = [...previous.lines, ...cue.lines];
      previous.endMs = cue.endMs;
      continue;
    }
    result.push({ ...cue, lines: [...cue.lines] });
  }
  for (let index = 0; index < result.length; index += 1) {
    const cue = result[index] as SubtitleCue;
    if (cue.endMs - cue.startMs >= MIN_CUE_MS) {
      continue;
    }
    const next = result[index + 1];
    const previous = result[index - 1];
    const upper = next !== undefined && next.segmentIndex === cue.segmentIndex ? next.startMs : cue.endMs + (MIN_CUE_MS - (cue.endMs - cue.startMs));
    const extendedEnd = Math.min(upper, cue.startMs + MIN_CUE_MS);
    if (extendedEnd > cue.endMs) {
      cue.endMs = extendedEnd;
      continue;
    }
    if (previous !== undefined && previous.segmentIndex === cue.segmentIndex) {
      cue.startMs = Math.max(previous.endMs, cue.endMs - MIN_CUE_MS);
    }
  }
  return result;
}

function splitCue(cue: SubtitleCue, max: number): [SubtitleCue, SubtitleCue] | null {
  if (cue.lines.length === 2) {
    const mid = cue.startMs + Math.round((cue.endMs - cue.startMs) / 2);
    return [
      { startMs: cue.startMs, endMs: mid, lines: [cue.lines[0] as string], segmentIndex: cue.segmentIndex },
      { startMs: mid, endMs: cue.endMs, lines: [cue.lines[1] as string], segmentIndex: cue.segmentIndex },
    ];
  }
  const line = cue.lines[0] as string;
  const chars = Array.from(line);
  if (chars.length < 2) {
    return null;
  }
  const half = Math.max(1, Math.floor(chars.length / 2));
  const left = chars.slice(0, half).join('');
  const right = chars.slice(half).join('');
  if (charCount(left) > max || charCount(right) > max) {
    return null;
  }
  const mid = cue.startMs + Math.round((cue.endMs - cue.startMs) / 2);
  return [
    { startMs: cue.startMs, endMs: mid, lines: [left], segmentIndex: cue.segmentIndex },
    { startMs: mid, endMs: cue.endMs, lines: [right], segmentIndex: cue.segmentIndex },
  ];
}

function splitLongCues(cues: SubtitleCue[], max: number): SubtitleCue[] {
  const result: SubtitleCue[] = [];
  for (const cue of cues) {
    let pending = cue;
    let guard = 0;
    while (pending.endMs - pending.startMs > MAX_CUE_MS && guard < 10) {
      const split = splitCue(pending, max);
      if (split === null) {
        break;
      }
      result.push(split[0]);
      pending = split[1];
      guard += 1;
    }
    result.push(pending);
  }
  return result;
}

function assertSegments(segments: SubtitleSourceSegment[]): void {
  let previousEnd = 0;
  segments.forEach((segment, index) => {
    if (!Number.isInteger(segment.start_ms) || !Number.isInteger(segment.end_ms)) {
      throw subtitleError(SUBTITLE_INVALID, 'ASR 时间戳必须为整数毫秒', {
        details: { index },
      });
    }
    if (segment.start_ms < 0 || segment.end_ms <= segment.start_ms) {
      throw subtitleError(SUBTITLE_INVALID, 'ASR 时间戳非法', {
        details: { index, start_ms: segment.start_ms, end_ms: segment.end_ms },
      });
    }
    if (index > 0 && segment.start_ms < previousEnd) {
      throw subtitleError(SUBTITLE_INVALID, 'ASR 时间段重叠或未按时间升序', {
        details: { index, previous_end_ms: previousEnd, start_ms: segment.start_ms },
      });
    }
    previousEnd = segment.end_ms;
  });
}

/**
 * 断句：ASR segments + 单行上限 → cues（每 cue ≤2 行、行宽 ≤ max、0.8–6s、不重叠）。
 * 时间戳只在源段区间内按字符比例分配，不重新识别。
 */
export function segmentSubtitles(
  segments: SubtitleSourceSegment[],
  options: SegmentationOptions = {},
): SegmentationResult {
  const maxCharsPerLine = options.maxCharsPerLine ?? DEFAULT_MAX_CHARS_PER_LINE;
  if (!Number.isInteger(maxCharsPerLine) || maxCharsPerLine < 1 || maxCharsPerLine > 200) {
    throw subtitleError(SUBTITLE_INVALID, 'subtitle_max_chars_per_line 非法', {
      details: { max_chars_per_line: maxCharsPerLine },
    });
  }
  assertSegments(segments);
  const cues: SubtitleCue[] = [];
  segments.forEach((segment, segmentIndex) => {
    const tokens = tokenize(segment.text);
    if (tokens.length === 0) {
      return;
    }
    const lines = packLines(tokens, maxCharsPerLine);
    const drafts = linesToCues(lines, segmentIndex);
    const timed = allocateTimes(drafts, segment, segmentIndex);
    cues.push(...splitLongCues(timed, maxCharsPerLine));
  });
  const normalized = fixShortCues(cues, maxCharsPerLine);
  normalized.sort((left, right) => left.startMs - right.startMs);
  for (let index = 1; index < normalized.length; index += 1) {
    const previous = normalized[index - 1] as SubtitleCue;
    const current = normalized[index] as SubtitleCue;
    if (current.startMs < previous.endMs) {
      current.startMs = previous.endMs;
      if (current.endMs <= current.startMs) {
        current.endMs = current.startMs + 1;
      }
    }
  }
  const lineWidths = normalized.flatMap((cue) => cue.lines.map(charCount));
  return { cues: normalized, rulesVersion: SUBTITLE_RULES_VERSION, maxCharsPerLine, lineWidths };
}
