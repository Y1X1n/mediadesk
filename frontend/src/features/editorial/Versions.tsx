import { useEffect, useState } from 'react';
import type { Comparison, Run } from '../../shared/contracts/editorial';
import type { ScriptVersionDto } from '../../shared/contracts/core';
import { errorMessage, unwrap } from '../../lib/api';
import { useDesk, api, date, Btn } from './shared';

export function useCandidatePreview(trackId?: string, projectId?: string, path?: string) {
  const [data, set] = useState<{ path: string; projectId: string; text: string; error?: string }>();
  useEffect(() => {
    if (!trackId || !projectId || !path) return;
    let active = true;
    void unwrap(api.editorial.compare({ trackId, projectId, text: path }))
      .then((v) => {
        if (active) set({ path, projectId, text: v.changes.map((c) => c.after).join('') });
      })
      .catch((e) => {
        if (active) set({ path, projectId, text: '', error: errorMessage(e) });
      });
    return () => {
      active = false;
    };
  }, [trackId, projectId, path]);
  return data && data.path === path && data.projectId === projectId ? data : undefined;
}

export function History({ saved }: { saved: () => void }) {
  const { project, setPop } = useDesk();
  const [items, set] = useState<ScriptVersionDto[]>([]),
    [error, warn] = useState('');
  useEffect(() => {
    void unwrap(api.script.versions(project))
      .then(set)
      .catch((e) => warn(errorMessage(e)));
  }, [project]);
  return (
    <div className="stack">
      {items.map((v) => (
        <button
          className="listing"
          key={v.relPath}
          onClick={() =>
            setPop({ title: '恢复历史版本', node: <Compare path={v.relPath} saved={saved} /> })
          }
        >
          <span>
            {v.label} · {v.charCount} 字
          </span>
          <small>{date(v.createdAt)}</small>
        </button>
      ))}
      {error || (!items.length && '暂无历史版本')}
    </div>
  );
}
export function Compare({ path, run, saved }: { path: string; run?: Run; saved: () => void }) {
  const { project, t, act } = useDesk();
  const trackId = t?.profile.id;
  const [v, set] = useState<Comparison>(),
    [skip, mark] = useState<number[]>([]),
    [error, warn] = useState('');
  useEffect(() => {
    if (!trackId) return;
    void unwrap(api.editorial.compare({ trackId, projectId: project, text: path }))
      .then(set)
      .catch((e) => warn(errorMessage(e)));
  }, [project, trackId, path]);
  if (!v) return <p>{error || '读取版本中…'}</p>;
  const decide = async (reject = false) => {
    const res = await act(reject ? 'reject' : 'apply', {
      projectId: project,
      base: v.base,
      runId: run?.id,
      text: path,
      revisionKey: v.revisionKey,
      skip,
      confirmed: true,
    });
    if (res) saved();
    else warn('内容发生变化，请重新打开并比较最新版本。');
  };
  return (
    <div className="stack">
      {v.changes.map((c, i) =>
        c.before === c.after ? (
          <p className="prose" key={i}>
            {c.before}
          </p>
        ) : (
          <div className="patch" key={i}>
            <label className="check">
              <input
                type="checkbox"
                checked={!skip.includes(i)}
                onChange={(e) => mark(e.target.checked ? skip.filter((k) => k !== i) : [...skip, i])}
              />
              接受这处修改
            </label>
            {c.before && <del>{c.before}</del>}
            {c.after && <ins>{c.after}</ins>}
          </div>
        ),
      )}
      {error && <p role="alert">{error}</p>}
      <div className="row wrap">
        {run && <Btn onClick={() => void decide(true)}>拒绝修改</Btn>}
        <Btn variant="primary" onClick={() => void decide()}>
          {run ? '应用到主稿' : '恢复到主稿'}
        </Btn>
      </div>
    </div>
  );
}
