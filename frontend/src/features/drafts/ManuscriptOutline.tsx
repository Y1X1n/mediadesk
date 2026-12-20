import { useEffect, useState } from 'react';
import { BeatEvidence } from '../../components/director/EvidenceList';
import { Button } from '../../components/ui/Button';
import { unwrap } from '../../lib/api';
import type { DirectorBoardView } from '../../shared/director';
import './manuscriptOutline.css';

export function useProjectBoard(projectId: string) {
  const [outline, setOutline] = useState<DirectorBoardView | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let request: AbortController | undefined;
    const refresh = async () => {
      request?.abort();
      request = new AbortController();
      const { signal } = request;
      try {
        const board = await unwrap(window.mediadesk.director.board(projectId, undefined, signal));
        if (signal.aborted || board.projectId !== projectId) return;
        setOutline(board);
        setFailed(false);
      } catch {
        if (signal.aborted) return;
        setOutline(null);
        setFailed(true);
      }
    };
    let queued: number | undefined;
    const unsubscribe = window.mediadesk.director.onBoardChanged(() => {
      if (queued !== undefined) return;
      queued = window.setTimeout(() => {
        queued = undefined;
        void refresh();
      }, 80);
    });
    window.addEventListener('focus', refresh);
    void refresh();
    return () => {
      unsubscribe();
      window.clearTimeout(queued);
      window.removeEventListener('focus', refresh);
      request?.abort();
    };
  }, [projectId, retry]);

  return { outline: outline?.projectId === projectId ? outline : null, setOutline, failed, setRetry };
}

export function ManuscriptOutline({ outline, failed, setRetry }: ReturnType<typeof useProjectBoard>) {
  if (failed)
    return (
      <div className="manuscript-note" role="status">
        无法读取编导结构。
        <Button size="sm" onClick={() => setRetry((n) => n + 1)}>
          重试
        </Button>
      </div>
    );
  if (!outline?.beats.length) return null;
  if (outline.state !== 'confirmed')
    return (
      <p className="manuscript-note" role="status">
        {outline.status}。请在工作台的「内容编导」中复核。
      </p>
    );
  const angle = outline.topics?.find((t) => t.chosen);
  return (
    <section className="manuscript-outline" aria-label="已确认的编导结构">
      <details open key={outline.revision}>
        <summary>
          编导结构 · {outline.beats.length} 段 <span>已确认</span>
        </summary>
        <p>{outline.goal}</p>
        {angle && (
          <div>
            <strong>选用角度 · {angle.title}</strong>
            {angle.opening && <p>{angle.opening}</p>}
            {angle.approach && <p>{angle.approach}</p>}
            {angle.needsOwn && <p>待补充　{angle.needsOwn}</p>}
          </div>
        )}
        <ol>
          {outline.beats.map((beat) => (
            <li key={beat.id}>
              <strong>{beat.title}</strong>
              <BeatEvidence beat={beat} />
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}
