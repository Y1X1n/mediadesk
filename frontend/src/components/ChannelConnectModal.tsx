import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChannelAccountDto, WechatInfoDto } from '../shared/types';
import { CHANNEL_PLATFORM_LABELS } from '../shared/types';
import { useApp } from '../state/AppContext';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';

export interface ChannelConnectModalProps {
  platform: string;
  existing?: ChannelAccountDto | null;
  onClose: () => void;
  onSaved: () => void;
}

type ConnectTab = 'scan' | 'oauth' | 'official' | 'manual';

const notes: Record<string, string> = {
  youtube: '用 Channel ID 建档后，可在账号数据页通过已配置的 YouTube Data API Key 同步。',
  bilibili: '可用数字 UID 或空间链接读取公开资料。仅点保存不会访问平台。',
  douyin: '读取主页需要已配置的合规解析服务，也可以仅手动填写。',
  xiaohongshu: '读取主页需要已配置的合规解析服务，也可以仅手动填写。',
  wechat: '仅保存在本机，不会验证或更改共用的公众号配置。',
};

function numberOrNull(value: string): number | null {
  const trimmed = value.trim();
  return /^\d+$/.test(trimmed) && Number.isSafeInteger(Number(trimmed)) ? Number(trimmed) : null;
}

export function ChannelConnectModal({
  platform,
  existing = null,
  onClose,
  onSaved,
}: ChannelConnectModalProps): ReactNode {
  const { accounts } = useApp();
  const toast = useToast();
  const supportsScan = ['douyin', 'channels', 'xiaohongshu', 'bilibili', 'youtube', 'x'].includes(platform);
  const canReadProfile = ['bilibili', 'douyin', 'xiaohongshu'].includes(platform);
  const isWechat = platform === 'wechat';
  const boundIdentity = isWechat && existing?.platformUid?.startsWith('wxapp:');
  const initialTab: ConnectTab =
    isWechat ? 'official' :
    supportsScan && (!existing || existing.authMode === 'portal_manual') ? 'scan' : 'manual';
  const [tab, setTab] = useState<ConnectTab>(initialTab);
  const [handleName, setHandleName] = useState(existing?.handleName ?? '');
  const [platformUid, setPlatformUid] = useState(boundIdentity ? '' : existing?.platformUid ?? '');
  const [profileUrl, setProfileUrl] = useState(existing?.profileUrl ?? '');
  const [avatarUrl, setAvatarUrl] = useState(existing?.avatarUrl ?? '');
  const [followers, setFollowers] = useState(existing?.followers?.toString() ?? '');
  const [totalReads, setTotalReads] = useState(existing?.totalReads?.toString() ?? '');
  const [totalPlays, setTotalPlays] = useState(existing?.totalPlays?.toString() ?? '');
  const [accountId, setAccountId] = useState(existing?.accountId ?? '');
  const [wechatAppId, setWechatAppId] = useState('');
  const [wechatAppSecret, setWechatAppSecret] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [scanAccount, setScanAccount] = useState(existing);
  const [otherWechat, setOtherWechat] = useState(false);
  const [replaceConfig, setReplaceConfig] = useState(false);
  const [localConfig, setLocalConfig] = useState<WechatInfoDto | null>(null);
  const [localHint, setLocalHint] = useState('');
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState('');
  const generation = useRef(0);
  const warningRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (notice) warningRef.current?.scrollIntoView({ block: 'nearest' });
  }, [notice]);
  const blocked = busy !== null;
  const needsConfirmation = Boolean(localConfig?.appIdConfigured && wechatAppSecret.trim());

  const checkLocal = useCallback(async (): Promise<void> => {
    const request = ++generation.current;
    setChecking(true);
    setLocalHint('');
    setReplaceConfig(false);
    try {
      if (isWechat) {
        const info = await unwrap(window.mediadesk.publish.wechatInfo());
        if (request !== generation.current) return;
        setLocalConfig(info);
        setLocalHint(info.appIdConfigured
          ? `本机 ${info.appIdMasked} · ${info.secretConfigured ? '配置完整' : '缺少 AppSecret'}，不代表仍能连接。`
          : '本机尚未配置公众号。');
      } else {
        const status = await unwrap(window.mediadesk.portal.sessionStatus());
        if (request !== generation.current) return;
        setLocalHint(status[platform]
          ? '检测到本平台的本机会话痕迹，无法确认账号或登录有效性。'
          : '未检测到本平台的本机会话。请在官方窗口确认登录状态。');
      }
    } catch {
      if (request !== generation.current) return;
      setLocalConfig(null);
      setLocalHint('本机状态读取失败，请重新检查。');
    } finally {
      if (request === generation.current) setChecking(false);
    }
  }, [isWechat, platform]);

  useEffect(() => {
    if (tab === 'scan' || tab === 'official') void checkLocal();
    return () => { generation.current++ };
  }, [tab, checkLocal]);

  const selectTab = (next: ConnectTab): void => {
    if (blocked || next === tab) return;
    setNotice('');
    setWechatAppSecret('');
    setReplaceConfig(false);
    if (otherWechat) {
      setHandleName(existing?.handleName ?? '');
      setAccountId(existing?.accountId ?? '');
      setOtherWechat(false);
      setWechatAppId('');
    }
    setTab(next);
  };

  const selectPersona = (value: string): void => {
    setAccountId(value);
    const persona = accounts.find((account) => account.id === value);
    if (persona !== undefined && handleName.trim().length === 0) {
      setHandleName(persona.name);
    }
  };

  const readProfile = async (): Promise<void> => {
    if (blocked || !canReadProfile) return;
    const uid = platformUid.trim();
    const link = profileUrl.trim() || (/^https?:\/\//i.test(uid) ? uid : '');
    if (!link && (platform !== 'bilibili' || !uid)) {
      setNotice(platform === 'bilibili' ? '请填写 B站数字 UID 或空间链接。' : '请填写完整的主页链接。');
      return;
    }
    setNotice('');
    setBusy('read');
    const request = ++generation.current;
    try {
      const profile = await unwrap(window.mediadesk.analytics.inspectProfile({
        platform, platformUid: uid, profileUrl: link,
      }));
      if (request !== generation.current) return;
      if (profile.platform !== platform || !profile.handleName?.trim()) {
        setNotice('读取结果与当前平台不符或缺少昵称，未覆盖原资料。');
        return;
      }
      setHandleName(profile.handleName);
      setPlatformUid(profile.platformUid);
      setProfileUrl(link);
      setAvatarUrl(profile.avatarUrl ?? '');
      if (profile.followers != null) setFollowers(String(profile.followers));
      if (profile.totalReads != null) setTotalReads(String(profile.totalReads));
      if (profile.totalPlays != null) setTotalPlays(String(profile.totalPlays));
      toast.notify('主页已读取，尚未保存。请确认账号与数据。', 'info');
    } catch (error) {
      if (request === generation.current) setNotice(errorMessage(error));
    } finally {
      if (request === generation.current) setBusy(null);
    }
  };

  const saveManual = async (): Promise<void> => {
    if (blocked) return;
    if (scanAccount?.authMode === 'douyin_open') {
      setNotice('开放平台账号不支持手动修改归属。');
      return;
    }
    if (!handleName.trim()) {
      setNotice('请填写账号名称。');
      return;
    }
    if ([followers, totalReads, totalPlays].some((v) => v.trim() && numberOrNull(v) === null)) {
      setNotice('粉丝、阅读和播放请填写非负整数，未知请留空。');
      return;
    }
    setBusy('manual');
    setNotice('');
    try {
      await unwrap(window.mediadesk.analytics.upsertChannel({
        ...(scanAccount ? { id: scanAccount.id } : {}),
        platform,
        handleName: handleName.trim(),
        accountId: accountId || null,
        ...(boundIdentity ? {} : { platformUid: platformUid.trim() || null }),
        profileUrl: profileUrl.trim() || null,
        ...(avatarUrl.trim() ? { avatarUrl: avatarUrl.trim() } : {}),
        ...(followers.trim() ? { followers: numberOrNull(followers) } : {}),
        ...(totalReads.trim() ? { totalReads: numberOrNull(totalReads) } : {}),
        ...(totalPlays.trim() ? { totalPlays: numberOrNull(totalPlays) } : {}),
        authMode: scanAccount?.authMode ?? 'manual',
      }));
      onSaved();
      onClose();
      toast.notify('渠道档案已保存在本机，本次未验证平台连接。', 'success');
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const saveWechat = async (): Promise<void> => {
    if (blocked || !localConfig || checking) return;
    if (!handleName.trim() || !wechatAppId.trim() || (!wechatAppSecret.trim() && !localConfig.secretConfigured)) {
      setNotice('请补齐公众号名称、AppID 和首次配置所需的 AppSecret。');
      return;
    }
    if (needsConfirmation && !replaceConfig) {
      setNotice('请先确认是否替换本机共用的公众号配置。');
      return;
    }
    setNotice('');
    setBusy('wechat');
    try {
      const result = await unwrap(window.mediadesk.analytics.connectWechat({
        ...(!otherWechat && existing ? { id: existing.id } : {}),
        handleName: handleName.trim(), accountId: accountId || null,
        appId: wechatAppId.trim(), appSecret: wechatAppSecret.trim(), replaceConfig,
      }));
      onSaved();
      onClose();
      toast.notify(`${result.account.handleName} 已验证 · ${result.snapshot.statDate} 累计粉丝 ${result.snapshot.followers?.toLocaleString('zh-CN')}。配置已存本机。`, 'success');
    } catch (error) {
      setNotice(`未确认连接：${errorMessage(error)}`);
      setReplaceConfig(false);
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async (): Promise<void> => {
    if (!existing || blocked || !window.confirm(
      `停止「${existing.handleName}」的官方同步？档案和历史将保留，发布页共用凭据不会删除，也不会撤销平台授权。`,
    )) return;
    setNotice('');
    setBusy('disconnect');
    try {
      await unwrap(window.mediadesk.analytics.upsertChannel({
        id: existing.id, platform, handleName: existing.handleName, authMode: 'manual',
      }));
      onSaved();
      onClose();
      toast.notify('此渠道已断开官方同步，保留本机档案和共用发布配置。', 'success');
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const openScan = async (): Promise<void> => {
    if (blocked) return;
    setBusy('scan');
    setNotice('');
    let target = scanAccount;
    try {
      if (!target) {
        const channels = await unwrap(window.mediadesk.analytics.listChannels());
        const names = new Set(channels.filter((c) => c.platform === platform).map((c) => c.handleName));
        const prefix = CHANNEL_PLATFORM_LABELS[platform] + '账号';
        let index = 1;
        while (names.has(prefix + index)) index++;
        target = await unwrap(window.mediadesk.analytics.upsertChannel({
          platform, handleName: handleName.trim() || prefix + index, authMode: 'portal_manual', accountId: accountId || null,
        }));
        setScanAccount(target);
        setHandleName(target.handleName);
        onSaved();
      }
      if (target.authMode === 'douyin_open') {
        setNotice('已授权的抖音账号请在情报中心同步。');
        return;
      }
      await unwrap(window.mediadesk.portal.collect(target.id, false, 'open'));
      toast.notify('请在官方窗口登录并核对账号。本机尚未验证登录结果。', 'info');
      onClose();
    } catch (error) {
      setNotice(`${target ? '本机已有档案「' + target.handleName + '」，重试不会重复创建。' : ''}未确认登录：${errorMessage(error)}`);
    } finally {
      setBusy(null);
    }
  };

  const tabs: Array<{ id: ConnectTab; label: string }> = [
    ...(supportsScan ? [{ id: 'scan' as const, label: '平台登录' }] : []),
    ...(isWechat ? [{ id: 'official' as const, label: '公众号验证' }] : []),
    { id: 'manual', label: canReadProfile ? '主页 / 手动建档' : '手动建档' },
    ...(supportsScan ? [{ id: 'oauth' as const, label: '授权说明' }] : []),
  ];
  const requestClose = (): void => {
    if (!blocked || busy === 'read') {
      generation.current++;
      onClose();
    }
  };

  return (
    <Modal
      title={`连接${CHANNEL_PLATFORM_LABELS[platform] ?? platform}`}
      onClose={requestClose}
      footer={
        <>
          <Button variant="ghost" disabled={blocked && busy !== 'read'} onClick={requestClose}>
            取消
          </Button>
          {tab === 'scan' ? (
            <Button variant="primary" data-testid="channel-scan-open" disabled={blocked} onClick={() => void openScan()}>
              {busy === 'scan' ? '打开中…' : scanAccount ? '打开官方窗口' : '建档并打开登录窗口'}
            </Button>
          ) : tab === 'manual' ? (
            <Button variant="primary" data-testid="channel-connect-save" disabled={blocked} onClick={() => void saveManual()}>
              {busy === 'manual' ? '保存中…' : '保存本机档案'}
            </Button>
          ) : tab === 'official' ? (
            <Button variant="primary" data-testid="channel-wechat-save" disabled={blocked || checking || !localConfig} onClick={() => void saveWechat()}>
              {busy === 'wechat' ? '验证中…' : '验证并同步'}
            </Button>
          ) : (
            <Button variant="primary" onClick={() => selectTab('manual')}>改用手动建档</Button>
          )}
        </>
      }
    >
      <fieldset disabled={blocked} data-testid="channel-connect-modal" data-platform={platform}
        style={{ border: 0, minWidth: 0, margin: 0, padding: 0 }} aria-busy={blocked}>
        <div className="discover-tabs" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
          {tabs.map((entry) => (
            <button key={entry.id} type="button" className={`chip${tab === entry.id ? ' is-on' : ''}`}
              aria-pressed={tab === entry.id} data-testid={`channel-tab-${entry.id}`} onClick={() => selectTab(entry.id)}>
              {entry.label}
            </button>
          ))}
        </div>
        <div className="provider-meta" style={{ marginBottom: 12, whiteSpace: 'normal' }}>
          {tab === 'scan'
            ? '先在本机建档，再打开平台登录窗口。登录由你完成，打开窗口不代表已授权。'
            : tab === 'oauth'
              ? '当前版本尚未接入渠道 OAuth，无需提供 Client ID 或 Client Secret。可以在平台官方窗口登录，或仅手动建档。'
              : tab === 'official'
                ? '将向公众号接口核验累计粉丝。验证通过后才保存本机配置，发布页也会使用这一套凭据。'
                : notes[platform] ?? '仅创建本机档案，不会登录或同步平台数据。'}
        </div>
        {tab === 'official' || tab === 'scan' ? (
          <div className="field" style={{ marginBottom: 12 }}>
            <div className="field-hint" data-testid="channel-local-status" role="status">
              {checking ? '正在读取本机状态…' : localHint}
            </div>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <Button variant="secondary" size="sm" data-testid="channel-local-check" disabled={checking} onClick={() => void checkLocal()}>
                检查本机状态
              </Button>
              {isWechat && existing ? (
                <Button variant="ghost" size="sm" data-testid="channel-wechat-switch" onClick={() => {
                  setOtherWechat(!otherWechat);
                  setAccountId(otherWechat ? existing.accountId ?? '' : '');
                  setHandleName(otherWechat ? existing.handleName : '');
                  setWechatAppId('');
                  setWechatAppSecret('');
                  setReplaceConfig(false);
                  setNotice('');
                }}>
                  {otherWechat ? '返回当前档案' : '连接另一公众号'}
                </Button>
              ) : null}
              {isWechat && !otherWechat && existing?.authMode === 'official_api' ? (
                <Button variant="ghost" size="sm" data-testid="channel-wechat-disconnect" onClick={() => void disconnect()}>断开此渠道同步</Button>
              ) : null}
            </div>
            {isWechat && existing ? (
              <div className="field-hint">
                {otherWechat ? '按新 AppID 匹配或新建档案，不改当前账号的历史。'
                  : existing.authMode !== 'official_api' ? '当前档案未连接，验证通过后可恢复同步。'
                  : existing.lastSyncedAt ? '曾同步过此账号，当前访问需重新验证。' : '历史档案未验证，请核对账号后再连接。'}
              </div>
            ) : null}
          </div>
        ) : null}

        {tab !== 'oauth' && !(tab === 'scan' && scanAccount) ? (
          <div className="field" style={{ marginBottom: 12 }}>
            <label htmlFor="channel-field-persona" className="field-label">关联写作人设（可选）</label>
            <select
              id="channel-field-persona"
              className="select"
              data-testid="channel-connect-persona"
              value={accountId}
              onChange={(event) => selectPersona(event.target.value)}
            >
              <option value="">不关联</option>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                </option>
              ))}
            </select>
            <div className="field-hint">
              选择后可将「账号与人设」与渠道账号打通，写稿时自动使用对应人设。
            </div>
          </div>
        ) : null}

        {tab === 'official' && platform === 'wechat' ? (
          <>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="channel-field-wechat-name" className="field-label">公众号名称</label>
                <input
                  id="channel-field-wechat-name"
                  className="input"
                  data-testid="channel-wechat-name"
                  value={handleName}
                  placeholder="用于渠道卡片展示"
                  onChange={(event) => setHandleName(event.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="channel-field-wechat-id" className="field-label">AppID</label>
                <input
                  id="channel-field-wechat-id"
                  className="input"
                  data-testid="channel-wechat-appid"
                  value={wechatAppId}
                  placeholder="请输入完整 AppID" autoComplete="off"
                  onChange={(event) => { setWechatAppId(event.target.value); setReplaceConfig(false); }}
                />
              </div>
            </div>
            <div className="field" style={{ margin: '12px 0 8px' }}>
              <label htmlFor="channel-field-wechat-secret" className="field-label">AppSecret（保存到本机）</label>
              <input
                id="channel-field-wechat-secret"
                className="input"
                type="password"
                data-testid="channel-wechat-secret"
                value={wechatAppSecret}
                placeholder="仅相同 AppID 可留空复用" autoComplete="new-password"
                onChange={(event) => { setWechatAppSecret(event.target.value); setReplaceConfig(false); }}
              />
            </div>
            {needsConfirmation ? (
              <label className="field-hint">
                <input type="checkbox" data-testid="channel-wechat-replace" checked={replaceConfig} onChange={(event) => setReplaceConfig(event.target.checked)} />
                确认验证后替换本机发布配置。其他公众号需重新连接，历史不会合并。
              </label>
            ) : null}
          </>
        ) : null}

        {tab === 'manual' ? (
          <>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="channel-field-name" className="field-label">账号名称</label>
                <input
                  id="channel-field-name"
                  className="input"
                  data-testid="channel-connect-handle"
                  value={handleName}
                  placeholder="平台昵称"
                  onChange={(event) => setHandleName(event.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="channel-field-uid" className="field-label">平台 UID / 主页链接</label>
                <div className="provider-key-row">
                  <input
                    id="channel-field-uid"
                    className="input"
                    disabled={Boolean(boundIdentity)} value={platformUid}
                    placeholder={boundIdentity ? '已固定公众号身份' : '平台 UID 或主页链接'}
                    onChange={(event) => setPlatformUid(event.target.value)}
                  />
                  {canReadProfile ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="channel-public-read"
                      disabled={busy === 'read'}
                      onClick={() => void readProfile()}
                    >
                      {busy === 'read' ? '读取中…' : '读取主页'}
                    </Button>
                  ) : null}
                </div>
              </div>
            </div>
            <div className="field">
              <label htmlFor="channel-field-profile" className="field-label">主页链接（可选）</label>
              <input
                id="channel-field-profile"
                className="input"
                value={profileUrl}
                placeholder={
                  platform === 'bilibili' ? 'https://space.bilibili.com/<mid>' : 'https://...'
                }
                onChange={(event) => setProfileUrl(event.target.value)}
              />
            </div>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="channel-field-followers" className="field-label">粉丝数（未知留空）</label>
                <input
                  id="channel-field-followers"
                  className="input"
                  inputMode="numeric"
                  data-testid="channel-connect-followers"
                  value={followers}
                  onChange={(event) => setFollowers(event.target.value)}
                />
              </div>
              <div className="field">
                <span className="field-label">总阅读 / 总播放（未知留空）</span>
                <div className="row">
                  <input
                    className="input"
                    inputMode="numeric"
                    aria-label="总阅读（未知留空）" placeholder="阅读"
                    value={totalReads}
                    onChange={(event) => setTotalReads(event.target.value)}
                  />
                  <input
                    className="input"
                    inputMode="numeric"
                    aria-label="总播放（未知留空）" placeholder="播放"
                    value={totalPlays}
                    onChange={(event) => setTotalPlays(event.target.value)}
                  />
                </div>
              </div>
            </div>
          </>
        ) : null}
        {notice && <div ref={warningRef} className="workflow-note is-warning" role="alert" data-testid="channel-notice" style={{ marginTop: 12, overflowWrap: 'anywhere' }}>{notice}</div>}
      </fieldset>
    </Modal>
  );
}
