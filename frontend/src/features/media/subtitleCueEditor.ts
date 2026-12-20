import type { SubtitleCueDto } from '../../shared/types';
import type { CueDraft } from './mediaContracts';

function pad(value: number, length = 2): string {
  return String(value).padStart(length, '0');
}

export function formatClockTime(ms: number | null): string {
  if (ms === null) {
    return '未探测时长';
  }
  const seconds = Math.floor(ms / 1000);
  return `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;
}

export function formatCueTime(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  return (
    (clamped >= 3600000 ? pad(Math.floor(clamped / 3600000)) + ':' : '') +
    `${pad(Math.floor(clamped / 60_000) % 60)}:${pad(
      Math.floor((clamped % 60_000) / 1000),
    )}.${pad(clamped % 1000, 3)}`
  );
}

export function parseCueTime(text: string): number | null {
  const match = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})$/.exec(text.trim());
  if (match === null) {
    return null;
  }
  const hours = Number(match[1] ?? '0');
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const millis = Number((match[4] ?? '0').padEnd(3, '0'));
  if (
    seconds >= 60 ||
    (match[1] !== undefined && minutes >= 60) ||
    !Number.isFinite(hours + minutes + seconds + millis)
  ) {
    return null;
  }
  return hours * 3_600_000 + minutes * 60_000 + seconds * 1000 + millis;
}

export function toDrafts(cues: SubtitleCueDto[]): CueDraft[] {
  return cues.map((cue) => ({
    startText: formatCueTime(cue.startMs),
    endText: formatCueTime(cue.endMs),
    text: cue.text,
  }));
}

export function toCues(drafts: CueDraft[]): SubtitleCueDto[] | null {
  const cues: SubtitleCueDto[] = [];
  for (const draft of drafts) {
    const startMs = parseCueTime(draft.startText);
    const endMs = parseCueTime(draft.endText);
    if (startMs === null || endMs === null) {
      return null;
    }
    cues.push({ startMs, endMs, text: draft.text.trim() });
  }
  return cues;
}


export function mergeCueDraft(cues: CueDraft[],index: number): CueDraft[] | null {
  const first=cues[index], second=cues[index+1];
  if (!first||!second) return null;
  return [...cues.slice(0,index),{startText:first.startText,endText:second.endText,
    text:first.text.trim()+'\n'+second.text.trim()},...cues.slice(index+2)];
}

export function splitCueDraft(cues: CueDraft[],index: number): CueDraft[] | 'short-time' | 'short-text' | null {
  const cue=cues[index];
  if (!cue) return null;
  const start=parseCueTime(cue.startText), end=parseCueTime(cue.endText);
  if (start===null||end===null||end-start<400) return 'short-time';
  const chars=[...cue.text];
  if (chars.length<2) return 'short-text';
  const cut=Math.floor(chars.length/2), middle=formatCueTime(start+Math.floor((end-start)/2));
  return [...cues.slice(0,index),
    {startText:cue.startText,endText:middle,text:chars.slice(0,cut).join('').trim()},
    {startText:middle,endText:cue.endText,text:chars.slice(cut).join('').trim()},
    ...cues.slice(index+1)];
}
