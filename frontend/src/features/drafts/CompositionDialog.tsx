import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { errorMessage, unwrap } from '../../lib/api';
import type {
  Composition,
  DirectorTarget,
  Sequel,
  WritingBrief,
  WritingKind,
  WritingRequest,
} from '../../shared/composition';
import type { ProjectClip } from '../../shared/director';
import type { ProjectDto, PublishRecordDto } from '../../shared/types';
import { useApp } from '../../state/AppContext';
import { CompositionResult } from './CompositionResult';
import './composition.css';

const labels: Record<WritingKind, string> = {
  selection: '改写选中段落',
  draft: '按结构起稿',
  variants: '改写 3 版',
  openings: '试写开场',
  audit: '逐段审稿',
  sequel: '下期选题',
};
const actions: Record<WritingKind, string> = {
  selection: '只改选中内容',
  draft: '生成初稿',
  variants: '生成三个版本',
  openings: '生成三句开场',
  audit: '开始审稿',
  sequel: '生成三个选题',
};
interface Props {
  project: ProjectDto;
  initial: WritingKind;
  selection?: { start: number; end: number; text: string };
  record?: PublishRecordDto;
  source?: string;
  scriptRevision?: string;
  onClose: () => void;
  onApply?: (text: string, brief: WritingBrief) => void;
}

export function CompositionDialog({ initial, ...props }: Props) {
  const [kind, setKind] = useState(initial);
  return <CompositionSession key={props.project.id + kind} {...props} kind={kind} switchTo={setKind} />;
}

function CompositionSession({
  project,
  kind,
  selection,
  record,
  source = '',
  scriptRevision,
  onClose,
  onApply,
  switchTo,
}: Omit<Props, 'initial'> & { kind: WritingKind; switchTo: (kind: WritingKind) => void }) {
  const { setPage, setActiveProjectId, setHandoff, recordProjectMutation, updateWorkspaceView } = useApp();
  const [brief, setBrief] = useState<WritingBrief>();
  const [result, setResult] = useState<Composition>();
  const [generation, setGeneration] = useState(0);
  const [notes, setNotes] = useState('');
  const [quotes, setQuotes] = useState<ProjectClip[]>([]);
  const [quoteError, setQuoteError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'generating' | 'checking' | 'creating' | null>(null);
  const [reload, setReload] = useState(0);
  const request = useRef<AbortController | null>(null);
  const id = project.id;
  const input: WritingRequest = {
    kind,
    selection: selection?.text,
    recordId: record?.id,
    recordVersion: record?.reviewVersion,
  };
  const options: WritingKind[] = selection
    ? ['selection']
    : record
      ? ['sequel']
      : source.trim()
        ? ['variants', 'openings', 'audit']
        : ['draft', 'openings'];
  const api = window.mediadesk.director;
  const stale = '项目、主稿或模型已更新，请关闭后重新核对。';
  useEffect(() => {
    const ctrl = new AbortController();
    setError('');
    setBrief(undefined);
    setResult(undefined);
    void unwrap(api.prepare(id, input, ctrl.signal))
      .then((next) => {
        if (ctrl.signal.aborted) return;
        if (!record && next.scriptRevision !== scriptRevision) {
          setError(stale);
          return;
        }
        setBrief(next);
      })
      .catch((err) => {
        if (!ctrl.signal.aborted) setError(errorMessage(err));
      });
    return () => {
      ctrl.abort();
      request.current?.abort();
    };
  }, [id, kind, reload, record?.reviewVersion, scriptRevision]);

  useEffect(() => {
    if (kind !== 'draft' || !brief?.target) return;
    const ctrl = new AbortController();
    setQuotes([]);
    setQuoteError('');
    void unwrap(api.board(id, undefined, ctrl.signal))
      .then((board) => {
        if (!ctrl.signal.aborted) setQuotes((board.clips ?? []).filter((clip) => clip.kind === 'quote'));
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setQuoteError(errorMessage(e));
      });
    return () => ctrl.abort();
  }, [brief, id, kind]);
  const addQuote = (clip: ProjectClip) => {
    const next = [notes, clip.source + '　' + clip.text].filter(Boolean).join('\n');
    if (next.length > 800) {
      setQuoteError('合并后超过 800 字，请缩短材料或在主稿中直接插入原话。');
      return;
    }
    setNotes(next);
    setQuoteError('');
  };
  const cancel = () => {
    if (busy === 'creating') return;
    request.current?.abort();
    request.current = null;
    setBusy(null);
  };
  const close = () => {
    if (busy === 'creating') return;
    cancel();
    onClose();
  };
  const generate = async () => {
    if (request.current || !brief?.target) return;
    if (result && !window.confirm('重新生成会替换当前候选，继续吗？')) return;
    const ctrl = new AbortController();
    request.current = ctrl;
    setBusy('generating');
    setError('');
    try {
      const next = await unwrap(
        api.compose(
          id,
          {
            ...input,
            revision: brief.revision,
            destination: brief.target.proof,
            authorNotes: kind === 'draft' ? notes.trim() || undefined : undefined,
          },
          ctrl.signal,
        ),
      );
      if (!ctrl.signal.aborted) {
        setGeneration((n) => n + 1);
        setResult(next);
      }
    } catch (err) {
      if (!ctrl.signal.aborted) setError(errorMessage(err));
    } finally {
      if (request.current === ctrl) {
        request.current = null;
        setBusy(null);
      }
    }
  };
  const checked = async (execute: () => void | Promise<void>) => {
    if (!brief?.revision || request.current) return;
    const ctrl = new AbortController();
    request.current = ctrl;
    setBusy('checking');
    setError('');
    try {
      const current = await unwrap(api.prepare(id, input, ctrl.signal));
      if (ctrl.signal.aborted) return;
      if (current.revision !== brief.revision) throw new Error(stale);
      await execute();
    } catch (err) {
      if (!ctrl.signal.aborted) setError(errorMessage(err));
    } finally {
      if (request.current === ctrl) {
        request.current = null;
        setBusy(null);
      }
    }
  };
  const visitDirector = (projectId: string, route: DirectorTarget = 'structure') => {
    setActiveProjectId(projectId);
    updateWorkspaceView({ query: '', movedId: null });
    setHandoff({ projectId, route });
    setPage('workspace');
  };
  const create = (topic: Sequel) =>
    void checked(async () => {
      if (!record) return;
      setBusy('creating');
      const goal = [topic.angle, '开场建议　' + topic.hook, topic.needsOwn && '待补充　' + topic.needsOwn]
        .filter(Boolean)
        .join('\n');
      const next = await unwrap(
        window.mediadesk.projects.create({
          title: topic.title,
          goal,
          accountId: project.accountId,
          platform: record.platform,
          tags: ['复盘选题', '来源作品 ' + project.title],
        }),
      );
      recordProjectMutation(next);
      visitDirector(next.id, 'materials');
    });

  return (
    <Modal
      title={labels[kind]}
      testId="composition-dialog"
      onClose={close}
      footer={
        <div className="composition-actions">
          <Button disabled={busy === 'creating'} variant="ghost" onClick={close}>
            关闭
          </Button>
          {busy === 'generating' ? (
            <Button onClick={cancel}>取消生成</Button>
          ) : (
            brief?.target && (
              <Button
                disabled={!!busy}
                variant={result ? 'secondary' : 'primary'}
                data-testid="compose-send"
                onClick={() => void generate()}
              >
                {result ? '重新生成' : '发送并' + actions[kind]}
              </Button>
            )
          )}
        </div>
      }
    >
      <section className="composition">
        {options.length > 1 && (
          <nav aria-label="创作方式">
            {options.map((value) => (
              <button
                className="chip"
                type="button"
                key={value}
                aria-pressed={kind === value}
                disabled={!!busy}
                onClick={() => {
                  if (kind !== value && (!result || window.confirm('切换后将离开当前候选，继续吗？')))
                    switchTo(value);
                }}
              >
                {labels[value]}
              </button>
            ))}
          </nav>
        )}
        <div className="composition-title">{project.title}</div>
        {brief?.target && (
          <div className="composition-recipient">
            <strong>
              {brief.target.name} / {brief.target.model}
            </strong>
            　{brief.target.host}
            <p>
              发送内容　{brief.scope}
              {notes.trim() && '、本次补充的本人材料'}
            </p>
            {brief.direction && <p>创作角度　{brief.direction}</p>}
            {!!brief.sections?.length && !result && (
              <ol>
                {brief.sections.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ol>
            )}
          </div>
        )}
        {brief?.target && kind === 'draft' && !result && quotes.length > 0 && (
          <select
            className="select"
            aria-label="从项目加入本人原话"
            value=""
            disabled={!!busy}
            onChange={(e) => {
              const row = quotes.find((q) => q.id === e.target.value);
              if (row) addQuote(row);
            }}
          >
            <option value="">从项目加入本人原话（自选）</option>
            {quotes.map((q) => (
              <option key={q.id} value={q.id}>
                {q.source}　{q.text.slice(0, 50)}
              </option>
            ))}
          </select>
        )}
        {quoteError && !result && <p role="alert">{quoteError}</p>}
        {brief?.target && kind === 'draft' && !result && (
          <label className="composition-notes">
            <strong>补充本人材料（可选）</strong>
            {brief.needsOwn && <span>{brief.needsOwn}</span>}
            <textarea
              className="textarea"
              rows={3}
              maxLength={800}
              value={notes}
              disabled={!!busy}
              placeholder="写下亲历的细节、实测数字或现场观察。没有材料的地方会标为待填。"
              onChange={(event) => setNotes(event.target.value)}
            />
            <small>最多 800 字，仅用于本次起稿，关闭后清空。</small>
          </label>
        )}
        {selection && (
          <div className="composition-section">
            <b>原文</b>
            <p>{selection.text}</p>
          </div>
        )}
        {selection && result?.replacement && (
          <div className="composition-section">
            <b>修改建议</b>
            <p>{result.replacement}</p>
            <div className="composition-actions">
              <Button
                variant="primary"
                disabled={!!busy}
                onClick={() =>
                  void checked(() =>
                    onApply?.(
                      source.slice(0, selection.start) + result.replacement + source.slice(selection.end),
                      brief!,
                    ),
                  )
                }
              >
                替换选区
              </Button>
              <Button
                disabled={!!busy}
                onClick={() =>
                  void checked(() =>
                    onApply?.(
                      source.slice(0, selection.end) + '\n' + result.replacement + source.slice(selection.end),
                      brief!,
                    ),
                  )
                }
              >
                插在选区后
              </Button>
              <Button disabled={!!busy} onClick={close}>
                放弃
              </Button>
            </div>
          </div>
        )}
        {brief?.hint && (
          <div className="composition-section">
            <p>{brief.hint}</p>
            <div>
              <Button
                size="sm"
                onClick={() => {
                  close();
                  if (brief.action === 'settings') setPage('settings');
                  else visitDirector(id);
                }}
              >
                {brief.action === 'settings' ? '前往模型设置' : '去内容编导'}
              </Button>
            </div>
          </div>
        )}
        {error && (
          <div role="alert" className="workflow-note is-warning">
            {error}
            <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setReload((n) => n + 1)}>
              重新核对
            </Button>
          </div>
        )}
        {((!brief && !error) || busy) && (
          <p role="status">
            {busy === 'generating'
              ? '正在' + actions[kind] + '…'
              : busy === 'creating'
                ? '正在创建项目…'
                : '正在核对项目…'}
          </p>
        )}
        {brief && result && !selection && (
          <CompositionResult
            key={generation}
            result={result}
            source={source}
            brief={brief}
            busy={!!busy}
            apply={(text) => void checked(() => onApply?.(text, brief))}
            create={create}
          />
        )}
      </section>
    </Modal>
  );
}
