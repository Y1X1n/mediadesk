import { useEffect, useState } from 'react';
import type { AccountDto, TaskDto } from '../../../shared/ipc';

interface Props {
  accounts: AccountDto[];
  defaultAccountId: string | null;
  onClose(): void;
  onSubmitted(task: TaskDto): void;
  onCompleted(task: TaskDto): void;
}

export function NewSheetModal({
  accounts,
  defaultAccountId,
  onClose,
  onSubmitted,
  onCompleted,
}: Props) {
  const [accountId, setAccountId] = useState(defaultAccountId ?? accounts.find((account) => account.valid)?.id ?? '');
  const [idea, setIdea] = useState('');
  const [goal, setGoal] = useState('');
  const [framework, setFramework] = useState('');
  const [corpus, setCorpus] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [task, setTask] = useState<TaskDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (task === null) {
      return;
    }
    const timer = setInterval(() => {
      void window.mdesk.tasks.get({ taskId: task.taskId }).then((result) => {
        if (result.ok) {
          setTask(result.data);
          if (result.data.status === 'succeeded') {
            clearInterval(timer);
            onCompleted(result.data);
          }
        }
      });
    }, 250);
    return () => clearInterval(timer);
  }, [task, onCompleted]);

  const submit = async (): Promise<void> => {
    if (idea.trim().length === 0) {
      setError('请填写真实素材 idea');
      return;
    }
    if (goal === '') {
      setError('请选择目标：traffic / persona / conversion');
      return;
    }
    if (!confirmed) {
      setError('请确认 Step 1 信息');
      return;
    }
    setError(null);
    const result = await window.mdesk.tasks.createSheet({
      accountId,
      idea: idea.trim(),
      goal: goal as 'traffic' | 'persona' | 'conversion',
      ...(framework.trim() === '' ? {} : { framework: framework.trim() }),
      ...(corpus.trim() === ''
        ? {}
        : {
            corpusIds: corpus
              .split(',')
              .map((value) => value.trim())
              .filter((value) => value.length > 0),
          }),
    });
    if (!result.ok) {
      setError(`${result.error.code}：${result.error.message}`);
      return;
    }
    setTask(result.data);
    onSubmitted(result.data);
  };

  return (
    <div className="modal-backdrop" data-testid="new-sheet-modal" role="presentation">
      <section className="modal" role="dialog" aria-modal="true" aria-label="新建制片单（Step 1）">
        <header className="modal-header">
          <div>
            <div className="inspector-kicker">Step 1 · 立项</div>
            <h2>新建制片单</h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="关闭">
            ×
          </button>
        </header>
        <form
          className="form-grid"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <label>
            账号
            <select
              data-testid="step1-account"
              value={accountId}
              onChange={(event) => setAccountId(event.target.value)}
              required
            >
              <option value="">选择账号</option>
              {accounts.filter((account) => account.valid).map((account) => (
                <option key={account.id} value={account.id}>{account.displayName}（{account.id}）</option>
              ))}
            </select>
          </label>
          <label>
            真实素材 / idea
            <textarea
              data-testid="step1-idea"
              value={idea}
              onChange={(event) => setIdea(event.target.value)}
              rows={5}
              maxLength={2000}
              placeholder="写下当天真实发生的事、冲突、细节与结果"
              required
            />
          </label>
          <div className="form-row">
            <label>
              目标
              <select data-testid="step1-goal" value={goal} onChange={(event) => setGoal(event.target.value)} required>
                <option value="">请选择目标</option>
                <option value="traffic">traffic · 引流</option>
                <option value="persona">persona · 人设</option>
                <option value="conversion">conversion · 转化</option>
              </select>
            </label>
            <label>
              公海框架（可选）
              <input
                data-testid="step1-framework"
                value={framework}
                onChange={(event) => setFramework(event.target.value)}
                placeholder="public_pool/frameworks/..."
              />
            </label>
          </div>
          <label>
            语料 ID（可选，逗号分隔）
            <input
              data-testid="step1-corpus"
              value={corpus}
              onChange={(event) => setCorpus(event.target.value)}
              placeholder="c_1a2b3c4d, c_2b3c4d5e"
            />
          </label>
          <label className="checkbox-row">
            <input
              data-testid="step1-confirm"
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            我已核对账号、素材与目标，确认创建
          </label>
          {error !== null && <p className="form-error" data-testid="step1-error" role="alert">{error}</p>}
          {task !== null && (
            <div className="task-inline" data-testid="step1-task-status">
              <span className={`task-status status-${task.status}`}>{task.status === 'running' ? '执行中' : task.status === 'succeeded' ? '已完成' : task.status}</span>
              <progress max={100} value={task.progress} aria-label="Step 1 任务进度" />
              <span>{task.progress}%</span>
            </div>
          )}
          <footer className="modal-footer">
            <button type="button" className="secondary-button" onClick={onClose}>取消</button>
            <button type="submit" className="primary-button" data-testid="step1-submit" disabled={task?.status === 'running' || task?.status === 'queued'}>
              创建并确认
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}
