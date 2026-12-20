import type { Method, Source, Track } from '../../shared/contracts/editorial';

export interface Reading {
  number: number;
  title: string;
  summary: string;
  closing: string;
  source: Source;
  parts: { title: string; original: string; note: string }[];
  related: Method[];
}

export function parseReading(source: Source, text: string): Reading | undefined {
  const header = /^第 (\d+) 条　([^\n]+)\n([^\n]+)\n\n/.exec(text);
  const end = text.lastIndexOf('\n\n回看全篇\n');
  if (!header || end < header[0].length) return;
  const body = text.slice(header[0].length, end);
  const parts: Reading['parts'] = [];
  const section = /(\d+)　([^\n]+)\n\n【原稿】\n([\s\S]+?)\n【编导拆解】\n([^\n]+)(?:\n\n|$)/y;
  while (section.lastIndex < body.length) {
    const match = section.exec(body);
    if (!match || Number(match[1]) !== parts.length + 1) return;
    parts.push({ title: match[2], original: match[3], note: match[4] });
  }
  if (!parts.length || parts.map((p) => p.original).join('') !== source.text) return;
  return {
    number: Number(header[1]),
    title: header[2],
    summary: header[3],
    closing: text.slice(end + '\n\n回看全篇\n'.length),
    parts,
    source,
    related: [],
  };
}

export function readingsFor(track: Track | null) {
  const index = new Map<string, Reading>();
  if (!track) return index;
  const sources = new Map(track.materials.filter((s) => s.approved).map((s) => [s.id, s]));
  for (const run of track.runs) {
    if (run.flow.id !== 'B' || run.state !== 'completed' || run.works.length !== 1) continue;
    const source = sources.get(run.works[0]);
    if (!source || index.has(source.id)) continue;
    const entry = parseReading(source, run.outputs.analysis?.text ?? '');
    if (entry) index.set(source.id, entry);
  }
  for (const entry of index.values()) {
    const group = /^与第 (\d+) 条(?:正文逐字相同|忽略标点、空白和字母大小写后文字相同|正文接近，存在少量字词差异)。/.exec(entry.summary);
    const ids = new Set([entry.source.id]);
    if (group && entry.source.author) {
      const same = [...index.values()].filter(
        (e) => e.number === Number(group[1]) && e.source.author === entry.source.author,
      );
      if (same.length === 1) ids.add(same[0].source.id);
    }
    entry.related = track.methods.filter((m) => m.quotes.some((q) => ids.has(q.id)));
  }
  return index;
}
