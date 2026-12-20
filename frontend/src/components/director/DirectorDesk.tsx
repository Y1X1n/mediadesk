import { useEffect, useRef, useState, type ReactNode } from 'react';
import { errorMessage, unwrap } from '../../lib/api';
import type { DirectorBoardCommand, DirectorBoardView, DirectorSourceImport } from '../../shared/director';
import { useApp } from '../../state/AppContext';
import { Button } from '../ui/Button';
import { Notebook } from './Notebook';
import type { DirectorTarget } from '../../shared/composition';
import './director.css';

import { BoardPanel, views, type View, type ImportSelection } from './BoardPanel';

const footerCommands: DirectorBoardCommand[] = [
  'clear_structure',
  'organize',
  'analyze',
  'confirm',
  'open_draft',
];

export function DirectorDesk({
  onClose,
  initial = 'structure',
}: {
  onClose: () => void;
  initial?: DirectorTarget;
}): ReactNode {
  const { projects, activeProjectId, setActiveProjectId, openStudio, setPage } = useApp();
  const [id, setId] = useState(
    activeProjectId && projects.some((p) => p.id === activeProjectId)
      ? activeProjectId
      : (projects[0]?.id ?? ''),
  );
  const [board, setBoard] = useState<DirectorBoardView | null>(null);
  const [tab, setTab] = useState<View>(initial === 'materials' ? 'materials' : 'structure');
  const editOnLoad = useRef(initial === 'goal');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [explore, setExplore] = useState(false);
  const [editingGoal, setEditingGoal] = useState(false);
  const [goal, setGoal] = useState('');
  const request = useRef(0);
  const inFlight = useRef(false);
  const pendingAnalysis = useRef<AbortController | null>(null);
  const [operation, setOperation] = useState<DirectorBoardCommand | null>(null);
  useEffect(() => {
    const turn = ++request.current;
    setBoard(null);
    setError('');
    setEditingGoal(false);
    setExplore(false);
    setGoal('');
    setBusy(!!id);
    if (id)
      void unwrap(window.mediadesk.director.board(id))
        .then((next) => {
          if (turn === request.current) {
            setBoard(next);
            if (editOnLoad.current && !next.goal) setEditingGoal(true);
            editOnLoad.current = false;
          }
        })
        .catch((err) => {
          if (turn === request.current) setError(errorMessage(err));
        })
        .finally(() => {
          if (turn === request.current) setBusy(false);
        });
    return () => {
      request.current++;
      pendingAnalysis.current?.abort();
    };
  }, [id, reload]);

  const canLeave = () =>
    !inFlight.current &&
    !busy &&
    (!editingGoal || goal === (board?.goal ?? '') || window.confirm('目标尚未保存，确定离开吗？'));
  const run = async (
    action: DirectorBoardCommand,
    sourceId?: string,
    selection?: ImportSelection,
  ): Promise<void> => {
    if (!board || inFlight.current || busy || board.projectId !== id) return;
    if (action === 'clear_structure' && !window.confirm('撤下当前结构？不会删除素材或主稿。')) return;
    if (
      action === 'choose_topic' &&
      board.state === 'confirmed' &&
      !window.confirm('更换角度后需要重新确认结构。主稿保持不变，继续吗？')
    )
      return;
    if (
      action === 'organize' &&
      board.beats.length > 0 &&
      !window.confirm('用历史拆解替换当前结构并重新核对引文？主稿保持不变。')
    )
      return;
    const target = action === 'analyze' ? board.analysisTarget : undefined;
    if (
      action === 'analyze' &&
      (!target ||
        !window.confirm(
          `将当前项目目标、受众、已记录的证据与所选字幕片段发给 ${target.name}（${target.host}）的 ${target.model}？只整理结构，不写入主稿。${board.state === 'confirmed' ? '分析成功后会替换已确认的结构。' : ''}`,
        ))
    )
      return;
    const turn = ++request.current;
    const ctrl = target ? new AbortController() : null;
    pendingAnalysis.current = ctrl;
    inFlight.current = true;
    setOperation(action);
    setError('');
    setBusy(true);
    try {
      const source: DirectorSourceImport | undefined = selection && {
        sourceUrl: selection.url,
        sourceText: selection.file ? await selection.file.text() : '',
        sourceName: selection.file?.name.replace(/\.[^.]+$/, ''),
      };
      if (turn !== request.current) return;
      const next = await unwrap(
        window.mediadesk.director.board(
          id,
          {
            action,
            revision: board.revision,
            ...(action === 'set_goal' ? { goal } : {}),
            ...(action === 'choose_topic' ? { topicId: sourceId } : sourceId ? { sourceId } : {}),
            ...source,
            ...(target ? { destination: target.proof, explore } : {}),
          },
          ctrl?.signal,
        ),
      );
      if (turn !== request.current) return;
      setBoard(next);
      if (action === 'set_goal') setEditingGoal(false);
      if (action === 'organize' || action === 'analyze') setTab('structure');
      if (action === 'open_draft') {
        onClose();
        openStudio(next.projectId);
      }
    } catch (err) {
      if (turn === request.current && !ctrl?.signal.aborted) setError(errorMessage(err));
    } finally {
      if (turn === request.current) {
        pendingAnalysis.current = null;
        inFlight.current = false;
        setOperation(null);
        setBusy(false);
        if (ctrl?.signal.aborted) setReload((n) => n + 1);
      }
    }
  };

  const footerActions = footerCommands.flatMap(
    (command) => board?.actions.find((action) => action.id === command) ?? [],
  );
  const primaryAction = footerActions.at(-1)?.id;
  return (
    <section
      className="director-room"
      aria-label="内容编导"
      data-testid="director-desk"
      onKeyDown={(e) => {
        if (
          e.key === 'Escape' &&
          !e.defaultPrevented &&
          !(e.target as HTMLElement).closest('dialog') &&
          canLeave()
        )
          onClose();
      }}
    >
      <div className="director-banner">
        <div>
          <small>项目工作台　/　编导</small>
          <h1>内容编导</h1>
        </div>
        <div className="director-line director-footer">
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => {
              if (canLeave()) onClose();
            }}
          >
            返回工作台
          </Button>
          <div className="director-line">
            <Button
              size="sm"
              disabled={busy || !id}
              onClick={() => {
                if (canLeave()) setReload((n) => n + 1);
              }}
            >
              重新载入
            </Button>
            {operation === 'analyze' && (
              <Button size="sm" onClick={() => pendingAnalysis.current?.abort()}>
                取消分析
              </Button>
            )}
            {footerActions.map((a) => (
              <Button
                key={a.id}
                variant={
                  a.id === 'clear_structure' ? 'ghost' : a.id === primaryAction ? 'primary' : 'secondary'
                }
                size="sm"
                disabled={busy || editingGoal}
                onClick={() => void run(a.id)}
              >
                {a.label}
              </Button>
            ))}
          </div>
        </div>
      </div>
      <div className="director-layout">
        <aside className="director-context">
          <div className="director-desk director-board">
            <div className="director-line director-head">
              <label className="director-field">
                <span>项目</span>
                <select
                  className="select"
                  aria-label="项目"
                  value={id}
                  disabled={busy}
                  onChange={(e) => {
                    if (canLeave()) {
                      setActiveProjectId(e.target.value);
                      setId(e.target.value);
                    }
                  }}
                >
                  {!projects.length && <option value="">还没有项目</option>}
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              </label>
              {board && (
                <p className="director-board-status" role="status">
                  {operation === 'import_source' ? '正在导入素材…' : board.status}
                </p>
              )}
            </div>
            {error && (
              <p role="alert" className="workflow-note is-warning">
                {error}
              </p>
            )}
            {!id && <p className="muted">在工作台选中或新建项目后，再整理编导结构。</p>}
            {busy && !board && <p role="status">正在读取项目…</p>}
            {board && (
              <>
                <section className="director-card director-goal" aria-label="编导目标">
                  <div className="director-line">
                    <strong>{board.goalOrigin || '内容目标'}</strong>
                    {!editingGoal && board.actions.find((a) => a.id === 'set_goal') && (
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() => {
                          setGoal(board.goal);
                          setEditingGoal(true);
                        }}
                      >
                        调整目标
                      </Button>
                    )}
                  </div>
                  {editingGoal ? (
                    <div className="director-line">
                      <label className="director-field">
                        <span>这条内容要解决的问题</span>
                        <input
                          className="input"
                          disabled={busy}
                          value={goal}
                          onChange={(e) => setGoal(e.target.value)}
                        />
                      </label>
                      <Button size="sm" variant="primary" disabled={busy} onClick={() => void run('set_goal')}>
                        保存目标
                      </Button>
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditingGoal(false)}>
                        取消
                      </Button>
                    </div>
                  ) : (
                    <p>{board.goal || '当前项目未填写目标。'}</p>
                  )}
                  {board.audience && <small className="muted">现有受众 · {board.audience}</small>}
                </section>
              </>
            )}
          </div>
          {board && (
            <div className="director-meta">
              <strong>当前项目</strong>
              <p>
                {board.materials.length} 份材料　·　{board.beats.length} 个结构节点
              </p>
              <Button variant="ghost" size="sm" onClick={() => setTab('materials')}>
                查看项目素材
              </Button>
            </div>
          )}
        </aside>
        <div className="director-work">
          {board && (
            <>
              <nav className="director-steps" aria-label="编导功能">
                {(Object.keys(views) as View[]).map((v) => (
                  <button
                    type="button"
                    className="chip"
                    aria-pressed={v === tab}
                    key={v}
                    onClick={() => setTab(v)}
                  >
                    {views[v]}
                  </button>
                ))}
              </nav>
              {board.analysisHint && (
                <div className="director-line">
                  <p className="director-hint">{board.analysisHint}</p>
                  {board.analysisNeedsSetup && (
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        if (!canLeave()) return;
                        setActiveProjectId(id);
                        onClose();
                        setPage('settings');
                      }}
                    >
                      前往模型设置
                    </Button>
                  )}
                </div>
              )}
              {board.analysisTarget && (
                <div className="director-line">
                  <p className="director-hint">
                    分析模型 · {board.analysisTarget.name} / {board.analysisTarget.model}（
                    {board.analysisTarget.host}）
                  </p>
                  <label className="director-explore">
                    <input
                      type="checkbox"
                      checked={explore}
                      disabled={busy}
                      onChange={(e) => setExplore(e.target.checked)}
                    />
                    探索 7 种切入角度
                  </label>
                </div>
              )}
              <BoardPanel
                tab={tab}
                board={board}
                busy={busy || editingGoal}
                onChoose={(key) => void run('choose_topic', key)}
                onSource={(action, key) => void run(action, key)}
                onBeat={(action, key) => void run(action, key)}
                onImport={(source) => void run('import_source', undefined, source)}
              />
            </>
          )}
        </div>
        <aside className="director-notes">
          {board && (
            <Notebook
              key={board.projectId}
              board={board}
              disabled={busy || editingGoal}
              onChange={(next) => {
                if (next.projectId === board.projectId) setBoard(next);
              }}
            />
          )}
        </aside>
      </div>
    </section>
  );
}
