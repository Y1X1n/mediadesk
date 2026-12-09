import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import type { AccountDto, AccountMode, ChannelAccountDto } from '../../../shared/types';
import { CHANNEL_PLATFORM_LABELS, MODE_LABELS, formatDateTime } from '../../../shared/types';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { Icon } from '../components/Icons';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';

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
    .split(/[\n,，]+/)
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

export function AccountsPage(): ReactNode {
  const { accounts, refreshAccounts, refreshProjects, setPage } = useApp();
  const toast = useToast();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<AccountForm>(BLANK_FORM);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AccountDto | null>(null);
  const [channels, setChannels] = useState<ChannelAccountDto[]>([]);

  useEffect(() => {
    void (async () => {
      try {
        setChannels(await unwrap(window.mediadesk.analytics.listChannels()));
      } catch {
        setChannels([]);
      }
    })();
  }, [selectedId, accounts]);

  useEffect(() => {
    if (selectedId === null && accounts.length > 0) {
      const first = accounts[0];
      if (first !== undefined) {
        setSelectedId(first.id);
        setForm(formFromAccount(first));
      }
    }
  }, [accounts, selectedId]);

  const selectAccount = (account: AccountDto): void => {
    setSelectedId(account.id);
    setForm(formFromAccount(account));
  };

  const startNew = (): void => {
    setSelectedId(null);
    setForm(BLANK_FORM);
  };

  const save = async (): Promise<void> => {
    if (form.name.trim().length === 0) {
      toast.notify('请填写账号名称。', 'error');
      return;
    }
    setSaving(true);
    const payload = {
      name: form.name.trim(),
      mode: form.mode,
      roleDesc: form.roleDesc,
      audience: form.audience,
      toneStyle: form.toneStyle,
      catchphrases: splitLines(form.catchphrasesText),
      tabooWords: splitLines(form.tabooWordsText),
      learnedNotes: form.learnedNotes,
    };
    try {
      const account =
        selectedId === null
          ? await unwrap(window.mediadesk.accounts.create(payload))
          : await unwrap(window.mediadesk.accounts.update(selectedId, payload));
      await refreshAccounts();
      await refreshProjects();
      setSelectedId(account.id);
      setForm(formFromAccount(account));
      toast.notify(
        selectedId === null ? `已创建账号「${account.name}」。` : '账号已保存。',
        'success',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async (): Promise<void> => {
    if (deleteTarget === null) {
      return;
    }
    try {
      await unwrap(window.mediadesk.accounts.delete(deleteTarget.id));
      setDeleteTarget(null);
      setSelectedId(null);
      setForm(BLANK_FORM);
      await refreshAccounts();
      await refreshProjects();
      toast.notify('账号已删除。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const selected = accounts.find((account) => account.id === selectedId) ?? null;
  const linkedChannels = channels.filter((channel) => channel.accountId === selectedId);

  return (
    <div
      data-testid="page-accounts"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <PageHeader
        title="账号与人设"
        subtitle="账号人设是可选增强项，不填也不影响写稿"
        actions={
          <Button variant="primary" size="sm" data-testid="new-account" onClick={startNew}>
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
          {accounts.length === 0 ? (
            <div className="empty-state" style={{ padding: '32px 16px' }}>
              <div className="empty-state-title">还没有账号</div>
              <div className="empty-state-desc">
                新建账号后，人设与语料会自动同步到 accounts/&lt;slug&gt;/profile.md。
              </div>
            </div>
          ) : (
            accounts.map((account) => (
              <button
                key={account.id}
                type="button"
                className={`account-item${account.id === selectedId ? ' is-active' : ''}`}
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
          <div className="account-editor-form">
            <div className="row-between">
              <div>
                <div className="page-title" style={{ fontSize: 16 }}>
                  {selectedId === null ? '新建账号' : `编辑：${selected?.name ?? form.name}`}
                </div>
                <div className="text-xs muted" style={{ marginTop: 3 }}>
                  {selected === null
                    ? '保存后自动创建账号目录与 profile.md'
                    : `标识：${selected.slug} · 保存后同步 accounts/${selected.slug}/profile.md`}
                </div>
              </div>
              {selected === null ? null : (
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => {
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

            <div className="row">
              <Button
                variant="primary"
                data-testid="save-account"
                disabled={saving}
                onClick={() => void save()}
              >
                {saving ? '保存中…' : '保存账号'}
              </Button>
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
                  onClick={() => setPage('selfmedia')}
                >
                  去绑定渠道
                </Button>
              </div>
              {linkedChannels.length === 0 ? (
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
                          {channel.authMode === 'oauth'
                            ? 'OAuth 已授权'
                            : channel.authMode === 'official_api'
                              ? '官方已连接'
                              : channel.authMode === 'public_profile'
                                ? '主页已同步'
                                : '已绑定'}{' '}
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
            setDeleteTarget(null);
          }}
          footer={
            <>
              <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
                取消
              </Button>
              <Button variant="danger" onClick={() => void confirmDelete()}>
                确认删除
              </Button>
            </>
          }
        >
          <div className="text-sm">
            将删除账号「{deleteTarget.name}」及其 profile.md 与私有语料目录。关联项目不会被删除。
          </div>
        </Modal>
      )}
    </div>
  );
}
