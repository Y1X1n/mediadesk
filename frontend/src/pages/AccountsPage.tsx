import '../styles/workflows.css';
import type { ReactNode } from 'react';
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import type { AccountDto, AccountMode, ChannelAccountDto } from '../shared/types';
import { CHANNEL_PLATFORM_LABELS, MODE_LABELS, formatDateTime } from '../shared/types';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { Icon } from '../components/Icons';
import { useToast } from '../components/ui/Toast';
import { ApiError, errorMessage, unwrap } from '../lib/api';

interface AccountForm {
  name: string;
  mode: AccountMode;
  roleDesc: string;
  audience: string;
  toneStyle: string;
  catchphrasesText: string;
  tabooWordsText: string;
  learnedNotes: string;
}

const BLANK_FORM: AccountForm = {
  name: '',
  mode: 'general',
  roleDesc: '',
  audience: '',
  toneStyle: '',
  catchphrasesText: '',
  tabooWordsText: '',
  learnedNotes: '',
};

const MODES: readonly AccountMode[] = ['store_ip', 'creator', 'matrix', 'general'];

function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function formFromAccount(account: AccountDto): AccountForm {
  return {
    name: account.name,
    mode: account.mode,
    roleDesc: account.roleDesc,
    audience: account.audience,
    toneStyle: account.toneStyle,
    catchphrasesText: account.catchphrases.join('\n'),
    tabooWordsText: account.tabooWords.join('\n'),
    learnedNotes: account.learnedNotes,
  };
}

// Keep drafts only for this mounted workspace. A write may resolve while the
// user is on another page; the receipt must still belong to that exact editor.
interface EditorState {
  filter: string;
  selected: AccountDto | null;
  form: AccountForm;
  createId: string | null;
  busy: 'save' | 'delete' | 'refresh' | null;
  receipt: { saved: AccountDto } | { deletedId: string } | null;
  error: string;
  conflict: boolean;
}

function createEditor(workspace: string, filter: string) {
  let state: EditorState = {
    filter, selected: null, form: BLANK_FORM, createId: null,
    busy: null, receipt: null, error: '', conflict: false,
  };
  const listeners = new Set<() => void>();
  return {
    workspace,
    get: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    update: (change: Partial<EditorState>) => {
      state = { ...state, ...change };
      listeners.forEach((notify) => notify());
    },
  };
}

const editors = new WeakMap<() => Promise<void>, ReturnType<typeof createEditor>>();

function edit(account: AccountDto | null) {
  return {
    selected: account,
    form: account ? formFromAccount(account) : BLANK_FORM,
    createId: account ? null : crypto.randomUUID(),
    error: '', conflict: false,
  };
}

export function AccountsPage(): ReactNode {
  const {
    accounts: listedAccounts, projects, projectLoadError, refreshAccounts, refreshProjects,
    activeAccountId, setActiveAccountId, setPage, info,
  } = useApp();
  const toast = useToast();
  const workspace = info?.engine.workspaceRoot ?? '';
  let current = editors.get(refreshAccounts);
  if (!current || current.workspace !== workspace) {
    current = createEditor(workspace, activeAccountId);
    editors.set(refreshAccounts, current);
  }
  const editor = current;
  const state = useSyncExternalStore(editor.subscribe, editor.get);
  const { selected, form, busy, receipt, error, conflict } = state;
  const accounts = receipt && 'deletedId' in receipt
    ? listedAccounts.filter((a) => a.id !== receipt.deletedId)
    : receipt && 'saved' in receipt
      ? [...listedAccounts.filter((a) => a.id !== receipt.saved.id), receipt.saved]
      : listedAccounts;
  const [accountQuery, searchAccounts] = useState('');
  const visibleAccounts = accounts.filter(a => [a.name,a.slug,a.roleDesc,a.audience].join(' ').toLowerCase().includes(accountQuery.trim().toLowerCase()));
  const [deleteTarget, setDeleteTarget] = useState<AccountDto | null>(null);
  const [channels, setChannels] = useState<ChannelAccountDto[] | null>(null);
  const [channelError, setChannelError] = useState(false);
  const [revision, setRevision] = useState(0);
  const selectedId = selected?.id ?? null;
  const saving = busy !== null;
  const dirty = JSON.stringify(form) !== JSON.stringify(selected ? formFromAccount(selected) : BLANK_FORM);
  const setForm = (next: AccountForm): void => {
    editor.update({ form: next, createId: selected ? null : state.createId ?? crypto.randomUUID(), error: '' });
  };

  useEffect(() => {
    let current = true;
    setChannels(null);
    setChannelError(false);
    void unwrap(window.mediadesk.analytics.listChannels()).then(
      (list) => { if (current) setChannels(list); },
      () => { if (current) setChannelError(true); },
    );
    return () => { current = false; };
  }, [listedAccounts, revision]);

  useEffect(() => {
    if (!dirty && !saving) return;
    const warn = (event: BeforeUnloadEvent): void => { event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, saving]);

  const mayLeave = (): boolean => !editor.get().busy && (!dirty || window.confirm('还有未保存的人设修改。要放弃这些修改吗？'));
  useLayoutEffect(() => {
    const target = accounts.find((a) => a.id === activeAccountId);
    if (activeAccountId !== state.filter) {
      if (saving || receipt || (target && target.id !== selectedId && !mayLeave())) {
        setActiveAccountId(state.filter);
        return;
      }
      editor.update({
        filter: activeAccountId,
        ...(target && target.id !== selectedId ? edit(target) : {}),
      });
      return;
    }
    if (saving || receipt || dirty) return;
    if (!selected && !state.createId) {
      const first = target ?? accounts[0];
      if (first) editor.update(edit(first));
    } else if (selected) {
      const latest = accounts.find((a) => a.id === selected.id);
      if (latest && latest.updatedAt > selected.updatedAt) editor.update(edit(latest));
    }
  }, [activeAccountId, state, accounts, dirty, setActiveAccountId, editor]);

  const selectAccount = (account: AccountDto): void => {
    if (account.id === selectedId || receipt || !mayLeave()) return;
    const filter = activeAccountId === 'all' ? 'all' : account.id;
    editor.update({ ...edit(account), filter });
    setActiveAccountId(filter);
  };

  const startNew = (): void => {
    if (receipt || !mayLeave()) return;
    editor.update({ ...edit(null), filter: 'all' });
    setActiveAccountId('all');
    document.getElementById('account-name')?.focus();
  };

  const refreshList = async (): Promise<void> => {
    editor.update({ busy: 'refresh', error: '' });
    try {
      await refreshAccounts();
      editor.update({ receipt: null });
    } catch (reason) {
      editor.update({ error: errorMessage(reason) });
    } finally {
      editor.update({ busy: null });
    }
  };

  const reloadConflict = async (): Promise<void> => {
    if (saving || !window.confirm('放弃当前编辑内容，重新读取已保存的账号资料？')) return;
    editor.update({ busy: 'refresh' });
    try {
      const fresh = await unwrap(window.mediadesk.accounts.list());
      await refreshAccounts();
      const changed = fresh.find((a) => a.id === (selectedId ?? state.createId));
      editor.update(edit(changed ?? null));
    } catch (reason) {
      editor.update({ error: errorMessage(reason) });
    } finally {
      editor.update({ busy: null });
    }
  };

  const save = async (): Promise<void> => {
    if (editor.get().busy || receipt) return;
    if (!form.name.trim()) {
      editor.update({ error: '请填写账号名称。' });
      document.getElementById('account-name')?.focus();
      return;
    }
    const requestId = state.createId ?? crypto.randomUUID();
    editor.update({ busy: 'save', error: '', conflict: false, ...(!selected ? { createId: requestId } : {}) });
    const payload = {
      name: form.name.trim(),
      mode: form.mode,
      roleDesc: form.roleDesc,
      audience: form.audience,
      toneStyle: form.toneStyle,
      catchphrases: splitLines(form.catchphrasesText),
      tabooWords: splitLines(form.tabooWordsText),
      learnedNotes: form.learnedNotes,
      ...(selected ? { expectedUpdatedAt: selected.updatedAt } : { clientRequestId: requestId }),
    };
    try {
      const account = selected
        ? await unwrap(window.mediadesk.accounts.update(selected.id, payload))
        : await unwrap(window.mediadesk.accounts.create(payload));
      editor.update({ ...edit(account), receipt: { saved: account } });
      toast.notify(selected ? '账号已保存。' : `已创建账号「${account.name}」。`, 'success');
    } catch (reason) {
      editor.update({
        busy: null, error: errorMessage(reason),
        conflict: reason instanceof ApiError && ['ERR_CONFLICT', 'ERR_NOT_FOUND'].includes(reason.code),
      });
      return;
    }
    await refreshList();
  };

  const linkedChannels = (channels ?? []).filter((channel) => channel.accountId === selectedId);
  const linkedProjects = projects.filter((project) => project.accountId === selectedId);
  const linked = linkedProjects.length > 0 || linkedChannels.length > 0;
  const linksUnknown = channels === null || projectLoadError !== null;
  const confirmDelete = async (): Promise<void> => {
    if (editor.get().busy || !deleteTarget || linksUnknown || linked || receipt || deleteTarget.id !== selectedId) return;
    editor.update({ busy: 'delete', error: '' });
    try {
      await unwrap(window.mediadesk.accounts.delete(deleteTarget.id));
      setDeleteTarget(null);
      const next = accounts.find((account) => account.id !== deleteTarget.id);
      editor.update({ ...edit(next ?? null), filter: 'all', receipt: { deletedId: deleteTarget.id } });
      setActiveAccountId('all');
      toast.notify('账号已删除。', 'success');
    } catch (reason) {
      editor.update({ busy: null, error: errorMessage(reason) });
      return;
    }
    await refreshList();
  };

  return (
    <div
      data-testid="page-accounts"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <PageHeader
        title="账号与人设"
        subtitle="账号人设是可选增强项，不填也不影响写稿"
        actions={
          <Button variant="primary" size="sm" data-testid="new-account" disabled={saving || !!receipt} onClick={startNew}>
            <Icon name="plus" size={13} />
            新建账号
          </Button>
        }
      />
      <div className="accounts-layout" style={{ flex: 1, minHeight: 0 }}>
        <div className="accounts-list">
          <div className="accounts-list-head">
            <span className="text-xs secondary">共 {accounts.length} 个账号</span>
          </div>
          <input type="search" className="input account-search" placeholder="搜索账号或人设"
            aria-label="搜索账号或人设" value={accountQuery} onChange={e => searchAccounts(e.target.value)}/>
          {accounts.length === 0 ? (
            <div className="empty-state" style={{ padding: '32px 16px' }}>
              <div className="empty-state-title">还没有账号</div>
              <div className="empty-state-desc">
                填写账号名称即可保存，其他人设资料可稍后补充。
              </div>
            </div>
          ) : !visibleAccounts.length ? (
            <p className="workflow-note">没有匹配的账号</p>
          ) : (
            visibleAccounts.map((account) => (
              <button
                key={account.id}
                type="button"
                className={`account-item${account.id === selectedId ? ' is-active' : ''}`}
                aria-pressed={account.id === selectedId}
                disabled={saving || !!receipt}
                data-testid={`account-item-${account.id}`}
                onClick={() => {
                  selectAccount(account);
                }}
              >
                <span className="account-item-name">{account.name}</span>
                <span className="account-item-meta">
                  {MODE_LABELS[account.mode]} · {formatDateTime(account.updatedAt)}
                </span>
              </button>
            ))
          )}
        </div>

        <div className="account-editor">
          {receipt && !saving ? (
            <div className="workflow-note is-warning" role="alert" data-testid="account-refresh-failed"
              style={{ position: 'sticky', top: 0, zIndex: 2, flexWrap: 'wrap' }}>
              {'saved' in receipt ? '账号已保存' : '账号已删除'}，但列表刷新失败。{error}
              <Button variant="secondary" size="sm" data-testid="account-retry-list" onClick={() => void refreshList()}>
                重试刷新
              </Button>
            </div>
          ) : null}
          <div className="account-editor-form" inert={saving || !!receipt} aria-busy={saving}>
            <div className="row-between">
              <div>
                <div className="page-title" style={{ fontSize: 16 }}>
                  {selectedId === null ? '新建账号' : `编辑：${selected?.name ?? form.name}`}
                </div>
                <div className="text-xs muted" style={{ marginTop: 3 }}>
                  {selected === null
                    ? '请填写账号名称，其他信息均可选'
                    : `账号标识：${selected.slug} · ${projectLoadError ? '项目待读取' : linkedProjects.length + ' 个项目'} · ${channels ? linkedChannels.length + ' 个渠道' : '渠道待读取'}`}
                </div>
              </div>
              {selected === null ? null : (
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => {
                    editor.update({ error: '' });
                    setDeleteTarget(selected);
                  }}
                >
                  <Icon name="trash" size={13} />
                  删除账号
                </Button>
              )}
            </div>

            <div className="form-grid">
              <div className="field">
                <label className="field-label" htmlFor="account-name">
                  账号名称
                </label>
                <input
                  id="account-name"
                  className="input"
                  data-testid="account-name"
                  value={form.name}
                  placeholder="如：老王说餐饮"
                  onChange={(event) => {
                    setForm({ ...form, name: event.target.value });
                  }}
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="account-mode">
                  模式
                </label>
                <select
                  id="account-mode"
                  className="select"
                  value={form.mode}
                  onChange={(event) => {
                    setForm({ ...form, mode: event.target.value as AccountMode });
                  }}
                >
                  {MODES.map((mode) => (
                    <option key={mode} value={mode}>
                      {MODE_LABELS[mode]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="account-role">
                角色与定位
              </label>
              <textarea
                id="account-role"
                className="textarea"
                rows={3}
                value={form.roleDesc}
                placeholder="如：在二线城市经营三家火锅店，亲自出镜讲经营与选品"
                onChange={(event) => {
                  setForm({ ...form, roleDesc: event.target.value });
                }}
              />
            </div>

            <div className="form-grid">
              <div className="field">
                <label className="field-label" htmlFor="account-audience">
                  目标受众
                </label>
                <textarea
                  id="account-audience"
                  className="textarea"
                  rows={2}
                  value={form.audience}
                  placeholder="如：想开店或正在经营小店的 30-45 岁人群"
                  onChange={(event) => {
                    setForm({ ...form, audience: event.target.value });
                  }}
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="account-tone">
                  语气与风格
                </label>
                <textarea
                  id="account-tone"
                  className="textarea"
                  rows={2}
                  value={form.toneStyle}
                  placeholder="如：口语、直给、有算账感，不端着"
                  onChange={(event) => {
                    setForm({ ...form, toneStyle: event.target.value });
                  }}
                />
              </div>
            </div>

            <div className="form-grid">
              <div className="field">
                <label className="field-label" htmlFor="account-catchphrases">
                  口癖（每行一条）
                </label>
                <textarea
                  id="account-catchphrases"
                  className="textarea"
                  rows={4}
                  value={form.catchphrasesText}
                  placeholder={'说句实在话\n这账得这么算'}
                  onChange={(event) => {
                    setForm({ ...form, catchphrasesText: event.target.value });
                  }}
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="account-taboo">
                  违禁词（每行一条）
                </label>
                <textarea
                  id="account-taboo"
                  className="textarea"
                  rows={4}
                  value={form.tabooWordsText}
                  placeholder={'最便宜\n绝对稳赚'}
                  onChange={(event) => {
                    setForm({ ...form, tabooWordsText: event.target.value });
                  }}
                />
              </div>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="account-learned">
                已学到的规律（复盘沉淀）
              </label>
              <textarea
                id="account-learned"
                className="textarea"
                rows={3}
                value={form.learnedNotes}
                placeholder="由复盘或人工沉淀的可复用规律"
                onChange={(event) => {
                  setForm({ ...form, learnedNotes: event.target.value });
                }}
              />
            </div>

            <div className="row account-form-actions">
              {error && !deleteTarget && !receipt ? (
                <div role="alert" data-testid="account-save-error" style={{ flexBasis: '100%', overflowWrap: 'anywhere' }}>
                  {error}
                  {conflict && <Button variant="secondary" size="sm" onClick={() => void reloadConflict()}>重新读取</Button>}
                </div>
              ) : null}
              <Button
                variant="primary"
                data-testid="save-account"
                disabled={saving || !!receipt || (!!selected && !dirty)}
                onClick={() => void save()}
              >
                {busy === 'save' ? '保存中…' : '保存账号'}
              </Button>
              <span className="text-xs muted" role="status">
                {busy === 'save' ? '正在保存' : busy === 'delete' ? '正在删除' : dirty ? '修改尚未保存' : selectedId ? '已保存' : '新建中'}
              </span>
              {selectedId === null ? null : (
                <Button variant="ghost" onClick={startNew}>
                  新建另一个账号
                </Button>
              )}
            </div>
          </div>

          {selected === null ? null : (
            <section className="bento-card" style={{ marginTop: 4 }} data-testid="account-channels">
              <div className="card-head-row">
                <span className="card-title">已绑定的渠道账号</span>
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="account-bind-channel"
                  disabled={saving || !!receipt}
                  onClick={() => {
                    if (!mayLeave()) return;
                    if (dirty) editor.update(edit(selected));
                    setPage('selfmedia');
                  }}
                >
                  去绑定渠道
                </Button>
              </div>
              {channelError ? (
                <div className="workflow-note is-warning" role="alert">
                  暂时无法读取渠道，未确认关联状态。
                  <Button variant="secondary" size="sm" onClick={() => setRevision((v) => v + 1)}>重试读取渠道</Button>
                </div>
              ) : channels === null ? <div role="status">正在读取渠道…</div> : linkedChannels.length === 0 ? (
                <div className="text-xs muted">
                  还没有关联渠道。到「账号数据」或首页 7 渠道矩阵连接平台账号后，会自动出现在这里。
                </div>
              ) : (
                <div className="activity-list">
                  {linkedChannels.map((channel) => (
                    <div key={channel.id} className="activity-row is-static">
                      <span className="activity-main">
                        <span className="activity-title">
                          {CHANNEL_PLATFORM_LABELS[channel.platform] ?? channel.platform} ·{' '}
                          {channel.handleName}
                        </span>
                        <span className="activity-meta">
                          {channel.platform === 'wechat' && channel.authMode !== 'official_api'
                            ? '本机档案 · 未连接'
                            : channel.lastSyncedAt
                              ? '有同步记录 · 当前未验证'
                              : '本机档案 · 未验证'}{' '}
                          · 粉丝 {channel.followers?.toLocaleString('zh-CN') ?? '—'}
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      {deleteTarget === null ? null : (
        <Modal
          title="删除账号"
          onClose={() => {
            if (!saving) setDeleteTarget(null);
          }}
          footer={
            <>
              <Button variant="ghost" disabled={saving} onClick={() => setDeleteTarget(null)}>
                取消
              </Button>
              <Button variant="danger" disabled={saving || linked || linksUnknown} onClick={() => void confirmDelete()}>
                {busy === 'delete' ? '删除中…' : '确认删除'}
              </Button>
            </>
          }
        >
          <div className="text-sm" data-testid="account-delete-summary">
            {linked ? (
              <>「{deleteTarget.name}」仍关联 {linkedProjects.length} 个项目、{linkedChannels.length} 个渠道。
                {linkedProjects.length > 0 && <>包括「{linkedProjects[0]?.title}」。</>}
                请先核对并解除关联，当前不会删除。</>
            ) : linksUnknown ? (
              <>尚未确认「{deleteTarget.name}」的关联资料，暂不能删除。
                <Button variant="secondary" size="sm" disabled={saving} onClick={() => {
                  setRevision((v) => v + 1);
                  void refreshProjects().catch((reason) => toast.notify(errorMessage(reason), 'error'));
                }}>重新检查</Button>
              </>
            ) : (
              <>将删除账号「{deleteTarget.name}」的人设资料。{dirty ? '未保存的修改也会丢失。' : ''}此操作无法撤销。</>
            )}
            {error && <div role="alert">{error}</div>}
          </div>
        </Modal>
      )}
    </div>
  );
}
