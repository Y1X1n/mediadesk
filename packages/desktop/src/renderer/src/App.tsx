import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import type {
  AccountDto,
  AgentInfoDto,
  AppInfoDto,
  ArtifactPreviewDto,
  CrashSummaryDto,
  DisplaySheetStatus,
  RecoverySummaryDto,
  SheetArtifactDto,
  SheetIssueDto,
  SheetReadDto,
  SheetStepDto,
  SheetSummaryDto,
  TaskDto,
  UiError,
} from '../../shared/ipc';
import { NewSheetModal } from './components/NewSheetModal';
import { OnboardingModal } from './components/OnboardingModal';
import { CreateFirstAccountButton } from './components/empty-states';
import { WorkflowPanel } from './components/WorkflowPanel';
import { ScriptVersionPanel } from './components/ScriptVersionPanel';
import { DeliveryPanel } from './components/DeliveryPanel';
import { TaskPanel } from './components/TaskPanel';
import { AgentPanel } from './components/AgentPanel';
import { RadarPanel } from './components/RadarPanel';
import { DataCenterPanel } from './components/DataCenterPanel';
import { RewritePanel } from './components/RewritePanel';
import { DeconstructPanel } from './components/DeconstructPanel';
import { DiscussionPanel } from './components/DiscussionPanel';
import { WechatPanel } from './components/WechatPanel';
import { PublishPanel } from './components/PublishPanel';
import { AppShell, useShellRoute, type ShellRoute } from './shell';

const COLUMNS = [
  { status: '1_brief', number: 1, label: '立项', tone: 'grey' },
  { status: '2_scripted', number: 2, label: '写稿', tone: 'blue' },
  { status: '3_prepped', number: 3, label: '筹备', tone: 'teal' },
  { status: '4_shot_asr', number: 4, label: '实拍', tone: 'amber' },
  { status: '5_edited', number: 5, label: '剪辑', tone: 'violet' },
  { status: '6_reviewed', number: 6, label: '复盘', tone: 'green' },
] as const;

const STATUS_LABELS: Record<DisplaySheetStatus, string> = {
  '1_brief': '立项',
  '2_scripted': '写稿',
  '3_prepped': '筹备',
  '4_shot_asr': '实拍',
  '5_edited': '剪辑',
  '6_reviewed': '复盘',
  invalid: '非法',
};

const STEP_STATE_LABELS: Record<SheetStepDto['state'], string> = {
  done: '已完成',
  current: '进行中',
  pending: '待开始',
};

function errorFromUnknown(error: unknown): UiError {
  return {
    code: 'MD_INTERNAL',
    message: error instanceof Error ? error.message : String(error),
    remediation: '请重试或检查工作区',
  };
}

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (element === null) {
    return false;
  }
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName);
}

function ErrorPanel({
  error,
  onRetry,
  testId,
}: {
  error: UiError;
  onRetry?: () => void;
  testId: string;
}) {
  return (
    <div className="error-panel" data-testid={testId} role="alert">
      <div className="error-title">数据读取失败</div>
      <code className="error-code">{error.code}</code>
      <p className="error-message">{error.message}</p>
      {error.remediation !== undefined && (
        <p className="error-remediation">修复建议：{error.remediation}</p>
      )}
      {onRetry !== undefined && (
        <button type="button" className="secondary-button" onClick={onRetry}>
          重试
        </button>
      )}
    </div>
  );
}

function LoadingSkeleton({ testId = 'loading-skeleton' }: { testId?: string }) {
  return (
    <div className="loading-layout" data-testid={testId} aria-busy="true" aria-label="加载中">
      <div className="skeleton-panel skeleton-accounts">
        <div className="skeleton-line skeleton-line-wide" />
        <div className="skeleton-line" />
        <div className="skeleton-line" />
        <div className="skeleton-line" />
      </div>
      <div className="skeleton-panel skeleton-board">
        <div className="skeleton-columns">
          {COLUMNS.map((column) => (
            <div className="skeleton-column" key={column.status}>
              <div className="skeleton-line skeleton-line-wide" />
              <div className="skeleton-card" />
              <div className="skeleton-card" />
            </div>
          ))}
        </div>
      </div>
      <div className="skeleton-panel skeleton-inspector">
        <div className="skeleton-line skeleton-line-wide" />
        <div className="skeleton-line" />
        <div className="skeleton-line" />
        <div className="skeleton-line" />
        <div className="skeleton-line" />
      </div>
    </div>
  );
}

function PanelLoading({ testId }: { testId: string }) {
  return (
    <div className="panel-loading" data-testid={testId} aria-busy="true" aria-label="加载中">
      <div className="skeleton-line skeleton-line-wide" />
      <div className="skeleton-line" />
      <div className="skeleton-line" />
      <div className="skeleton-line" />
    </div>
  );
}



export default function App() {
  const [loading, setLoading] = useState(true);
  const [fatalError, setFatalError] = useState<UiError | null>(null);
  const [info, setInfo] = useState<AppInfoDto | null>(null);
  const [accounts, setAccounts] = useState<AccountDto[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [sheets, setSheets] = useState<SheetSummaryDto[]>([]);
  const [sheetsLoading, setSheetsLoading] = useState(false);
  const [sheetsError, setSheetsError] = useState<UiError | null>(null);
  const [selectedSheetId, setSelectedSheetId] = useState<string | null>(null);
  const [detail, setDetail] = useState<SheetReadDto | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<UiError | null>(null);
  const [selectedStep, setSelectedStep] = useState<number | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [tasks, setTasks] = useState<TaskDto[]>([]);
  const [recovery, setRecovery] = useState<RecoverySummaryDto | null>(null);
  const [crashNotice, setCrashNotice] = useState<CrashSummaryDto | null>(null);
  const [tasksError, setTasksError] = useState<UiError | null>(null);
  const [agentInfo, setAgentInfo] = useState<AgentInfoDto | null>(null);
  const [agentError, setAgentError] = useState<UiError | null>(null);
  const [showNewSheet, setShowNewSheet] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [artifactPreview, setArtifactPreview] = useState<ArtifactPreviewDto | null>(null);
  // 外壳路由：哈希 #/board|radar|deconstruct|rewrite|publish；兼容旧 view 语义。
  const { route, navigate } = useShellRoute('board');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const view: ShellRoute = route;

  const sheetRequest = useRef(0);
  const selectedAccountRef = useRef<string | null>(null);
  const selectedSheetRef = useRef<string | null>(null);
  const detailRequest = useRef(0);
  const stepRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const loadDetail = useCallback(async (accountId: string, sheetId: string) => {
    const requestId = detailRequest.current + 1;
    detailRequest.current = requestId;
    setDetailLoading(true);
    setDetail(null);
    setDetailError(null);
    setSelectedStep(1);
    try {
      const result = await window.mdesk.sheet.read({ accountId, sheetId });
      if (detailRequest.current !== requestId) {
        return;
      }
      if (result.ok) {
        setDetail(result.data);
      } else {
        setDetailError(result.error);
      }
    } catch (error) {
      if (detailRequest.current === requestId) {
        setDetailError(errorFromUnknown(error));
      }
    } finally {
      if (detailRequest.current === requestId) {
        setDetailLoading(false);
      }
    }
  }, []);

  const loadSheets = useCallback(
    async (accountId: string) => {
      const requestId = sheetRequest.current + 1;
      sheetRequest.current = requestId;
      setSheetsLoading(true);
      setSheets([]);
      setSheetsError(null);
      setSelectedSheetId(null);
      setDetail(null);
      setDetailError(null);
      setSelectedStep(null);
      try {
        const result = await window.mdesk.sheets.list({ accountId });
        if (sheetRequest.current !== requestId) {
          return;
        }
        if (!result.ok) {
          setSheetsError(result.error);
          setSheetsLoading(false);
          return;
        }
        setSheets(result.data.sheets);
        setSheetsLoading(false);
        const first = result.data.sheets.find((sheet) => sheet.valid);
        if (first !== undefined) {
          setSelectedSheetId(first.sheetId);
          void loadDetail(accountId, first.sheetId);
        }
      } catch (error) {
        if (sheetRequest.current === requestId) {
          setSheetsError(errorFromUnknown(error));
          setSheetsLoading(false);
        }
      }
    },
    [loadDetail],
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setFatalError(null);
    setSheetsError(null);
    setDetailError(null);
    try {
      const infoResult = await window.mdesk.app.info();
      if (!infoResult.ok) {
        setFatalError(infoResult.error);
        return;
      }
      setInfo(infoResult.data);
      const accountsResult = await window.mdesk.accounts.list();
      if (!accountsResult.ok) {
        setFatalError(accountsResult.error);
        return;
      }
      const list = accountsResult.data.accounts;
      setAccounts(list);
      setSelectedAccountId((previous) => {
        if (previous !== null && list.some((account) => account.id === previous && account.valid)) {
          return previous;
        }
        return list.find((account) => account.valid)?.id ?? list[0]?.id ?? null;
      });
      const taskResult = await window.mdesk.tasks.list();
      if (taskResult.ok) {
        setTasks(taskResult.data.tasks);
        setTasksError(null);
        setRecovery(taskResult.data.recovery);
      } else {
        setTasksError(taskResult.error);
      }
      // 上次异常退出提示（崩溃日志本地读取；无记录为 null）。
      const crashResult = await window.mdesk.recovery.crash();
      setCrashNotice(crashResult.ok ? crashResult.data : null);
      const agentResult = await window.mdesk.agent.info();
      if (agentResult.ok) {
        setAgentInfo(agentResult.data);
        setAgentError(null);
      } else {
        setAgentError(agentResult.error);
      }
      setReloadToken((value) => value + 1);
    } catch (error) {
      setFatalError(errorFromUnknown(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // 首启：向导未完成（或跳过未记录）时自动打开；可重入。
  useEffect(() => {
    if (loading || fatalError !== null) {
      return;
    }
    void window.mdesk.onboarding.get().then((result) => {
      if (result.ok && !result.data.complete) {
        setShowOnboarding(true);
      }
    });
  }, [loading, fatalError]);

  useEffect(() => {
    selectedAccountRef.current = selectedAccountId;
  }, [selectedAccountId]);
  useEffect(() => {
    selectedSheetRef.current = selectedSheetId;
  }, [selectedSheetId]);

  useEffect(() => {
    const unsubscribe = window.mdesk.tasks.onEvent((task) => {
      setTasks((previous) => {
        const next = previous.filter((item) => item.taskId !== task.taskId);
        return [task, ...next].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
      });
      if (task.status !== 'succeeded') {
        return;
      }
      const resultStatus =
        task.result !== null && typeof task.result['status'] === 'string'
          ? task.result['status']
          : null;
      if (task.sheetId !== null && resultStatus !== null) {
        setSheets((previous) =>
          previous.map((sheet) =>
            sheet.sheetId === task.sheetId
              ? { ...sheet, status: resultStatus as DisplaySheetStatus }
              : sheet,
          ),
        );
      }
      const accountId = selectedAccountRef.current;
      const sheetId = selectedSheetRef.current;
      if (accountId !== null && task.accountId === accountId && task.sheetId !== null && task.sheetId === sheetId) {
        void loadDetail(accountId, sheetId);
      }
      void window.mdesk.agent.info().then((result) => {
        if (result.ok) {
          setAgentInfo(result.data);
          setAgentError(null);
        } else {
          setAgentError(result.error);
        }
      });
    });
    return unsubscribe;
  }, [loadDetail]);

  useEffect(() => {
    if (selectedAccountId === null) {
      setSheets([]);
      setSheetsLoading(false);
      setSheetsError(null);
      return;
    }
    void loadSheets(selectedAccountId);
  }, [selectedAccountId, reloadToken, loadSheets]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === 'r') {
        event.preventDefault();
        void loadAll();
        return;
      }
      if (!isTypingTarget(event.target) && /^[1-6]$/.test(event.key)) {
        const step = Number(event.key);
        setSelectedStep(step);
        stepRefs.current[step - 1]?.focus();
        event.preventDefault();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [loadAll]);

  const handleAccountSelect = (accountId: string) => {
    setSelectedAccountId(accountId);
  };

  const handleSheetSelect = (summary: SheetSummaryDto) => {
    setSelectedSheetId(summary.sheetId);
    if (!summary.valid) {
      detailRequest.current += 1;
      setDetail(null);
      setDetailLoading(false);
      setDetailError({
        code: 'MD_SCHEMA_INVALID',
        message: summary.error ?? '制片单数据非法',
        remediation: '修复 sheet.json 后刷新',
      });
      return;
    }
    if (selectedAccountId !== null) {
      void loadDetail(selectedAccountId, summary.sheetId);
    }
  };

  const handleTaskCreated = (task: TaskDto) => {
    setTasks((previous) => [task, ...previous.filter((item) => item.taskId !== task.taskId)]);
    setSelectedTaskId(task.taskId);
  };

  const handleTaskSelect = (task: TaskDto) => {
    setSelectedTaskId(task.taskId);
  };

  const handleTaskCancel = async (task: TaskDto) => {
    const result = await window.mdesk.tasks.cancel({ taskId: task.taskId });
    if (result.ok) {
      handleTaskCreated(result.data);
    }
  };

  const handleTaskRetry = async (task: TaskDto) => {
    const result = await window.mdesk.tasks.retry({ taskId: task.taskId });
    if (result.ok) {
      handleTaskCreated(result.data);
    }
  };

  const handleNewSheetCompleted = () => {
    setShowNewSheet(false);
    void loadAll();
  };

  const handleArtifactPreview = async (artifact: SheetArtifactDto) => {
    if (artifact.path === null || detail === null) {
      return;
    }
    const result = await window.mdesk.sheet.artifactPreview({
      accountId: detail.sheet.accountId,
      sheetId: detail.sheet.sheetId,
      path: artifact.path,
    });
    if (result.ok) {
      setArtifactPreview(result.data);
    }
  };

  const handleBoardKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      return;
    }
    const cards = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[data-sheet-id]'),
    );
    const active = document.activeElement as HTMLElement | null;
    const index = active === null ? -1 : cards.indexOf(active);
    if (index === -1 || cards.length === 0) {
      return;
    }
    event.preventDefault();
    const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
    const next = forward
      ? (index + 1) % cards.length
      : (index - 1 + cards.length) % cards.length;
    cards[next]?.focus();
  };

  const selectedAccount = accounts.find((account) => account.id === selectedAccountId);
  const validSheets = sheets.filter((sheet) => sheet.valid);
  const invalidSheets = sheets.filter((sheet) => !sheet.valid);
  const selectedSheet = sheets.find((sheet) => sheet.sheetId === selectedSheetId);

  const renderAccounts = selectedAccountId !== null;

  return (
    <AppShell
      route={route}
      collapsed={sidebarCollapsed}
      workspace={info?.root ?? '加载中'}
      version={info?.version ?? '0.1.0'}
      fixture={info?.fixture === true}
      {...(selectedAccount === undefined ? {} : { context: selectedAccount.displayName })}
      onNavigate={navigate}
      onToggleCollapsed={() => setSidebarCollapsed((value) => !value)}
      onRefresh={() => void loadAll()}
      fill={view === 'board' || view === 'wechat'}
      topbarActions={(
        <>
          <button
            type="button"
            className="secondary-button"
            data-testid="onboarding-button"
            onClick={() => setShowOnboarding(true)}
          >
            设置向导
          </button>
          <button
            type="button"
            className="primary-button"
            data-testid="new-sheet-button"
            disabled={accounts.length === 0}
            onClick={() => setShowNewSheet(true)}
          >
            新建制片单
          </button>
        </>
      )}
    >
      {loading ? (
        <LoadingSkeleton />
      ) : fatalError !== null ? (
        <div className="fatal-area">
          <ErrorPanel error={fatalError} onRetry={() => void loadAll()} testId="error-panel" />
        </div>
      ) : view === 'publish' ? (
        <div className="panel-area">
          <PublishPanel />
        </div>
      ) : view === 'wechat' ? (
        <div className="panel-area">
          <WechatPanel accountId={selectedAccountId} accounts={accounts} />
        </div>
      ) : view === 'radar' ? (
        <div className="panel-area">
          <RadarPanel accountId={selectedAccountId} accounts={accounts} />
        </div>
      ) : view === 'discuss' ? (
        <div className="panel-area">
          <DiscussionPanel accountId={selectedAccountId} accounts={accounts} />
        </div>
      ) : view === 'rewrite' ? (
        <div className="panel-area">
          <RewritePanel accountId={selectedAccountId} accounts={accounts} />
        </div>
      ) : view === 'deconstruct' ? (
        <div className="panel-area">
          <DeconstructPanel accountId={selectedAccountId} accounts={accounts} />
        </div>
      ) : (
        <>
          <DataCenterPanel accountId={selectedAccountId} />
          <div className="three-columns">
            <aside className="accounts-panel" data-testid="accounts-panel" aria-label="账号列表">
            <div className="panel-heading">
              <h2>账号</h2>
              <span className="panel-hint">只读</span>
            </div>
            {accounts.length === 0 ? (
              <div className="empty-side">
                尚未初始化账号
                <CreateFirstAccountButton onOpen={() => setShowOnboarding(true)} />
              </div>
            ) : (
              <ul className="account-list">
                {accounts.map((account) => (
                  <li key={account.id}>
                    <button
                      type="button"
                      className={`account-item${account.id === selectedAccountId ? ' selected' : ''}${account.valid ? '' : ' invalid'}`}
                      data-testid="account-item"
                      data-account-id={account.id}
                      aria-pressed={account.id === selectedAccountId}
                      onClick={() => handleAccountSelect(account.id)}
                    >
                      <span className={`mode-badge mode-${account.mode ?? 0}`}>
                        {account.mode === null ? '非法' : `Mode-${account.mode}`}
                      </span>
                      <span className="account-name">{account.displayName}</span>
                      <span className="account-meta">
                        {account.valid
                          ? `${account.sheetCount} 张制片单${account.invalidCount > 0 ? ` · ${account.invalidCount} 异常` : ''}`
                          : 'handbook 非法'}
                      </span>
                      {account.modeLabel !== null && (
                        <span className="account-mode-label">{account.modeLabel}</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="panel-footer">数据只读 · 新建由 CLI 完成</div>
          </aside>

          <section className="board-area" aria-label="制片单看板">
            {sheetsError !== null && (
              <ErrorPanel
                error={sheetsError}
                testId="sheets-error-panel"
                onRetry={() => {
                  if (selectedAccountId !== null) {
                    void loadSheets(selectedAccountId);
                  }
                }}
              />
            )}

            {!renderAccounts && (
              <div className="empty-state" data-testid="empty-accounts">
                <h2>尚未初始化账号</h2>
                <p>可直接在桌面创建首个账号，或在终端运行以下命令后刷新：</p>
                <CreateFirstAccountButton onOpen={() => setShowOnboarding(true)} />
                <code className="command-hint">
                  mdesk account init --id &lt;id&gt; --mode 1 --root {info?.root ?? '<当前根>'}
                </code>
              </div>
            )}

            {renderAccounts && sheetsLoading && <PanelLoading testId="board-loading" />}

            {renderAccounts && !sheetsLoading && sheets.length === 0 && sheetsError === null && (
              <div className="empty-state" data-testid="empty-sheets">
                <h2>当前账号尚无制片单</h2>
                <p>用 CLI 创建首张制片单：</p>
                <code className="command-hint">
                  mdesk sheet new --account {selectedAccount?.id ?? '<account>'} --idea
                  &quot;...&quot; --root {info?.root ?? '<当前根>'}
                </code>
              </div>
            )}

            {invalidSheets.length > 0 && (
              <section className="invalid-section" data-testid="invalid-section" aria-label="非法数据">
                <h2>需要修复的数据</h2>
                <div className="invalid-cards">
                  {invalidSheets.map((sheet) => (
                    <button
                      type="button"
                      className="sheet-card invalid"
                      data-testid="invalid-card"
                      data-sheet-id={sheet.sheetId}
                      key={sheet.sheetId}
                      onClick={() => handleSheetSelect(sheet)}
                    >
                      <span className="sheet-id">{sheet.sheetId}</span>
                      <span className="invalid-label">非法 sheet.json</span>
                      <span className="sheet-error">{sheet.error ?? '无法解析'}</span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {renderAccounts && !sheetsLoading && (
              <div
                className="board"
                data-testid="board"
                aria-label="制片单六步看板"
                onKeyDown={handleBoardKeyDown}
              >
                {COLUMNS.map((column) => {
                  const cards = validSheets.filter((sheet) => sheet.status === column.status);
                  return (
                    <section
                      className={`board-column tone-${column.tone}`}
                      data-testid={`column-${column.number}`}
                      key={column.status}
                      aria-label={`第 ${column.number} 步 ${column.label}`}
                    >
                      <header className="column-header">
                        <span className="status-dot" aria-hidden="true" />
                        <span className="column-title">
                          {column.number} {column.label}
                        </span>
                        <span className="column-count">{cards.length}</span>
                      </header>
                      <div className="column-cards">
                        {cards.length === 0 ? (
                          <span className="column-empty">暂无卡片</span>
                        ) : (
                          cards.map((sheet) => (
                            <button
                              type="button"
                              className={`sheet-card${sheet.sheetId === selectedSheetId ? ' selected' : ''}`}
                              data-testid="sheet-card"
                              data-sheet-id={sheet.sheetId}
                              data-status={sheet.status}
                              key={sheet.sheetId}
                              onClick={() => handleSheetSelect(sheet)}
                            >
                              <span className="sheet-id">{sheet.sheetId}</span>
                              <span className="sheet-story">
                                {sheet.coreStoryExcerpt.length > 0
                                  ? sheet.coreStoryExcerpt
                                  : '（无核心事实）'}
                              </span>
                              <span className="sheet-meta">
                                {formatTime(sheet.updatedAt)}
                                {sheet.awaitingConfirmation && (
                                  <span className="waiting-badge" data-testid="waiting-badge">
                                    待确认
                                  </span>
                                )}
                              </span>
                            </button>
                          ))
                        )}
                      </div>
                    </section>
                  );
                })}
              </div>
            )}
          </section>

          <aside className="inspector" data-testid="inspector" aria-label="制片单详情">
            {selectedAccount === undefined ? (
              <div className="inspector-empty">先选择一个账号</div>
            ) : selectedSheet === undefined && detailError === null ? (
              <div className="inspector-empty">从看板选择一张制片单</div>
            ) : null}

            {detailLoading && <PanelLoading testId="detail-loading" />}

            {detailError !== null && !detailLoading && (
              <ErrorPanel
                error={detailError}
                testId="detail-error-panel"
                onRetry={() => {
                  if (selectedAccountId !== null && selectedSheetId !== null) {
                    void loadDetail(selectedAccountId, selectedSheetId);
                  }
                }}
              />
            )}

            {detail !== null && !detailLoading && (
              <div className="inspector-body">
                <div className="inspector-heading">
                  <div>
                    <div className="inspector-kicker">制片单</div>
                    <h2>{detail.sheet.sheetId}</h2>
                  </div>
                  <span className="status-badge">{STATUS_LABELS[detail.sheet.status]}</span>
                </div>

                <dl className="detail-meta">
                  <div>
                    <dt>目标</dt>
                    <dd>{detail.sheet.goalType ?? '待人工确认'}</dd>
                  </div>
                  <div>
                    <dt>骨架</dt>
                    <dd>{detail.sheet.frameworkRef ?? '未引用'}</dd>
                  </div>
                  <div>
                    <dt>更新时间</dt>
                    <dd>{formatTime(detail.sheet.updatedAt)}</dd>
                  </div>
                </dl>

                <p className="core-story">{detail.sheet.coreStory}</p>
                {detail.sheet.awaitingConfirmation && (
                  <span className="waiting-badge prominent" data-testid="inspector-waiting">
                    Step 1 待确认
                  </span>
                )}

                <h3>六步进度</h3>
                <ol className="stepper" data-testid="stepper">
                  {detail.sheet.steps.map((step) => (
                    <li key={step.step}>
                      <button
                        type="button"
                        ref={(element) => {
                          stepRefs.current[step.step - 1] = element;
                        }}
                        data-testid="step-item"
                        data-step={step.step}
                        aria-current={step.state === 'current' ? 'step' : undefined}
                        className={`step-item ${step.state}${selectedStep === step.step ? ' focused' : ''}`}
                        onClick={() => setSelectedStep(step.step)}
                      >
                        <span className="step-number">{step.step}</span>
                        <span className="step-label">{step.label}</span>
                        <span className="step-state">{STEP_STATE_LABELS[step.state]}</span>
                        <span className="step-detail">{step.detail}</span>
                      </button>
                    </li>
                  ))}
                </ol>

                <h3>产物摘要</h3>
                {detail.artifacts.length === 0 ? (
                  <p className="muted">暂无产物</p>
                ) : (
                  <ul className="artifact-list" data-testid="artifact-list">
                    {detail.artifacts.map((artifact: SheetArtifactDto) => (
                      <li className="artifact-item" data-testid="artifact-item" key={artifact.label}>
                        <button type="button" className="artifact-link" onClick={() => void handleArtifactPreview(artifact)} disabled={!artifact.exists}>
                          <span className="artifact-label">{artifact.label}</span>
                          <code className="artifact-path">{artifact.path}</code>
                          <span className={artifact.exists ? 'artifact-ok' : 'artifact-missing'}>
                            {artifact.exists ? '预览' : '缺失'}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                <h3>问题列表</h3>
                {detail.issues.length === 0 ? (
                  <p className="muted">无已知问题</p>
                ) : (
                  <ul className="issue-list" data-testid="issue-list">
                    {detail.issues.map((issue: SheetIssueDto) => (
                      <li className="issue-item" data-testid="issue-item" key={`${issue.code}-${issue.path ?? ''}`}>
                        <code>{issue.code}</code>
                        <span>{issue.message}</span>
                      </li>
                    ))}
                  </ul>
                )}

                <h3>Step 1–3 执行</h3>
                <WorkflowPanel
                  detail={detail}
                  onTask={handleTaskCreated}
                  videoDisabled={info?.capabilities.videoRender !== true}
                  offlineDemo={info?.offline === true}
                  onRefresh={() => {
                    if (selectedAccountId !== null && selectedSheetId !== null) {
                      void loadDetail(selectedAccountId, selectedSheetId);
                    }
                  }}
                />
                <ScriptVersionPanel
                  accountId={detail.sheet.accountId}
                  sheetId={detail.sheet.sheetId}
                  onRefresh={() => {
                    if (selectedAccountId !== null && selectedSheetId !== null) {
                      void loadDetail(selectedAccountId, selectedSheetId);
                    }
                  }}
                />
                <DeliveryPanel
                  accountId={detail.sheet.accountId}
                  sheetId={detail.sheet.sheetId}
                />
                {artifactPreview !== null && (
                  <div className="artifact-preview" data-testid="artifact-preview">
                    <div className="panel-heading"><h3>产物预览</h3><button type="button" className="text-button" onClick={() => setArtifactPreview(null)}>关闭</button></div>
                    {artifactPreview.kind === 'image' ? (
                      <img src={artifactPreview.content} alt="产物预览" />
                    ) : (
                      <pre>{artifactPreview.content}</pre>
                    )}
                  </div>
                )}
              </div>
            )}

            {agentError !== null && (
              <ErrorPanel error={agentError} onRetry={() => void loadAll()} testId="agent-error-panel" />
            )}
            <AgentPanel info={agentInfo} />
            {tasksError !== null && (
              <ErrorPanel error={tasksError} onRetry={() => void loadAll()} testId="tasks-error-panel" />
            )}
            <TaskPanel
              tasks={tasks}
              selectedTaskId={selectedTaskId}
              onSelect={handleTaskSelect}
              onCancel={(task) => void handleTaskCancel(task)}
              onRetry={(task) => void handleTaskRetry(task)}
              recovery={recovery}
              crashNotice={crashNotice}
              onDismissCrash={() => {
                const fileName = crashNotice?.fileName;
                setCrashNotice(null);
                if (fileName !== undefined) {
                  void window.mdesk.recovery.ackCrash({ fileName }).catch(() => undefined);
                }
              }}
            />
          </aside>
          </div>
        </>
      )}
      {showOnboarding && (
        <OnboardingModal
          onClose={() => setShowOnboarding(false)}
          onFinished={() => {
            setShowOnboarding(false);
            void loadAll();
          }}
        />
      )}
      {showNewSheet && (
        <NewSheetModal
          accounts={accounts}
          defaultAccountId={selectedAccountId}
          onClose={() => setShowNewSheet(false)}
          onSubmitted={handleTaskCreated}
          onCompleted={handleNewSheetCompleted}
        />
      )}
    </AppShell>
  );
}