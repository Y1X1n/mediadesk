import { useState, type ReactNode } from 'react';
import { errorMessage, unwrap } from '../../lib/api';
import type {
  DirectorBoardCandidate,
  DirectorBoardCommand,
  DirectorBoardJudgment,
  DirectorBoardView,
} from '../../shared/director';
import { Button } from '../ui/Button';
import { SourceReader } from './SourceReader';
import { CHANNEL_PLATFORM_LABELS } from '../../shared/types';
import { BeatEvidence, EvidenceList } from './EvidenceList';

export const views = { materials: '素材', structure: '结构', review: '校验' } as const;
export type View = keyof typeof views;

function MaterialPicker({
  board,
  busy,
  onAdd,
}: {
  board: DirectorBoardView;
  busy: boolean;
  onAdd: (id: string) => void;
}): ReactNode {
  const [keyword, setKeyword] = useState('');
  const [pending, setPending] = useState(false);
  const [items, setItems] = useState<DirectorBoardCandidate[] | null>(null);
  const [error, setError] = useState('');
  const search = async (suggest = false) => {
    setPending(true);
    setError('');
    try {
      setItems(
        await unwrap(
          window.mediadesk.director.candidates(
            suggest ? { projectId: board.projectId } : { keyword: keyword.trim() },
          ),
        ),
      );
    } catch (e) {
      setItems(null);
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  };
  return (
    <section className="director-card" aria-label="选择本地素材">
      <div className="director-line">
        <label className="director-field">
          <span>素材关键词</span>
          <input
            className="input"
            value={keyword}
            disabled={pending || busy}
            onChange={(e) => {
              setKeyword(e.target.value);
              setItems(null);
            }}
          />
        </label>
        <Button size="sm" disabled={pending || busy} onClick={() => void search()}>
          {pending ? '查找中…' : '查找素材'}
        </Button>
        <Button size="sm" disabled={pending || busy} onClick={() => void search(true)}>
          按项目找对标
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
      {items?.length === 0 && <p className="muted">素材库中没有匹配项，可以导入作品链接和字幕。</p>}
      {items?.map((item) => {
        const selected = board.materials.some((source) => source.id === item.id);
        return (
          <div className="director-line director-option" key={item.id}>
            <div>
              <strong>{item.title}</strong>
              <small>
                {[
                  CHANNEL_PLATFORM_LABELS[item.platform],
                  item.author,
                  item.usableText ? '可核对正文' : '缺少可用正文',
                  item.matchNote,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </div>
            <Button size="sm" disabled={busy || pending || selected} onClick={() => onAdd(item.id)}>
              {selected ? '已加入' : '加入项目'}
            </Button>
          </div>
        );
      })}
    </section>
  );
}

export type ImportSelection = { url: string; file: File | null };

function ReferenceImport({
  disabled,
  onImport,
}: {
  disabled: boolean;
  onImport: (source: ImportSelection) => void;
}): ReactNode {
  const [url, setUrl] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const apply = () => {
    setError('');
    if (file && file.size > 21000) {
      setError('字幕过长，请选 21 KB 以内的文件。');
      return;
    }
    onImport({ url: url.trim(), file });
  };
  return (
    <details className="director-card">
      <summary>导入作品链接或字幕</summary>
      <div className="director-line">
        <label className="director-field">
          <span>作品链接</span>
          <input
            className="input"
            type="url"
            disabled={disabled}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        </label>
        <label className="director-field">
          <span>字幕文件（可选）</span>
          <input
            type="file"
            accept=".srt,.vtt,.txt"
            disabled={disabled}
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </label>
        <Button size="sm" disabled={disabled || !url.trim()} onClick={apply}>
          导入并选用
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
    </details>
  );
}

function Judgments({
  label,
  items,
  onChoose,
  busy,
}: {
  label: string;
  items?: DirectorBoardJudgment[];
  onChoose?: (key: string) => void;
  busy?: boolean;
}): ReactNode {
  if (!items?.length) return null;
  return (
    <section className="director-board-panel" aria-label={label}>
      <h3>{label}</h3>
      {items.map((j, n) => (
        <article className={'director-card' + (j.chosen ? ' is-chosen' : '')} key={j.key ?? n}>
          <div className="director-line">
            <strong>{j.title}</strong>
            <small>
              {j.decision}
              {j.lens && ' · ' + j.lens}
            </small>
            {onChoose && j.key && (
              <Button size="sm" disabled={busy || j.chosen} onClick={() => onChoose(j.key!)}>
                {j.chosen ? '已选用' : '选用此角度'}
              </Button>
            )}
          </div>
          {j.context && <small>{j.context}</small>}
          {j.reason && <p>{j.reason}</p>}
          {j.opening && <p className="director-opening">{j.opening}</p>}
          {j.approach && (
            <p>
              <b>展开思路</b>　{j.approach}
            </p>
          )}
          {j.needsOwn && (
            <p>
              <b>需要你补充</b>　{j.needsOwn}
            </p>
          )}
          <EvidenceList evidence={j.evidence} />
        </article>
      ))}
    </section>
  );
}

function IssueList({ issues }: { issues: DirectorBoardView['issues'] }): ReactNode {
  const messages = [...new Set(issues.map((issue) => issue.message))];
  return messages.length ? (
    <ul className="director-issues" aria-label="待核事项">
      {messages.map((message) => (
        <li key={message}>{message}</li>
      ))}
    </ul>
  ) : null;
}

export function BoardPanel({
  tab,
  board,
  busy,
  onSource,
  onBeat,
  onImport,
  onChoose,
}: {
  onChoose: (key: string) => void;
  tab: View;
  board: DirectorBoardView;
  busy: boolean;
  onSource: (action: 'add_source' | 'remove_source', id: string) => void;
  onBeat: (action: DirectorBoardCommand, id: string) => void;
  onImport: (source: ImportSelection) => void;
}): ReactNode {
  if (tab === 'materials')
    return (
      <section className="director-board-panel" aria-label="当前项目素材">
        {board.actions.some((a) => a.id === 'add_source') && (
          <details className="director-card">
            <summary>从素材库选择</summary>
            <MaterialPicker
              key={board.projectId}
              board={board}
              busy={busy}
              onAdd={(id) => onSource('add_source', id)}
            />
          </details>
        )}
        {board.actions.some((a) => a.id === 'import_source') && (
          <ReferenceImport disabled={busy} onImport={onImport} />
        )}
        <Judgments label="对标取舍" items={board.assessments} />
        {board.materials.length === 0 && <p className="muted">这个项目还没有已绑定的素材。</p>}
        {board.materials.map((m) => (
          <article className="director-card" key={m.id}>
            <div className="director-line">
              <strong>{m.title}</strong>
              {m.removable && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => onSource('remove_source', m.id)}
                >
                  移除素材
                </Button>
              )}
            </div>
            <p className="muted">
              {m.label} · {m.status}
            </p>
            {m.readable && <SourceReader board={board} sourceId={m.id} />}
            {m.url && (
              <a className="director-link" href={m.url} target="_blank" rel="noreferrer">
                查看来源 ↗
              </a>
            )}
          </article>
        ))}
      </section>
    );
  if (tab === 'structure')
    return (
      <section className="director-board-panel" aria-label="项目结构">
        <IssueList issues={board.issues.filter((issue) => !board.beats.some((beat) => beat.id === issue.at))} />
        <Judgments label="选题方向" items={board.topics} onChoose={onChoose} busy={busy} />
        {board.beats.length === 0 && board.analysisTarget && (
          <p className="director-hint">选择「分析对标与结构」查看选题方向、对标取舍和段落依据。</p>
        )}
        {board.beats.map((beat, i) => (
          <article className="director-card" key={beat.id}>
            <div className="director-line">
              <strong>
                {i + 1}. {beat.title}
              </strong>
              <small className="muted">{beat.status}</small>
            </div>
            <IssueList issues={board.issues.filter((issue) => issue.at === beat.id)} />
            <BeatEvidence beat={beat} />
            {!!beat.actions?.length && (
              <div className="director-line">
                {beat.actions.map((a) => (
                  <Button
                    key={a.id}
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    aria-label={a.label + '段落' + (i + 1)}
                    onClick={() => onBeat(a.id, beat.id)}
                  >
                    {a.label}
                  </Button>
                ))}
              </div>
            )}
          </article>
        ))}
      </section>
    );
  return (
    <section className="director-board-panel" aria-label="编导校验">
      {board.issues.length === 0 ? (
        <p className="muted">{board.status}</p>
      ) : (
        <IssueList issues={board.issues} />
      )}
      <details className="director-card">
        <summary>
          本次规则 · {board.rules.length} / {board.ruleCount}
        </summary>
        <small className="muted">方法来源：《{board.ruleSource}》</small>
        {board.rules.map((r) => (
          <article key={r.id}>
            <strong>{r.name}</strong>
            <p>{r.structure_action}</p>
            <small>{r.review_check}</small>
          </article>
        ))}
      </details>
      {!!board.legacyBeats?.length && (
        <details className="director-card">
          <summary>历史拆解 · 只读</summary>
          <small className="muted">这些记录不进入本次分析或确认。</small>
          {board.legacyBeats.map((beat, i) => (
            <article key={i}>
              <strong>{beat.move}</strong>
              <p className="director-source">{beat.quote}</p>
            </article>
          ))}
        </details>
      )}
      {board.legacyDraft && (
        <details className="director-card">
          <summary>历史编导草稿 · 只读</summary>
          <p className="director-source">{board.legacyDraft}</p>
        </details>
      )}
    </section>
  );
}
