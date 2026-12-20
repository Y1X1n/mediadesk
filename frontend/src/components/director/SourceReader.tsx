import { useEffect, useRef, useState } from 'react';
import { errorMessage, unwrap } from '../../lib/api';
import type { DirectorBoardView } from '../../shared/director';

export function SourceReader({ board, sourceId }: { board: DirectorBoardView; sourceId: string }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [show, setShow] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!show) return;
    const ctrl = new AbortController();
    setText('');
    setError('');
    unwrap(
      window.mediadesk.director.board(
        board.projectId,
        { action: 'read_source', sourceId, revision: board.revision },
        ctrl.signal,
      ),
    )
      .then((r) => {
        if (!ctrl.signal.aborted) setText(r.text);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(errorMessage(e));
      });
    return () => ctrl.abort();
  }, [show, board.revision, board.projectId, sourceId]);
  const parts = search ? text.split(search) : [text];
  useEffect(() => {
    if (!area.current) return;
    const first = area.current.querySelector('mark');
    area.current.scrollTop = first ? first.offsetTop - 30 : 0;
  }, [search, text]);
  return (
    <details onToggle={(e) => setShow(e.currentTarget.open)}>
      <summary>核对原文</summary>
      {show &&
        (text ? (
          <>
            <div className="director-line">
              <input
                className="input"
                aria-label="在已选材料中查找"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                type="search"
                placeholder="查找原句"
              />
              {search && <small>{parts.length - 1} 处</small>}
            </div>
            <div className="director-source" ref={area}>
              {parts.map((s, i) => (
                <span key={i}>
                  {i > 0 && <mark>{search}</mark>}
                  {s}
                </span>
              ))}
            </div>
          </>
        ) : (
          <p>{error || '读取中…'}</p>
        ))}
    </details>
  );
}
