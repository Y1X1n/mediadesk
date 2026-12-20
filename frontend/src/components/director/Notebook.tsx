import { useEffect, useRef, useState } from 'react';
import { unwrap, errorMessage } from '../../lib/api';
import type { DirectorBoardView, ProjectClip } from '../../shared/director';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import './notebook.css';

const names = { quote: '本人原话', picture: '画面', question: '待问' };
const blank: ProjectClip = { id: '', kind: 'quote', text: '', source: '' };
type Operation = 'save_clip' | 'delete_clip' | 'earlier_clip' | 'later_clip';
interface Props {
  board: DirectorBoardView;
  onChange: (value: DirectorBoardView) => void;
  disabled?: boolean;
  selection?: string;
  insert?: (text: string) => void;
  locate?: (text: string) => void;
}
function downloadPlan(clips: ProjectClip[]) {
  const body = clips
    .map((c, i) =>
      [
        String(i + 1) + '. ' + names[c.kind],
        c.anchor && '对应文字　' + c.anchor,
        c.text,
        c.source && '出处　' + c.source,
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .join('\n\n');
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([body], { type: 'text/plain;charset=utf-8' }));
  link.href = url;
  link.download = '采访与画面清单.txt';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Notebook({ board, onChange, disabled, selection = '', insert, locate }: Props) {
  const [form, setForm] = useState<ProjectClip>();
  const [version, setVersion] = useState('');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [kind, setKind] = useState('all');
  const [filter, setFilter] = useState('');
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const clips = board.clips ?? [];
  const busy = disabled || pending;
  const submit = async (op: Operation, item: ProjectClip) => {
    if (busy || (op === 'delete_clip' && !window.confirm('移除这条项目笔记？主稿中的文字会保留。'))) return;
    setPending(true);
    setMessage('');
    try {
      const saved = await unwrap(
        window.mediadesk.director.board(board.projectId, {
          action: op,
          revision: form ? version : board.revision,
          clipId: item.id,
          kind: item.kind,
          source: item.source,
          text: item.text,
          anchor: item.anchor,
        }),
      );
      if (!alive.current) return;
      onChange(saved);
      if (form) {
        setFilter('');
        setKind('all');
        setForm(undefined);
      }
    } catch (e) {
      if (alive.current) setMessage(errorMessage(e));
    } finally {
      if (alive.current) setPending(false);
    }
  };
  const edit = (item: ProjectClip) => {
    setForm(item);
    setVersion(board.revision);
    setMessage('');
  };
  const visible = clips.filter(
    (c) =>
      (kind === 'all' || c.kind === kind) &&
      (c.text + ' ' + c.source).toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const canMove = !filter && kind === 'all';
  return (
    <section className="clip-book" data-testid="project-notebook">
      <header>
        <strong>采访与画面</strong>
        <Button
          size="sm"
          disabled={busy}
          onClick={() =>
            edit({ ...blank, anchor: selection.slice(0, 300), kind: selection ? 'picture' : 'quote' })
          }
        >
          {selection ? '关联画面' : '添加笔记'}
        </Button>
      </header>
      {clips.length > 0 ? (
        <>
          <div className="clip-filters">
            <select
              className="select"
              aria-label="笔记类型"
              value={kind}
              onChange={(e) => setKind(e.target.value)}
            >
              <option value="all">全部</option>
              {Object.entries(names).map(([k, n]) => (
                <option key={k} value={k}>
                  {n}
                </option>
              ))}
            </select>
            <input
              className="input"
              type="search"
              aria-label="搜索笔记"
              placeholder="搜索人物或原话"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          <div className="clip-list">
            {visible.map((c, i) => (
              <article key={c.id}>
                <header>
                  <b data-kind={c.kind}>{names[c.kind]}</b>
                  {canMove && (
                    <span>
                      <button
                        disabled={busy || !i}
                        aria-label="上移笔记"
                        onClick={() => void submit('earlier_clip', c)}
                      >
                        ↑
                      </button>
                      <button
                        disabled={busy || i === visible.length - 1}
                        aria-label="下移笔记"
                        onClick={() => void submit('later_clip', c)}
                      >
                        ↓
                      </button>
                    </span>
                  )}
                </header>
                <p>{c.text}</p>
                {c.source && <small>{c.source}</small>}
                {c.anchor && (
                  <button className="clip-anchor" disabled={!locate} onClick={() => locate?.(c.anchor!)}>
                    原段　{c.anchor}
                  </button>
                )}
                <footer>
                  {insert && c.kind === 'quote' && (
                    <button className="clip-insert" disabled={busy} onClick={() => insert(c.text)}>
                      插入原话
                    </button>
                  )}
                  <button disabled={busy} onClick={() => edit(c)}>
                    编辑
                  </button>
                  <button disabled={busy} onClick={() => void submit('delete_clip', c)}>
                    移除
                  </button>
                </footer>
              </article>
            ))}
            {!visible.length && <p>没有匹配的笔记。</p>}
          </div>
          <Button size="sm" variant="ghost" onClick={() => downloadPlan(clips)}>
            导出采访与画面清单
          </Button>
        </>
      ) : (
        <p className="clip-empty">记下本人原话、准备拍的画面和待问的问题。保存在当前项目，不会自动发给模型。</p>
      )}
      {message && !form && <p role="alert">{message}</p>}
      {form && (
        <Modal
          title={form.id ? '编辑项目笔记' : '新增项目笔记'}
          onClose={() => {
            if (!pending) setForm(undefined);
          }}
          footer={
            <Button disabled={busy} variant="primary" onClick={() => void submit('save_clip', form)}>
              保存到项目
            </Button>
          }
        >
          <div className="clip-form">
            <div className="row">
              {Object.entries(names).map(([k, n]) => (
                <button
                  type="button"
                  key={k}
                  className={'chip' + (form.kind === k ? ' is-on' : '')}
                  aria-pressed={form.kind === k}
                  disabled={pending}
                  onClick={() => setForm({ ...form, kind: k as ProjectClip['kind'] })}
                >
                  {n}
                </button>
              ))}
            </div>
            <label>
              说话人或出处{form.kind === 'quote' ? '（必填）' : ''}
              <input
                className="input"
                data-initial-focus
                value={form.source}
                disabled={pending}
                maxLength={160}
                placeholder="采访对象、录音文件或时间点"
                onChange={(e) => setForm({ ...form, source: e.target.value })}
              />
            </label>
            <label>
              笔记内容
              <textarea
                aria-label="笔记内容"
                rows={7}
                className="textarea"
                maxLength={6000}
                value={form.text}
                disabled={pending}
                onChange={(e) => setForm({ ...form, text: e.target.value })}
              />
            </label>
            {form.anchor && (
              <div>
                关联段落　{form.anchor}{' '}
                <Button size="sm" onClick={() => setForm({ ...form, anchor: '' })}>
                  解除关联
                </Button>
              </div>
            )}
            {message && <p role="alert">{message}</p>}
          </div>
        </Modal>
      )}
    </section>
  );
}
