import type { ReactNode } from 'react';
import { useState } from 'react';
import type { ChannelAccountDto } from '../shared/types';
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

export interface PlatformConnectMeta {
  tagline: string;
  oauth: boolean;
  official: boolean;
  canReadProfile: boolean;
  honestNote: string;
}

export const PLATFORM_CONNECT_META: Readonly<Record<string, PlatformConnectMeta>> = {
  youtube: {
    tagline: '支持 Google OAuth 2.0 一键授权',
    oauth: true,
    official: false,
    canReadProfile: false,
    honestNote: 'OAuth 授权后可自动同步频道名、头像、订阅粉丝与总播放。',
  },
  x: {
    tagline: '支持 X OAuth 2.0 一键授权',
    oauth: true,
    official: false,
    canReadProfile: false,
    honestNote: 'OAuth 授权后可自动同步 @用户名、UID、头像与真实粉丝数。',
  },
  douyin: {
    tagline: '支持抖音开放平台标准 OAuth 2.0',
    oauth: true,
    official: false,
    canReadProfile: true,
    honestNote:
      '已申请开放平台 client_key/client_secret 的团队可一键授权；未配置解析服务时请手动建档，绝不伪造粉丝数。',
  },
  bilibili: {
    tagline: '免 OAuth 公开主页同步 / B站开放平台 OAuth',
    oauth: true,
    official: false,
    canReadProfile: true,
    honestNote: '填数字 UID 或主页链接即可免登录读取真实昵称、头像、粉丝与获赞。',
  },
  wechat: {
    tagline: '公众号 AppID / AppSecret 一键连通',
    oauth: false,
    official: true,
    canReadProfile: false,
    honestNote: '使用公众号官方接口校验并同步总粉丝数；AppSecret 经 safeStorage 加密保存。',
  },
  xiaohongshu: {
    tagline: '主页链接 / 手动建档',
    oauth: false,
    official: false,
    canReadProfile: true,
    honestNote:
      '小红书官方未向个人桌面开放 OAuth 读数接口，支持主页链接解析（需配置解析服务）或手动建档。',
  },
  channels: {
    tagline: '手动建档 / CSV 导入',
    oauth: false,
    official: false,
    canReadProfile: false,
    honestNote:
      '视频号官方未向个人桌面开放 OAuth 读数接口，支持手动建档、CSV/Excel 导入与官方后台联动。',
  },
};

function numberOrNull(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : null;
}

export function ChannelConnectModal({
  platform,
  existing = null,
  onClose,
  onSaved,
}: ChannelConnectModalProps): ReactNode {
  const { accounts } = useApp();
  const toast = useToast();
  const meta = PLATFORM_CONNECT_META[platform] ?? {
    tagline: '手动建档',
    oauth: false,
    official: false,
    canReadProfile: false,
    honestNote: '记录渠道档案后可通过 CSV/Excel 导入真实数据。',
  };
  const supportsScan =
    platform === 'douyin' ||
    platform === 'channels' ||
    platform === 'xiaohongshu' ||
    platform === 'bilibili' ||
    platform === 'youtube' ||
    platform === 'x';
  const initialTab: ConnectTab =
    supportsScan && (!existing || existing.authMode === 'portal_manual') ? 'scan' :
    existing !== null
      ? existing.authMode === 'oauth'
        ? 'oauth'
        : existing.authMode === 'official_api'
          ? 'official'
          : 'manual'
      : meta.oauth
        ? 'oauth'
        : meta.official
          ? 'official'
          : 'manual';
  const [tab, setTab] = useState<ConnectTab>(initialTab);
  const [handleName, setHandleName] = useState(existing?.handleName ?? '');
  const [platformUid, setPlatformUid] = useState(existing?.platformUid ?? '');
  const [profileUrl, setProfileUrl] = useState(existing?.profileUrl ?? '');
  const [avatarUrl, setAvatarUrl] = useState(existing?.avatarUrl ?? '');
  const [followers, setFollowers] = useState(existing?.followers?.toString() ?? '');
  const [totalReads, setTotalReads] = useState(existing?.totalReads?.toString() ?? '');
  const [totalPlays, setTotalPlays] = useState(existing?.totalPlays?.toString() ?? '');
  const [accountId, setAccountId] = useState(existing?.accountId ?? '');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [wechatAppId, setWechatAppId] = useState('');
  const [wechatAppSecret, setWechatAppSecret] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const selectPersona = (value: string): void => {
    setAccountId(value);
    const persona = accounts.find((account) => account.id === value);
    if (persona !== undefined && handleName.trim().length === 0) {
      setHandleName(persona.name);
    }
  };

  const readProfile = async (): Promise<void> => {
    if (platform !== 'bilibili' && platform !== 'douyin' && platform !== 'xiaohongshu') {
      return;
    }
    setBusy('read');
    try {
      const profile = await unwrap(
        window.mediadesk.analytics.inspectProfile({
          platform,
          ...(platformUid.trim().length === 0 ? {} : { platformUid: platformUid.trim() }),
          ...(profileUrl.trim().length === 0 ? {} : { profileUrl: profileUrl.trim() }),
        }),
      );
      setHandleName(profile.handleName);
      setPlatformUid(profile.platformUid);
      setAvatarUrl(profile.avatarUrl ?? '');
      setFollowers(profile.followers?.toString() ?? '');
      setTotalReads(profile.totalReads?.toString() ?? '');
      setTotalPlays(profile.totalPlays?.toString() ?? '');
      toast.notify('主页信息已读取，请确认后保存。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const saveManual = async (): Promise<void> => {
    if (handleName.trim().length === 0) {
      toast.notify('请填写账号名称。', 'error');
      return;
    }
    setBusy('manual');
    try {
      const saved = await unwrap(
        window.mediadesk.analytics.upsertChannel({
          ...(existing === null ? {} : { id: existing.id }),
          platform,
          handleName: handleName.trim(),
          accountId: accountId.length === 0 ? null : accountId,
          ...(platformUid.trim().length === 0 ? {} : { platformUid: platformUid.trim() }),
          ...(profileUrl.trim().length === 0 ? {} : { profileUrl: profileUrl.trim() }),
          ...(avatarUrl.trim().length === 0 ? {} : { avatarUrl: avatarUrl.trim() }),
          ...(followers.trim().length === 0 ? {} : { followers: numberOrNull(followers) }),
          ...(totalReads.trim().length === 0 ? {} : { totalReads: numberOrNull(totalReads) }),
          ...(totalPlays.trim().length === 0 ? {} : { totalPlays: numberOrNull(totalPlays) }),
          authMode:
            existing?.authMode === 'oauth' ||
            existing?.authMode === 'official_api' ||
            existing?.authMode === 'public_profile'
              ? existing.authMode
              : 'manual',
        }),
      );
      if (
        platform === 'bilibili' &&
        (platformUid.trim().length > 0 || profileUrl.trim().length > 0)
      ) {
        try {
          await unwrap(window.mediadesk.analytics.syncOfficial(saved.id));
          toast.notify('B站主页已同步真实昵称、粉丝与获赞。', 'success');
        } catch (error) {
          toast.notify(`档案已保存，但主页同步失败：${errorMessage(error)}`, 'error');
        }
      }
      onSaved();
      onClose();
      toast.notify('渠道账号已保存。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const saveWechat = async (): Promise<void> => {
    if (handleName.trim().length === 0) {
      toast.notify('请填写公众号名称。', 'error');
      return;
    }
    setBusy('wechat');
    try {
      await unwrap(
        window.mediadesk.publish.saveWechatConfig({
          appId: wechatAppId.trim(),
          appSecret: wechatAppSecret.trim(),
        }),
      );
      const saved = await unwrap(
        window.mediadesk.analytics.upsertChannel({
          ...(existing === null ? {} : { id: existing.id }),
          platform: 'wechat',
          handleName: handleName.trim(),
          accountId: accountId.length === 0 ? null : accountId,
          authMode: 'official_api',
        }),
      );
      await unwrap(window.mediadesk.analytics.syncOfficial(saved.id));
      onSaved();
      onClose();
      toast.notify('公众号已连通并同步官方粉丝数。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const startOAuth = async (): Promise<void> => {
    if (clientId.trim().length === 0) {
      toast.notify('请填写 OAuth Client ID。', 'error');
      return;
    }
    setBusy('oauth');
    try {
      await unwrap(
        window.mediadesk.analytics.oauthConnect({
          platform,
          clientId: clientId.trim(),
          ...(clientSecret.trim().length === 0 ? {} : { clientSecret: clientSecret.trim() }),
          ...(accountId.length === 0 ? {} : { accountId }),
        }),
      );
      onSaved();
      onClose();
      toast.notify('OAuth 授权成功，真实账号数据已同步。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const [scanAccount, setScanAccount] = useState(existing);
  async function openScan() {
    setBusy('scan');
    try {
      let target = scanAccount;
      if (!target) {
        const channels = await unwrap(window.mediadesk.analytics.listChannels());
        const names=new Set(channels.filter(c=>c.platform===platform).map(c=>c.handleName));
        let index=1;
        const prefix=CHANNEL_PLATFORM_LABELS[platform]+'账号';
        while(names.has(prefix+index)) index++;
        target=await unwrap(window.mediadesk.analytics.upsertChannel({platform,handleName:handleName.trim()||prefix+index,authMode:'portal_manual',accountId:accountId||null}));
        setScanAccount(target);
        onSaved();
      }
      await unwrap(window.mediadesk.portal.collect(target.id,false,'open'));
      toast.notify('请在官方页面完成登录，随后从账号数据中采集作品。','info');
      onClose();
    } catch(e){toast.notify(errorMessage(e),'error');} finally {setBusy(null);}
  }
  const tabs: Array<{ id: ConnectTab; label: string }> = [
    ...(supportsScan ? [{id:'scan' as const,label:'扫码登录'}] : []),
    ...(meta.oauth ? [{ id: 'oauth' as const, label: 'OAuth 授权' }] : []),
    ...(meta.official ? [{ id: 'official' as const, label: '公众号直连' }] : []),
    { id: 'manual', label: meta.oauth || meta.official ? '主页链接 / 手动建档' : '手动建档' },
  ];

  return (
    <Modal
      title={`连接${CHANNEL_PLATFORM_LABELS[platform] ?? platform}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          {tab === 'scan' ? <Button variant="primary" disabled={busy === 'scan'} onClick={()=>void openScan()}>{busy==='scan'?'打开中…':'打开官方扫码页'}</Button> : tab === 'manual' ? (
            <Button
              variant="primary"
              data-testid="channel-connect-save"
              disabled={busy === 'manual'}
              onClick={() => void saveManual()}
            >
              {busy === 'manual' ? '保存中…' : existing === null ? '保存并绑定' : '保存修改'}
            </Button>
          ) : tab === 'official' ? (
            <Button
              variant="primary"
              data-testid="channel-wechat-save"
              disabled={busy === 'wechat'}
              onClick={() => void saveWechat()}
            >
              {busy === 'wechat' ? '连通中…' : '一键连通并同步'}
            </Button>
          ) : (
            <Button
              variant="primary"
              data-testid="channel-oauth-start"
              disabled={busy === 'oauth'}
              onClick={() => void startOAuth()}
            >
              {busy === 'oauth' ? '等待浏览器授权…' : 'OAuth 授权登录'}
            </Button>
          )}
        </>
      }
    >
      <div data-testid="channel-connect-modal" data-platform={platform}>
        <div className="discover-tabs" style={{ marginBottom: 12 }}>
          {tabs.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={`chip${tab === entry.id ? ' is-on' : ''}`}
              data-testid={`channel-tab-${entry.id}`}
              onClick={() => setTab(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </div>
        <div className="provider-meta" style={{ marginBottom: 12 }}>
          {tab==='scan' ? <>打开官方后台完成登录（扫码或账号登录）。登录后，同一账号的作品采集窗口会沿用本机登录状态。</> : <>{meta.tagline}
          {'\n'}
          {meta.honestNote}</>}
        </div>

        <div className="field">
          <label className="field-label">关联写作人设（可选）</label>
          <select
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

        {tab === 'oauth' ? (
          <div className="form-grid">
            <div className="field">
              <label className="field-label">OAuth Client ID</label>
              <input
                className="input"
                data-testid="channel-oauth-client-id"
                value={clientId}
                placeholder={
                  platform === 'youtube' ? 'Google Desktop Client ID' : '开放平台 Client ID'
                }
                onChange={(event) => setClientId(event.target.value)}
              />
            </div>
            <div className="field">
              <label className="field-label">Client Secret（可选）</label>
              <input
                className="input"
                type="password"
                value={clientSecret}
                placeholder="公共客户端可留空"
                onChange={(event) => setClientSecret(event.target.value)}
              />
            </div>
          </div>
        ) : null}

        {tab === 'official' && platform === 'wechat' ? (
          <>
            <div className="form-grid">
              <div className="field">
                <label className="field-label">公众号名称</label>
                <input
                  className="input"
                  data-testid="channel-wechat-name"
                  value={handleName}
                  placeholder="用于渠道卡片展示"
                  onChange={(event) => setHandleName(event.target.value)}
                />
              </div>
              <div className="field">
                <label className="field-label">AppID</label>
                <input
                  className="input"
                  data-testid="channel-wechat-appid"
                  value={wechatAppId}
                  placeholder="wx..."
                  onChange={(event) => setWechatAppId(event.target.value)}
                />
              </div>
            </div>
            <div className="field">
              <label className="field-label">AppSecret（safeStorage 加密）</label>
              <input
                className="input"
                type="password"
                data-testid="channel-wechat-secret"
                value={wechatAppSecret}
                placeholder="已配置时留空复用"
                onChange={(event) => setWechatAppSecret(event.target.value)}
              />
            </div>
          </>
        ) : null}

        {tab === 'manual' ? (
          <>
            <div className="form-grid">
              <div className="field">
                <label className="field-label">账号名称</label>
                <input
                  className="input"
                  data-testid="channel-connect-handle"
                  value={handleName}
                  placeholder="平台昵称"
                  onChange={(event) => setHandleName(event.target.value)}
                />
              </div>
              <div className="field">
                <label className="field-label">平台 UID / 主页链接</label>
                <div className="provider-key-row">
                  <input
                    className="input"
                    value={platformUid}
                    placeholder="B站 mid / YouTube Channel ID"
                    onChange={(event) => setPlatformUid(event.target.value)}
                  />
                  {meta.canReadProfile ? (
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
              <label className="field-label">主页链接（可选）</label>
              <input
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
                <label className="field-label">粉丝数（未知留空）</label>
                <input
                  className="input"
                  inputMode="numeric"
                  data-testid="channel-connect-followers"
                  value={followers}
                  onChange={(event) => setFollowers(event.target.value)}
                />
              </div>
              <div className="field">
                <label className="field-label">总阅读 / 总播放（未知留空）</label>
                <div className="row">
                  <input
                    className="input"
                    inputMode="numeric"
                    placeholder="阅读"
                    value={totalReads}
                    onChange={(event) => setTotalReads(event.target.value)}
                  />
                  <input
                    className="input"
                    inputMode="numeric"
                    placeholder="播放"
                    value={totalPlays}
                    onChange={(event) => setTotalPlays(event.target.value)}
                  />
                </div>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </Modal>
  );
}
