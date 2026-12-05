import type { AsrSegment } from './types.js';

export interface SegmentChunk {
  offsetMs: number;
  segments: AsrSegment[];
}

function normalizeText(text: string): string {
  return text.replace(/\s+/g, '');
}

/**
 * 合并分段结果：叠加每段起始偏移，去重重叠窗口内的重复文本，
 * 并把非重复的相邻重叠裁剪到上一段末尾，保证 asr.json 时间戳不重叠。
 */
export function mergeSegments(chunks: SegmentChunk[]): AsrSegment[] {
  const mapped: AsrSegment[] = [];
  for (const chunk of chunks) {
    for (const segment of chunk.segments) {
      const startMs = Math.round(segment.startMs + chunk.offsetMs);
      const endMs = Math.round(segment.endMs + chunk.offsetMs);
      if (endMs > startMs) {
        mapped.push({ startMs, endMs, text: segment.text });
      }
    }
  }
  mapped.sort((left, right) => left.startMs - right.startMs || left.endMs - right.endMs);

  const merged: AsrSegment[] = [];
  for (const segment of mapped) {
    const previous = merged.at(-1);
    if (previous !== undefined && normalizeText(previous.text) === normalizeText(segment.text)) {
      const overlapMs = Math.min(previous.endMs, segment.endMs) - Math.max(previous.startMs, segment.startMs);
      if (overlapMs > 0) {
        continue;
      }
    }
    const startMs = previous === undefined ? segment.startMs : Math.max(segment.startMs, previous.endMs);
    if (segment.endMs > startMs) {
      merged.push({ startMs, endMs: segment.endMs, text: segment.text });
    }
  }
  return merged;
}
