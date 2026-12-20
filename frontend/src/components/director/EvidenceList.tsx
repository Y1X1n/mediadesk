import type { ReactNode } from 'react';
import type { DirectorBoardEvidence, DirectorBoardView } from '../../shared/director';

function time(ms: number): string {
  return Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0') +
    '.' + String(ms % 1000).padStart(3, '0');
}

export function EvidenceList({ evidence, pattern = false }: { evidence: DirectorBoardEvidence[]; pattern?: boolean }): ReactNode {
  return evidence.map((e, n) => <details className="director-evidence" key={n}>
    <summary>{pattern ? '写法参考' : e.label} · {e.title}</summary>
    {e.startMs != null && e.endMs != null && <small>字幕 {time(e.startMs)}–{time(e.endMs)}</small>}
    {e.paragraph != null && e.paragraph > 0 && <small>原文第 {e.paragraph} 段</small>}
    <p className="director-source">{e.quote}</p>
    {e.url && <a href={e.url} target="_blank" rel="noopener noreferrer">打开原片或原文</a>}
  </details>);
}

export function BeatEvidence({ beat }: { beat: DirectorBoardView['beats'][number] }) {
  return <>
    <EvidenceList evidence={beat.evidence} />
    {beat.patternEvidence && <EvidenceList evidence={beat.patternEvidence} pattern />}
  </>;
}
