import { subtitleError, SUBTITLE_INVALID } from './errors.js';

export const SUBTITLE_RULES_VERSION = 'v1';
export const DEFAULT_MAX_CHARS_PER_LINE = 11;
export const MIN_CUE_MS = 800;
export const MAX_CUE_MS = 6_000;
/** 与 handbook/schema 的 subtitle_max_chars_per_line 范围一致。 */
export const MIN_CHARS_PER_LINE = 5;
export const MAX_CHARS_PER_LINE = 30;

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
  /** 单字符等无法再切分的超长 cue 已截断到 6s。 */
  unsplittable?: boolean;
}

export interface SegmentationOptions {
  maxCharsPerLine?: number;
}

export interface SegmentationResult {
  cues: SubtitleCue[];
  rulesVersion: string;
  maxCharsPerLine: number;
  lineWidths: number[];
  /** 无法满足 0.8–6s 且确实不可分（源段过短/单词超长）的 cue 数。 */
  unsplittableCount: number;
}

const PUNCTUATION = new Set(
  Array.from('，。！？；：、,.!?;:…—–-“”‘’（）()[]【】《》「」『』〈〉·~～'),
);
const SENTENCE_END = new Set(Array.from('。！？!?…'));
const LATIN_START = /[A-Za-z0-9]/;

function charCount(value: string): number {
  return Array.from(value).length;
}

function isPunctuation(char: string | undefined): boolean {
  return char !== undefined && PUNCTUATION.has(char);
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

/**
 * 超长不可分 token 的兜底：按字符上限硬切，并保证切点后不以标点开头。
 * 例如 `Programming，`（12 字，上限 11）切成 `Programmin` + `g，`，
 * 而不是 `Programming` + `，`。
 */
function hardSplit(token: string, max: number): string[] {
  const chars = Array.from(token);
  const chunks: string[] = [];
  let start = 0;
  while (start < chars.length) {
    let end = Math.min(chars.length, start + max);
    if (end < chars.length && isPunctuation(chars[end]) && end - start > 1) {
      end -= 1;
    }
    chunks.push(chars.slice(start, end).join(''));
    start = end;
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

function linesToDrafts(lines: string[], segmentIndex: number): DraftCue[] {
  const drafts: DraftCue[] = [];
  let buffer: string[] = [];
  const flush = (): void => {
    if (buffer.length === 0) {
      return;
    }
    drafts.push({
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
  return drafts;
}

/** 段内合并：cue 数 × 0.8s 超过段长时，把可合并的相邻 1 行 draft 合并。 */
function mergeDraftsToFit(drafts: DraftCue[], span: number): DraftCue[] {
  const result = drafts.map((draft) => ({ ...draft, lines: [...draft.lines] }));
  while (result.length > 1 && result.length * MIN_CUE_MS > span) {
    let bestIndex = -1;
    let bestChars = Number.POSITIVE_INFINITY;
    for (let index = 0; index < result.length - 1; index += 1) {
      const left = result[index] as DraftCue;
      const right = result[index + 1] as DraftCue;
      if (left.lines.length + right.lines.length <= 2 && left.chars + right.chars < bestChars) {
        bestIndex = index;
        bestChars = left.chars + right.chars;
      }
    }
    if (bestIndex === -1) {
      break;
    }
    const left = result[bestIndex] as DraftCue;
    const right = result[bestIndex + 1] as DraftCue;
    result.splice(bestIndex, 2, {
      lines: [...left.lines, ...right.lines],
      chars: left.chars + right.chars,
      segmentIndex: left.segmentIndex,
    });
  }
  return result;
}

/**
 * 段内按字符比例分配时间，并用“从余量最大的邻居借时间”强制 0.8s 下限；
 * 结果严格落在 [segment.start_ms, segment.end_ms] 内。
 */
function allocateTimes(
  drafts: DraftCue[],
  segment: SubtitleSourceSegment,
  segmentIndex: number,
): SubtitleCue[] {
  const span = segment.end_ms - segment.start_ms;
  const weights = drafts.map((draft) => Math.max(1, draft.chars));
  const total = weights.reduce((sum, value) => sum + value, 0);
  const durations = weights.map((weight) => Math.max(1, Math.round((span * weight) / total)));
  let assigned = durations.reduce((sum, value) => sum + value, 0);
  let cursor = 0;
  while (assigned !== span && cursor < durations.length * 4) {
    const delta = assigned < span ? 1 : -1;
    const index = durations.findIndex((value) => value + delta > 0);
    if (index === -1) {
      break;
    }
    durations[index] = (durations[index] as number) + delta;
    assigned += delta;
    cursor += 1;
  }

  const canBorrow = (index: number): number => {
    const value = durations[index];
    return value === undefined ? 0 : Math.max(0, value - MIN_CUE_MS);
  };
  for (let pass = 0; pass < durations.length * 2; pass += 1) {
    const shortIndex = durations.findIndex((value) => value < MIN_CUE_MS);
    if (shortIndex === -1) {
      break;
    }
    const deficit = MIN_CUE_MS - (durations[shortIndex] as number);
    const neighbors = [shortIndex - 1, shortIndex + 1].filter(
      (index) => index >= 0 && index < durations.length && canBorrow(index) > 0,
    );
    if (neighbors.length === 0) {
      break;
    }
    const donor = neighbors.reduce((best, index) =>
      canBorrow(index) > canBorrow(best) ? index : best,
    );
    const take = Math.min(deficit, canBorrow(donor));
    durations[donor] = (durations[donor] as number) - take;
    durations[shortIndex] = (durations[shortIndex] as number) + take;
  }

  const cues: SubtitleCue[] = [];
  let start = segment.start_ms;
  durations.forEach((duration, index) => {
    const draft = drafts[index] as DraftCue;
    const end = index === durations.length - 1 ? segment.end_ms : Math.min(segment.end_ms, start + duration);
    cues.push({
      startMs: start,
      endMs: Math.max(start + 1, end),
      lines: [...draft.lines],
      segmentIndex,
    });
    start = end;
  });
  return cues;
}

/**
 * 切分点不得让标点成为下一行首字符：从 midpoint 向左右寻找合法切点。
 */
function findSplitIndex(line: string, max: number): number | null {
  const chars = Array.from(line);
  if (chars.length < 2) {
    return null;
  }
  const midpoint = Math.floor(chars.length / 2);
  for (let offset = 0; offset < chars.length; offset += 1) {
    for (const candidate of [midpoint + offset, midpoint - offset]) {
      if (candidate < 1 || candidate >= chars.length) {
        continue;
      }
      const left = chars.slice(0, candidate).join('');
      const right = chars.slice(candidate).join('');
      if (charCount(left) > max || charCount(right) > max) {
        continue;
      }
      if (isPunctuation(chars[candidate])) {
        continue;
      }
      return candidate;
    }
  }
  return null;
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
  const splitIndex = findSplitIndex(line, max);
  if (splitIndex === null) {
    return null;
  }
  const chars = Array.from(line);
  const mid = cue.startMs + Math.round((cue.endMs - cue.startMs) / 2);
  return [
    { startMs: cue.startMs, endMs: mid, lines: [chars.slice(0, splitIndex).join('')], segmentIndex: cue.segmentIndex },
    { startMs: mid, endMs: cue.endMs, lines: [chars.slice(splitIndex).join('')], segmentIndex: cue.segmentIndex },
  ];
}

/**
 * 超长 cue：2 行拆 1+1，1 行按合法切点拆；单字符无法拆分时截断到 6s 并标记。
 */
function splitLongCues(cues: SubtitleCue[], max: number): SubtitleCue[] {
  const result: SubtitleCue[] = [];
  for (const cue of cues) {
    let pending = cue;
    let guard = 0;
    while (pending.endMs - pending.startMs > MAX_CUE_MS && guard < 20) {
      const split = splitCue(pending, max);
      if (split === null) {
        break;
      }
      result.push(split[0]);
      pending = split[1];
      guard += 1;
    }
    if (pending.endMs - pending.startMs > MAX_CUE_MS) {
      result.push({
        ...pending,
        endMs: pending.startMs + MAX_CUE_MS,
        unsplittable: true,
      });
    } else {
      result.push(pending);
    }
  }
  return result;
}

function joinCueText(lines: readonly string[]): string {
  let result = '';
  for (const line of lines) {
    const previous = Array.from(result).at(-1);
    const next = Array.from(line)[0];
    if (previous !== undefined && next !== undefined && isLatin(previous) && isLatin(next)) {
      result += ' ';
    }
    result += line;
  }
  return result;
}

function concatenateText(left: string, right: string): string {
  const previous = Array.from(left).at(-1);
  const next = Array.from(right)[0];
  if (previous !== undefined && next !== undefined && isLatin(previous) && isLatin(next)) {
    return `${left} ${right}`;
  }
  return `${left}${right}`;
}

function fitsLines(lines: readonly string[], max: number): boolean {
  return (
    lines.length >= 1 &&
    lines.length <= 2 &&
    lines.every((line) => line.length > 0 && charCount(line) <= max)
  );
}

/** 合并前先对合并文本重新 packLines；≤2 行且行宽合规、总时长在 [0.8,6] 才合并。 */
function tryMergeCues(
  left: SubtitleCue,
  right: SubtitleCue,
  max: number,
): SubtitleCue | null {
  if (right.startMs < left.startMs) {
    return null;
  }
  const total = right.endMs - left.startMs;
  if (total < MIN_CUE_MS || total > MAX_CUE_MS) {
    return null;
  }
  const text = concatenateText(joinCueText(left.lines), joinCueText(right.lines));
  const lines = packLines(tokenize(text), max);
  if (!fitsLines(lines, max)) {
    return null;
  }
  return {
    startMs: left.startMs,
    endMs: right.endMs,
    lines,
    segmentIndex: left.segmentIndex,
    ...(left.unsplittable === true || right.unsplittable === true ? { unsplittable: true } : {}),
  };
}

/**
 * 向前一并：把两 cue 文本重新断句。≤2 行合成一个 cue；3–4 行按字符比例均分为
 * 两个各自 ≥0.8s 的 cue；否则返回 null。
 */
function collapseCues(
  left: SubtitleCue,
  right: SubtitleCue,
  max: number,
): SubtitleCue[] | null {
  const start = left.startMs;
  const end = right.endMs;
  const total = end - start;
  if (total < MIN_CUE_MS || total > MAX_CUE_MS) {
    return null;
  }
  const text = concatenateText(joinCueText(left.lines), joinCueText(right.lines));
  const lines = packLines(tokenize(text), max);
  if (!lines.every((line) => charCount(line) <= max)) {
    return null;
  }
  if (lines.length <= 2) {
    return [{ startMs: start, endMs: end, lines, segmentIndex: left.segmentIndex }];
  }
  if (lines.length > 4) {
    return null;
  }
  const half = Math.ceil(lines.length / 2);
  const first = lines.slice(0, half);
  const second = lines.slice(half);
  if (!fitsLines(first, max) || !fitsLines(second, max)) {
    return null;
  }
  const firstChars = first.reduce((sum, line) => sum + charCount(line), 0);
  const secondChars = second.reduce((sum, line) => sum + charCount(line), 0);
  const totalChars = Math.max(1, firstChars + secondChars);
  const firstDuration = Math.round((total * firstChars) / totalChars);
  const secondDuration = total - firstDuration;
  if (firstDuration < MIN_CUE_MS || secondDuration < MIN_CUE_MS) {
    return null;
  }
  return [
    { startMs: start, endMs: start + firstDuration, lines: first, segmentIndex: left.segmentIndex },
    { startMs: start + firstDuration, endMs: end, lines: second, segmentIndex: right.segmentIndex },
  ];
}

/**
 * 过短 cue 归一：先重排合并文本（可压 ≤2 行即合并）→ 用段间静音扩充（不越过邻居
 * 语音边界）→ 仍不足则向前一并（重排/均分）→ 确实不可分时标记 unsplittable。
 */
function fixShortCues(
  cues: SubtitleCue[],
  max: number,
  duration: number,
): SubtitleCue[] {
  const result: SubtitleCue[] = cues.map((cue) => ({ ...cue, lines: [...cue.lines] }));
  let index = 0;
  let guard = 0;
  while (index < result.length && guard < result.length * 8 + 16) {
    guard += 1;
    const cue = result[index] as SubtitleCue;
    if (cue.unsplittable === true || cue.endMs - cue.startMs >= MIN_CUE_MS) {
      index += 1;
      continue;
    }
    const previous = result[index - 1];
    const next = result[index + 1];

    if (previous !== undefined) {
      const merged = tryMergeCues(previous, cue, max);
      if (merged !== null) {
        result.splice(index - 1, 2, merged);
        index = Math.max(0, index - 1);
        continue;
      }
    }
    if (next !== undefined) {
      const merged = tryMergeCues(cue, next, max);
      if (merged !== null) {
        result.splice(index, 2, merged);
        continue;
      }
    }

    // 段间静音：不跨过邻居语音边界。
    if (next !== undefined) {
      const gap = next.startMs - cue.endMs;
      if (gap > 0) {
        const take = Math.min(gap, MIN_CUE_MS - (cue.endMs - cue.startMs));
        cue.endMs = Math.min(duration, cue.endMs + take);
      }
    }
    if (cue.endMs - cue.startMs < MIN_CUE_MS && previous !== undefined) {
      const gap = cue.startMs - previous.endMs;
      if (gap > 0) {
        const take = Math.min(gap, MIN_CUE_MS - (cue.endMs - cue.startMs));
        cue.startMs = Math.max(0, cue.startMs - take);
      }
    }
    if (cue.endMs - cue.startMs >= MIN_CUE_MS) {
      index += 1;
      continue;
    }

    if (previous !== undefined) {
      const collapsed = collapseCues(previous, cue, max);
      if (collapsed !== null) {
        result.splice(index - 1, 2, ...collapsed);
        index = Math.max(0, index - 1);
        continue;
      }
    }
    if (next !== undefined) {
      const collapsed = collapseCues(cue, next, max);
      if (collapsed !== null) {
        result.splice(index, 2, ...collapsed);
        continue;
      }
    }
    cue.unsplittable = true;
    index += 1;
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
 * 断句：ASR segments + 单行上限 → cues（每 cue ≤2 行、行宽 ≤ max、0.8–6s、不重叠、end≤duration）。
 * 时间戳只在源段区间内分配；单字符超长 cue 截断到 6s 并标记 unsplittable。
 */
export function segmentSubtitles(
  segments: SubtitleSourceSegment[],
  options: SegmentationOptions = {},
): SegmentationResult {
  const maxCharsPerLine = options.maxCharsPerLine ?? DEFAULT_MAX_CHARS_PER_LINE;
  if (
    !Number.isInteger(maxCharsPerLine) ||
    maxCharsPerLine < MIN_CHARS_PER_LINE ||
    maxCharsPerLine > MAX_CHARS_PER_LINE
  ) {
    throw subtitleError(SUBTITLE_INVALID, 'subtitle_max_chars_per_line 非法', {
      remediation: `取值范围 ${MIN_CHARS_PER_LINE}–${MAX_CHARS_PER_LINE}`,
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
    const drafts = mergeDraftsToFit(
      linesToDrafts(lines, segmentIndex),
      segment.end_ms - segment.start_ms,
    );
    cues.push(...allocateTimes(drafts, segment, segmentIndex));
  });

  const split = splitLongCues(cues, maxCharsPerLine);
  split.sort((left, right) => left.startMs - right.startMs || left.endMs - right.endMs);
  const duration = segments.length === 0 ? 0 : (segments.at(-1) as SubtitleSourceSegment).end_ms;
  const normalized = fixShortCues(split, maxCharsPerLine, duration);
  normalized.sort((left, right) => left.startMs - right.startMs || left.endMs - right.endMs);
  // 不重叠、不越界：边界只向内收，不扩展到 duration 之外。
  for (let index = 0; index < normalized.length; index += 1) {
    const cue = normalized[index] as SubtitleCue;
    if (cue.endMs > duration) {
      cue.endMs = duration;
    }
    const previous = normalized[index - 1];
    if (previous !== undefined && cue.startMs < previous.endMs) {
      cue.startMs = previous.endMs;
      if (cue.endMs <= cue.startMs) {
        cue.endMs = Math.min(duration, cue.startMs + 1);
      }
    }
  }
  const lineWidths = normalized.flatMap((cue) => cue.lines.map(charCount));
  const unsplittableCount = normalized.filter((cue) => cue.unsplittable === true).length;
  return {
    cues: normalized,
    rulesVersion: SUBTITLE_RULES_VERSION,
    maxCharsPerLine,
    lineWidths,
    unsplittableCount,
  };
}
