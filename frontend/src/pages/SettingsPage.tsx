import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import type {
  AsrInfoDto,
  ConnectionTestDto,
  CustomProviderDto,
  DeepseekToolsInfoDto,
  McpInfoDto,
  MediaToolsStatusDto,
  ModelSelectionDto,
  ModelsConfigDto,
  ProviderCardDto,
  ProviderOAuthEventDto,
  ResolverInfoDto,
  UpdateStatusDto,
  YoutubeInfoDto,
} from '../shared/types';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { Icon } from '../components/Icons';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';

interface TestResult {
  ok: boolean;
  text: string;
}

function parseSelectionValue(value: string): ModelSelectionDto | null {
  if (value.length === 0) {
    return null;
  }
  const separator = value.indexOf(':');
  if (separator <= 0) {
    return null;
  }
  return { provider: value.slice(0, separator), id: value.slice(separator + 1) };
}

function selectionValue(selection: ModelSelectionDto | null): string {
  return selection === null ? '' : `${selection.provider}:${selection.id}`;
}

export function SettingsPage(): ReactNode {
  const { catalog, info, refreshCatalog, refreshInfo, refreshAll } = useApp();
  const toast = useToast();
  const [defaults, setDefaults] = useState<ModelsConfigDto>({
    chat: null,
    utility: null,
    image: null,
  });
  const [keyInputs, setKeyInputs] = useState<Record<string, string>>({});
  const [testResults, setTestResults] = useState<Record<string, TestResult>>({});
  const [testingId, setTestingId] = useState<string | null>(null);
  const [savingDefaults, setSavingDefaults] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ProviderCardDto | null>(null);
  const [showCustom, setShowCustom] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customBaseUrl, setCustomBaseUrl] = useState('');
  const [customModels, setCustomModels] = useState('');
  const [customKey, setCustomKey] = useState('');
  const [savingCustom, setSavingCustom] = useState(false);
  const [deepseekTools, setDeepseekTools] = useState<DeepseekToolsInfoDto | null>(null);
  const [deepseekBaseUrl, setDeepseekBaseUrl] = useState('https://api.deepseek.com');
  const [deepseekEnabled, setDeepseekEnabled] = useState(false);
  const [savingDeepseek, setSavingDeepseek] = useState(false);
  const [asrInfo, setAsrInfo] = useState<AsrInfoDto | null>(null);
  const [asrMode, setAsrMode] = useState<'deepseek' | 'whisper'>('whisper');
  const [asrBaseUrl, setAsrBaseUrl] = useState('https://api.openai.com');
  const [asrModel, setAsrModel] = useState('whisper-1');
  const [asrKey, setAsrKey] = useState('');
  const [savingAsr, setSavingAsr] = useState(false);
  const [mediaStatus, setMediaStatus] = useState<MediaToolsStatusDto | null>(null);
  const [resolverInfo, setResolverInfo] = useState<ResolverInfoDto | null>(null);
  const [resolverProvider, setResolverProvider] = useState<'off' | 'tikhub' | 'custom'>('off');
  const [resolverBaseUrl, setResolverBaseUrl] = useState('https://api.tikhub.io');
  const [resolverItemUrl, setResolverItemUrl] = useState('');
  const [resolverCreatorUrl, setResolverCreatorUrl] = useState('');
  const [resolverToken, setResolverToken] = useState('');
  const [parserTest, setParserTest] = useState<ConnectionTestDto | null>(null);
  const [youtubeInfo, setYoutubeInfo] = useState<YoutubeInfoDto | null>(null);
  const [youtubeKey, setYoutubeKey] = useState('');
  const [youtubeTest, setYoutubeTest] = useState<ConnectionTestDto | null>(null);
  const [ytdlpInput, setYtdlpInput] = useState('');
  const [mcpInfo, setMcpInfo] = useState<McpInfoDto | null>(null);
  const [mcpEnabled, setMcpEnabled] = useState(false);
  const [mcpPort, setMcpPort] = useState('18765');
  const [savingMcp, setSavingMcp] = useState(false);
  const [feishuWebhook, setFeishuWebhook] = useState('');
  const [savingFeishu, setSavingFeishu] = useState(false);
  const [oauthProvider, setOauthProvider] = useState<ProviderCardDto | null>(null);
  const [oauthEvent, setOauthEvent] = useState<ProviderOAuthEventDto | null>(null);
  const [oauthPromptValue, setOauthPromptValue] = useState('');
  const [oauthBusy, setOauthBusy] = useState(false);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatusDto | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        setUpdateStatus(await unwrap(window.mediadesk.settings.updateStatus()));
      } catch {
        setUpdateStatus(null);
      }
    })();
  }, []);

  const checkForUpdate = async (): Promise<void> => {
    setCheckingUpdate(true);
    try {
      const status = await unwrap(window.mediadesk.settings.checkUpdate());
      setUpdateStatus(status);
      toast.notify(
        status.available
          ? `发现新版本 ${status.latestVersion ?? ''}（当前 ${status.currentVersion}）。`
          : `当前已是最新版本（${status.currentVersion}）。`,
        status.available ? 'info' : 'success',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setCheckingUpdate(false);
    }
  };

  useEffect(() => {
    return window.mediadesk.settings.onProviderOAuthEvent((payload) => {
      setOauthEvent(payload);
      setOauthPromptValue('');
    });
  }, []);

  useEffect(() => {
    if (catalog !== null) {
      setDefaults(catalog.defaults);
    }
  }, [catalog]);

  useEffect(() => {
    void (async () => {
      try {
        const info = await unwrap(window.mediadesk.settings.deepseekTools());
        setDeepseekTools(info);
        setDeepseekEnabled(info.enabled);
        setDeepseekBaseUrl(info.baseUrl);
      } catch {
        setDeepseekTools(null);
      }
    })();
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const info = await unwrap(window.mediadesk.settings.asrTools());
        setAsrInfo(info);
        setAsrMode(info.mode);
        setAsrBaseUrl(info.baseUrl);
        setAsrModel(info.model);
      } catch {
        setAsrInfo(null);
      }
      try {
        const status = await unwrap(window.mediadesk.media.toolsStatus());
        setMediaStatus(status);
      } catch {
        setMediaStatus(null);
      }
      try {
        const info = await unwrap(window.mediadesk.settings.resolverInfo());
        setResolverInfo(info);
        setResolverProvider(info.provider);
        setResolverBaseUrl(info.baseUrl);
        setResolverItemUrl(info.itemEndpointUrl);
        setResolverCreatorUrl(info.creatorEndpointUrl);
      } catch {
        setResolverInfo(null);
      }
      try {
        const yt = await unwrap(window.mediadesk.settings.youtubeInfo());
        setYoutubeInfo(yt);
      } catch {
        setYoutubeInfo(null);
      }
      try {
        const mcp = await unwrap(window.mediadesk.settings.mcpInfo());
        setMcpInfo(mcp);
        setMcpEnabled(mcp.enabled);
        setMcpPort(String(mcp.port));
      } catch {
        setMcpInfo(null);
      }
      try {
        const feishu = await unwrap(window.mediadesk.settings.feishuInfo());
        setFeishuWebhook(feishu.webhook);
      } catch {
        setFeishuWebhook('');
      }
    })();
  }, []);

  const providers = catalog?.providers ?? [];
  const customProviders = catalog?.customProviders ?? [];

  const saveKey = async (provider: ProviderCardDto): Promise<void> => {
    const key = (keyInputs[provider.id] ?? '').trim();
    if (key.length === 0) {
      toast.notify('请先粘贴 API Key。', 'error');
      return;
    }
    try {
      const result = await unwrap(
        window.mediadesk.settings.saveKey({ providerId: provider.id, key }),
      );
      setKeyInputs((current) => ({ ...current, [provider.id]: '' }));
      await refreshCatalog();
      toast.notify(`密钥已加密保存：${result.maskedKey}`, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const testProvider = async (provider: ProviderCardDto): Promise<void> => {
    setTestingId(provider.id);
    try {
      const result = await unwrap(
        window.mediadesk.settings.testProvider({ provider: provider.id }),
      );
      setTestResults((current) => ({
        ...current,
        [provider.id]: {
          ok: true,
          text: `连接成功 · ${result.model} · ${result.latencyMs}ms · 回复「${result.sample}」`,
        },
      }));
    } catch (error) {
      setTestResults((current) => ({
        ...current,
        [provider.id]: { ok: false, text: errorMessage(error) },
      }));
    } finally {
      setTestingId(null);
    }
  };

  const confirmDelete = async (): Promise<void> => {
    if (deleteTarget === null) {
      return;
    }
    try {
      if (deleteTarget.kind === 'custom') {
        await unwrap(
          window.mediadesk.settings.saveCustomProviders(
            customProviders.filter((provider) => provider.id !== deleteTarget.id),
          ),
        );
      }
      await unwrap(window.mediadesk.settings.deleteKey(deleteTarget.id));
      await refreshCatalog();
      toast.notify('已删除。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setDeleteTarget(null);
    }
  };

  const saveDefaults = async (): Promise<void> => {
    setSavingDefaults(true);
    try {
      await unwrap(window.mediadesk.settings.saveDefaults(defaults));
      await refreshCatalog();
      toast.notify('默认模型配置已保存。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setSavingDefaults(false);
    }
  };

  const addCustomProvider = async (): Promise<void> => {
    const name = customName.trim();
    const baseUrl = customBaseUrl.trim();
    const modelIds = customModels
      .split(/[\n,，]+/)
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
    if (name.length === 0 || baseUrl.length === 0 || modelIds.length === 0) {
      toast.notify('请填写厂商名称、Base URL 与至少一个模型 ID。', 'error');
      return;
    }
    setSavingCustom(true);
    try {
      const id = `custom-${Date.now().toString(36)}`;
      const next: CustomProviderDto[] = [...customProviders, { id, name, baseUrl, modelIds }];
      await unwrap(window.mediadesk.settings.saveCustomProviders(next));
      const key = customKey.trim();
      if (key.length > 0) {
        await unwrap(window.mediadesk.settings.saveKey({ providerId: id, key }));
      }
      await refreshCatalog();
      setShowCustom(false);
      setCustomName('');
      setCustomBaseUrl('');
      setCustomModels('');
      setCustomKey('');
      toast.notify('自定义端点已添加。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setSavingCustom(false);
    }
  };

  const chatOptions = providers.flatMap((provider) =>
    provider.models.map((modelId) => ({
      value: `${provider.id}:${modelId}`,
      label: `${provider.name} / ${modelId}`,
    })),
  );
  const imageOptions = providers.flatMap((provider) =>
    provider.imageModels.map((modelId) => ({
      value: `${provider.id}:${modelId}`,
      label: `${provider.name} / ${modelId}`,
    })),
  );

  const renderProviderCard = (provider: ProviderCardDto): ReactNode => {
    const result = testResults[provider.id];
    return (
      <div key={provider.id} className="provider-card" data-testid={`provider-card-${provider.id}`}>
        <div className="provider-card-head">
          <div className="row">
            <span className="provider-card-name">{provider.name}</span>
            <span className={`badge${provider.configured ? ' is-success' : ''}`}>
              {provider.authType === 'oauth'
                ? 'OAuth 已授权'
                : provider.configured
                  ? '已连接'
                  : '未配置'}
            </span>
          </div>
          <span className="row">
            {provider.kind === 'custom' ? <span className="badge is-accent">自定义</span> : null}
            {provider.configured ? (
              <button
                type="button"
                className="icon-btn"
                style={{ width: 24, height: 24 }}
                title={provider.kind === 'custom' ? '删除端点与密钥' : '删除密钥'}
                onClick={() => {
                  setDeleteTarget(provider);
                }}
              >
                <Icon name="trash" size={13} />
              </button>
            ) : null}
          </span>
        </div>
        <div className="provider-meta">
          {provider.authType === 'oauth'
            ? 'OAuth 订阅凭据已加密保存'
            : provider.maskedKey.length > 0
              ? `密钥：${provider.maskedKey}`
              : '尚未保存密钥'}
          {provider.baseUrl !== undefined ? `\nBase URL：${provider.baseUrl}` : ''}
          {`\n模型：${provider.models.length} 个对话${provider.imageModels.length > 0 ? ` · ${provider.imageModels.length} 个生图` : ''}`}
        </div>
        <div className="provider-key-row">
          <input
            className="input"
            type="password"
            data-testid={`provider-key-${provider.id}`}
            value={keyInputs[provider.id] ?? ''}
            placeholder={provider.configured ? '输入新 Key 替换' : '粘贴 API Key'}
            onChange={(event) => {
              setKeyInputs((current) => ({ ...current, [provider.id]: event.target.value }));
            }}
          />
          <Button
            variant="secondary"
            size="sm"
            data-testid={`provider-save-key-${provider.id}`}
            onClick={() => void saveKey(provider)}
          >
            保存
          </Button>
        </div>
        {provider.supportsOAuth ? (
          <div className="row">
            <Button
              variant="secondary"
              size="sm"
              data-testid={`provider-oauth-${provider.id}`}
              disabled={oauthBusy && oauthProvider?.id === provider.id}
              onClick={() => {
                if (provider.authType === 'oauth') {
                  void (async () => {
                    try {
                      await unwrap(window.mediadesk.settings.logoutProvider(provider.id));
                      await refreshCatalog();
                      toast.notify('已退出 OAuth 订阅登录。', 'success');
                    } catch (error) {
                      toast.notify(errorMessage(error), 'error');
                    }
                  })();
                  return;
                }
                setOauthProvider(provider);
                setOauthEvent(null);
                setOauthBusy(true);
                void (async () => {
                  try {
                    await unwrap(window.mediadesk.settings.startProviderOAuth(provider.id));
                    await refreshCatalog();
                    setOauthProvider(null);
                    toast.notify(`${provider.name} OAuth 订阅登录成功。`, 'success');
                  } catch (error) {
                    toast.notify(errorMessage(error), 'error');
                    setOauthProvider(null);
                  } finally {
                    setOauthBusy(false);
                  }
                })();
              }}
            >
              {provider.authType === 'oauth' ? '退出 OAuth' : 'OAuth 订阅登录'}
            </Button>
          </div>
        ) : null}
        <div className="row">
          <Button
            variant="ghost"
            size="sm"
            data-testid={`provider-test-${provider.id}`}
            disabled={testingId === provider.id}
            onClick={() => void testProvider(provider)}
          >
            {testingId === provider.id ? '测试中…' : '测试连接'}
          </Button>
        </div>
        {result === undefined ? null : (
          <div
            className={`provider-test-result ${result.ok ? 'test-ok' : 'test-fail'}`}
            data-testid={`provider-test-result-${provider.id}`}
          >
            {result.text}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      data-testid="page-settings"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <PageHeader
        title="设置"
        subtitle="模型、密钥与工作区"
        actions={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setShowCustom(true);
            }}
          >
            <Icon name="plus" size={13} />
            添加自定义端点
          </Button>
        }
      />

      <div className="page-canvas">
        <div className="section-stack">
          {updateStatus?.available ? (
            <section className="card" data-testid="update-available-banner">
              <div className="card-body row" style={{ justifyContent: 'space-between' }}>
                <span className="text-sm">
                  发现新版本 <strong>{updateStatus.latestVersion}</strong>（当前{' '}
                  {updateStatus.currentVersion}）。重新运行安装包内的 install.sh 即可更新（二进制覆盖，
                  数据不动）。
                </span>
                <span className="row">
                  {updateStatus.releaseUrl ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => window.open(updateStatus.releaseUrl ?? '', '_blank')}
                    >
                      打开发布页
                    </Button>
                  ) : null}
                  <Button variant="primary" size="sm" onClick={() => void checkForUpdate()}>
                    再次检查
                  </Button>
                </span>
              </div>
            </section>
          ) : (
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <span className="text-xs muted">
                当前版本 {updateStatus?.currentVersion ?? '—'}
                {updateStatus?.checkedAt ? ` · 上次检查 ${updateStatus.checkedAt.slice(0, 10)}` : ''}
              </span>
              <Button variant="ghost" size="sm" disabled={checkingUpdate} onClick={() => void checkForUpdate()}>
                {checkingUpdate ? '检查中…' : '检查更新'}
              </Button>
            </div>
          )}
          <section className="card">
            <div className="card-header">
              <span className="card-title">厂商与密钥</span>
              <span className="text-xs muted">
                支持 DeepSeek、Gemini、OpenRouter、OpenAI 与任意兼容端点
              </span>
            </div>
            <div className="card-body">
              <div className="provider-grid">
                {providers.map((provider) => renderProviderCard(provider))}
              </div>
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <span className="card-title">默认模型分配</span>
              <Button
                variant="primary"
                size="sm"
                data-testid="save-default-models"
                disabled={savingDefaults}
                onClick={() => void saveDefaults()}
              >
                {savingDefaults ? '保存中…' : '保存配置'}
              </Button>
            </div>
            <div
              className="card-body"
              style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
            >
              <div className="field">
                <label className="field-label" htmlFor="model-chat">
                  主力对话与写稿模型
                </label>
                <select
                  id="model-chat"
                  className="select"
                  data-testid="default-chat-model"
                  value={selectionValue(defaults.chat)}
                  onChange={(event) => {
                    setDefaults({ ...defaults, chat: parseSelectionValue(event.target.value) });
                  }}
                >
                  <option value="">自动使用首个已配置模型</option>
                  {chatOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <div className="field-hint">决定副驾、写稿、拆解与剪辑重排默认使用的模型。</div>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="model-utility">
                  轻量改写 / 去 AI 味模型（可选）
                </label>
                <select
                  id="model-utility"
                  className="select"
                  value={selectionValue(defaults.utility)}
                  onChange={(event) => {
                    setDefaults({ ...defaults, utility: parseSelectionValue(event.target.value) });
                  }}
                >
                  <option value="">跟随主力模型</option>
                  {chatOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="model-image">
                  封面与配图模型（可选）
                </label>
                <select
                  id="model-image"
                  className="select"
                  value={selectionValue(defaults.image)}
                  onChange={(event) => {
                    setDefaults({ ...defaults, image: parseSelectionValue(event.target.value) });
                  }}
                >
                  <option value="">暂未配置</option>
                  {imageOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <div className="field-hint">用于生成封面与配图；未配置时不影响文本创作。</div>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <span className="card-title">内容源与解析服务（可选）</span>
              <span
                className={`badge${resolverInfo?.tokenConfigured === true ? ' is-success' : ''}`}
              >
                {resolverInfo?.tokenConfigured === true ? 'Token 已配置' : 'Token 未配置'}
              </span>
            </div>
            <div
              className="card-body"
              style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
            >
              <div className="form-grid">
                <div className="field">
                  <label className="field-label" htmlFor="resolver-provider">
                    分享链接解析服务
                  </label>
                  <select
                    id="resolver-provider"
                    className="select"
                    data-testid="resolver-provider"
                    value={resolverProvider}
                    onChange={(event) => {
                      const value =
                        event.target.value === 'tikhub'
                          ? 'tikhub'
                          : event.target.value === 'custom'
                            ? 'custom'
                            : 'off';
                      setResolverProvider(value);
                    }}
                  >
                    <option value="off">关闭（仅官方直解 + yt-dlp）</option>
                    <option value="tikhub">TikHub 合规聚合 API</option>
                    <option value="custom">自定义解析端点</option>
                  </select>
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="resolver-base">
                    Base URL
                  </label>
                  <input
                    id="resolver-base"
                    className="input"
                    value={resolverBaseUrl}
                    onChange={(event) => setResolverBaseUrl(event.target.value)}
                  />
                </div>
              </div>
              {resolverProvider === 'custom' ? (
                <div className="form-grid">
                  <div className="field">
                    <label className="field-label">视频解析端点 URL</label>
                    <input
                      className="input"
                      value={resolverItemUrl}
                      onChange={(event) => setResolverItemUrl(event.target.value)}
                      placeholder="https://your-parser/api/item"
                    />
                  </div>
                  <div className="field">
                    <label className="field-label">博主解析端点 URL</label>
                    <input
                      className="input"
                      value={resolverCreatorUrl}
                      onChange={(event) => setResolverCreatorUrl(event.target.value)}
                      placeholder="https://your-parser/api/creator"
                    />
                  </div>
                </div>
              ) : null}
              <div className="provider-key-row">
                <input
                  className="input"
                  type="password"
                  value={resolverToken}
                  placeholder={
                    resolverInfo?.tokenConfigured === true
                      ? '解析 Token 已配置，输入可替换'
                      : '解析服务 Token（safeStorage 加密）'
                  }
                  onChange={(event) => setResolverToken(event.target.value)}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={resolverToken.trim().length === 0}
                  onClick={() => {
                    void (async () => {
                      try {
                        await unwrap(
                          window.mediadesk.settings.saveResolverToken(resolverToken.trim()),
                        );
                        setResolverToken('');
                        setResolverInfo(await unwrap(window.mediadesk.settings.resolverInfo()));
                        toast.notify('解析 Token 已加密保存。', 'success');
                      } catch (error) {
                        toast.notify(errorMessage(error), 'error');
                      }
                    })();
                  }}
                >
                  保存 Token
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  data-testid="resolver-save"
                  onClick={() => {
                    void (async () => {
                      try {
                        const info = await unwrap(
                          window.mediadesk.settings.saveResolver({
                            provider: resolverProvider,
                            baseUrl: resolverBaseUrl,
                            itemEndpointUrl: resolverItemUrl,
                            creatorEndpointUrl: resolverCreatorUrl,
                          }),
                        );
                        setResolverInfo(info);
                        toast.notify('解析服务配置已保存。', 'success');
                      } catch (error) {
                        toast.notify(errorMessage(error), 'error');
                      }
                    })();
                  }}
                >
                  保存配置
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    void (async () => {
                      try {
                        const result = await unwrap(window.mediadesk.settings.testParser());
                        setParserTest(result);
                      } catch (error) {
                        setParserTest({ ok: false, message: errorMessage(error) });
                      }
                    })();
                  }}
                >
                  测试解析
                </Button>
              </div>
              {parserTest === null ? null : (
                <div className={`provider-test-result ${parserTest.ok ? 'test-ok' : 'test-fail'}`}>
                  {parserTest.message}
                </div>
              )}
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <span className="card-title">YouTube Data API（可选）</span>
              <span className={`badge${youtubeInfo?.configured === true ? ' is-success' : ''}`}>
                {youtubeInfo?.configured === true ? `已配置 ${youtubeInfo.maskedKey}` : '未配置'}
              </span>
            </div>
            <div
              className="card-body"
              style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
            >
              <div className="provider-key-row">
                <input
                  className="input"
                  type="password"
                  data-testid="youtube-key"
                  value={youtubeKey}
                  placeholder="YouTube Data API v3 Key"
                  onChange={(event) => setYoutubeKey(event.target.value)}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={youtubeKey.trim().length === 0}
                  onClick={() => {
                    void (async () => {
                      try {
                        await unwrap(window.mediadesk.settings.saveYoutubeKey(youtubeKey.trim()));
                        setYoutubeKey('');
                        setYoutubeInfo(await unwrap(window.mediadesk.settings.youtubeInfo()));
                        toast.notify('YouTube API Key 已加密保存。', 'success');
                      } catch (error) {
                        toast.notify(errorMessage(error), 'error');
                      }
                    })();
                  }}
                >
                  保存
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    void (async () => {
                      try {
                        const result = await unwrap(window.mediadesk.settings.testYoutube());
                        setYoutubeTest(result);
                      } catch (error) {
                        setYoutubeTest({ ok: false, message: errorMessage(error) });
                      }
                    })();
                  }}
                >
                  测试连接
                </Button>
              </div>
              {youtubeTest === null ? null : (
                <div className={`provider-test-result ${youtubeTest.ok ? 'test-ok' : 'test-fail'}`}>
                  {youtubeTest.message}
                </div>
              )}
              <div className="field-hint">
                配置后可精准同步频道订阅粉丝与总播放；未配置时仍可通过 oembed
                取公开标题与封面。YouTube 官方后台在独立安全窗口打开，登录与发布由你手动完成。
              </div>
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <span className="card-title">本地 MCP Server（可选）</span>
              <span className={`badge${mcpInfo?.running === true ? ' is-success' : ''}`}>
                {mcpInfo?.running === true
                  ? `运行中 · 127.0.0.1:${mcpInfo.actualPort ?? mcpInfo.port}`
                  : '未运行'}
              </span>
            </div>
            <div
              className="card-body"
              style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
            >
              <div className="settings-row" style={{ paddingTop: 0 }}>
                <div>
                  <div className="settings-row-label">启用 127.0.0.1 本地 MCP 接入</div>
                  <div className="settings-row-desc">
                    向外部 AI 客户端暴露 8
                    个真实工具：素材、选题、拆解、项目、稿件、草稿版本与贴图。
                    仅监听本机回环地址，所有请求必须携带 Bearer Token。
                  </div>
                </div>
                <label className="row" style={{ flexShrink: 0 }}>
                  <input
                    type="checkbox"
                    data-testid="mcp-enabled"
                    checked={mcpEnabled}
                    onChange={(event) => setMcpEnabled(event.target.checked)}
                  />
                  <span className="text-xs">
                    {mcpInfo?.tokenConfigured === true ? 'Token 已生成' : '首次启用自动生成'}
                  </span>
                </label>
              </div>
              <div className="form-grid">
                <div className="field">
                  <label className="field-label" htmlFor="mcp-port">
                    端口（1024-65535）
                  </label>
                  <input
                    id="mcp-port"
                    className="input"
                    data-testid="mcp-port"
                    value={mcpPort}
                    onChange={(event) => setMcpPort(event.target.value)}
                  />
                </div>
                <div className="field" style={{ justifyContent: 'flex-end' }}>
                  <Button
                    variant="primary"
                    size="sm"
                    data-testid="mcp-save"
                    disabled={savingMcp}
                    onClick={() => {
                      void (async () => {
                        setSavingMcp(true);
                        try {
                          const info = await unwrap(
                            window.mediadesk.settings.saveMcp({
                              enabled: mcpEnabled,
                              port: Number(mcpPort),
                            }),
                          );
                          setMcpInfo(info);
                          setMcpEnabled(info.enabled);
                          setMcpPort(String(info.port));
                          toast.notify(
                            info.running ? 'MCP Server 已启动。' : 'MCP Server 已关闭。',
                            'success',
                          );
                        } catch (error) {
                          toast.notify(errorMessage(error), 'error');
                        } finally {
                          setSavingMcp(false);
                        }
                      })();
                    }}
                  >
                    {savingMcp ? '保存中…' : '保存并应用'}
                  </Button>
                </div>
              </div>
              <div className="provider-key-row">
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="mcp-rotate"
                  onClick={() => {
                    void (async () => {
                      try {
                        const result = await unwrap(window.mediadesk.settings.rotateMcpToken());
                        setMcpInfo(await unwrap(window.mediadesk.settings.mcpInfo()));
                        toast.notify(`MCP Token 已重置：${result.maskedKey}`, 'success');
                      } catch (error) {
                        toast.notify(errorMessage(error), 'error');
                      }
                    })();
                  }}
                >
                  重置 Token
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="mcp-copy"
                  onClick={() => {
                    void (async () => {
                      try {
                        await unwrap(window.mediadesk.settings.copyMcpConfig());
                        toast.notify('MCP 客户端 JSON 已复制到剪贴板。', 'success');
                      } catch (error) {
                        toast.notify(errorMessage(error), 'error');
                      }
                    })();
                  }}
                >
                  复制客户端 JSON
                </Button>
                <span className="text-xs muted">
                  复制内容含明文 Token，仅写入本机剪贴板，请勿外发。
                </span>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <span className="card-title">飞书通知（可选）</span>
              <span className={`badge${feishuWebhook ? ' is-success' : ''}`}>
                {feishuWebhook ? '已配置' : '未配置'}
              </span>
            </div>
            <div
              className="card-body"
              style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
            >
              <div className="settings-row-desc">
                调度采集完成、发布后第 1/3/7 天复盘与周一早上的周报会以飞书卡片推送到群机器人。
                留空则不发送。Webhook 仅接受 open.feishu.cn 的 https 地址。
              </div>
              <label className="field-label" htmlFor="feishu-webhook">
                飞书群机器人 Webhook
                <input
                  id="feishu-webhook"
                  data-testid="feishu-webhook"
                  className="text-input"
                  type="password"
                  placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/…"
                  value={feishuWebhook}
                  onChange={(event) => setFeishuWebhook(event.target.value)}
                />
              </label>
              <div className="row">
                <Button
                  variant="primary"
                  size="sm"
                  data-testid="feishu-save"
                  disabled={savingFeishu}
                  onClick={() => {
                    void (async () => {
                      setSavingFeishu(true);
                      try {
                        const saved = await unwrap(
                          window.mediadesk.settings.saveFeishu({ webhook: feishuWebhook }),
                        );
                        setFeishuWebhook(saved.webhook);
                        toast.notify('飞书通知配置已保存。', 'success');
                      } catch (error) {
                        toast.notify(errorMessage(error), 'error');
                      } finally {
                        setSavingFeishu(false);
                      }
                    })();
                  }}
                >
                  保存
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={savingFeishu}
                  onClick={() => {
                    void (async () => {
                      try {
                        const result = await unwrap(window.mediadesk.settings.testFeishu());
                        if (result.ok) toast.notify('测试消息已发送到飞书群。', 'success');
                        else toast.notify(result.error ?? '测试发送失败。', 'error');
                      } catch (error) {
                        toast.notify(errorMessage(error), 'error');
                      }
                    })();
                  }}
                >
                  发送测试
                </Button>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <span className="card-title">DeepSeek 工具能力（可选）</span>
              <Button
                variant="primary"
                size="sm"
                disabled={savingDeepseek}
                onClick={() => {
                  void (async () => {
                    setSavingDeepseek(true);
                    try {
                      const info = await unwrap(
                        window.mediadesk.settings.saveDeepseekTools({
                          enabled: deepseekEnabled,
                          baseUrl: deepseekBaseUrl,
                        }),
                      );
                      setDeepseekTools(info);
                      toast.notify('DeepSeek 工具配置已保存。', 'success');
                    } catch (error) {
                      toast.notify(errorMessage(error), 'error');
                    } finally {
                      setSavingDeepseek(false);
                    }
                  })();
                }}
              >
                {savingDeepseek ? '保存中…' : '保存工具配置'}
              </Button>
            </div>
            <div
              className="card-body"
              style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
            >
              <div className="settings-row" style={{ paddingTop: 0 }}>
                <div>
                  <div className="settings-row-label">启用 DeepSeek 联网搜索 / 抓取 / 转写工具</div>
                  <div className="settings-row-desc">
                    复用 DeepSeek 卡片的 API Key，用于选题搜索、网页抓取正文与后续语音转写。
                  </div>
                </div>
                <label className="row" style={{ flexShrink: 0 }}>
                  <input
                    type="checkbox"
                    checked={deepseekEnabled}
                    onChange={(event) => setDeepseekEnabled(event.target.checked)}
                  />
                  <span className="text-xs">
                    {deepseekTools?.keyConfigured === true ? '密钥已配置' : '密钥未配置'}
                  </span>
                </label>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="deepseek-base-url">
                  DeepSeek 工具 Base URL
                </label>
                <input
                  id="deepseek-base-url"
                  className="input"
                  value={deepseekBaseUrl}
                  onChange={(event) => setDeepseekBaseUrl(event.target.value)}
                />
                <div className="field-hint">
                  默认 https://api.deepseek.com；仅在需要自定义网关时修改。
                </div>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <span className="card-title">语音转写（ASR，可选）</span>
              <span className={`badge${asrInfo?.keyConfigured === true ? ' is-success' : ''}`}>
                {asrInfo?.keyConfigured === true ? '密钥已配置' : '密钥未配置'}
              </span>
            </div>
            <div
              className="card-body"
              style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
            >
              <div className="form-grid">
                <div className="field">
                  <label className="field-label" htmlFor="asr-mode">
                    转写方式
                  </label>
                  <select
                    id="asr-mode"
                    className="select"
                    value={asrMode}
                    onChange={(event) => {
                      const value = event.target.value === 'deepseek' ? 'deepseek' : 'whisper';
                      setAsrMode(value);
                      setAsrBaseUrl(
                        value === 'deepseek'
                          ? 'https://api.deepseek.com'
                          : 'https://api.openai.com',
                      );
                      setAsrModel(value === 'deepseek' ? 'deepseek-asr' : 'whisper-1');
                    }}
                  >
                    <option value="whisper">OpenAI Whisper 兼容接口</option>
                    <option value="deepseek">DeepSeek 云端 ASR</option>
                  </select>
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="asr-model">
                    模型 / 接口名
                  </label>
                  <input
                    id="asr-model"
                    className="input"
                    value={asrModel}
                    onChange={(event) => setAsrModel(event.target.value)}
                  />
                </div>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="asr-base-url">
                  Base URL
                </label>
                <input
                  id="asr-base-url"
                  className="input"
                  value={asrBaseUrl}
                  onChange={(event) => setAsrBaseUrl(event.target.value)}
                />
                <div className="field-hint">
                  DeepSeek 模式复用 DeepSeek 卡片的 API Key；Whisper 模式使用下方单独保存的密钥
                  （若未填写则回退到 OpenAI 卡片密钥）。
                </div>
              </div>
              <div className="provider-key-row">
                <input
                  className="input"
                  type="password"
                  value={asrKey}
                  placeholder="Whisper 兼容接口 API Key（可选）"
                  onChange={(event) => setAsrKey(event.target.value)}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={asrKey.trim().length === 0}
                  onClick={() => {
                    void (async () => {
                      try {
                        await unwrap(window.mediadesk.settings.saveAsrKey(asrKey.trim()));
                        setAsrKey('');
                        const info = await unwrap(window.mediadesk.settings.asrTools());
                        setAsrInfo(info);
                        toast.notify('语音转写密钥已加密保存。', 'success');
                      } catch (error) {
                        toast.notify(errorMessage(error), 'error');
                      }
                    })();
                  }}
                >
                  保存密钥
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={savingAsr}
                  onClick={() => {
                    void (async () => {
                      setSavingAsr(true);
                      try {
                        const info = await unwrap(
                          window.mediadesk.settings.saveAsrTools({
                            mode: asrMode,
                            baseUrl: asrBaseUrl,
                            model: asrModel,
                          }),
                        );
                        setAsrInfo(info);
                        toast.notify('语音转写配置已保存。', 'success');
                      } catch (error) {
                        toast.notify(errorMessage(error), 'error');
                      } finally {
                        setSavingAsr(false);
                      }
                    })();
                  }}
                >
                  {savingAsr ? '保存中…' : '保存转写配置'}
                </Button>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <span className="card-title">本地媒体工具（可选）</span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  void (async () => {
                    try {
                      const next = await unwrap(window.mediadesk.media.refreshTools());
                      setMediaStatus(next);
                      toast.notify('已重新检测本地工具。', 'success');
                    } catch (error) {
                      toast.notify(errorMessage(error), 'error');
                    }
                  })();
                }}
              >
                重新检测
              </Button>
            </div>
            <div className="card-body">
              <div className="settings-row">
                <div>
                  <div className="settings-row-label">FFmpeg / ffprobe</div>
                  <div className="settings-row-desc">
                    {mediaStatus === null
                      ? '检测中…'
                      : mediaStatus.tools.ffprobePath !== null
                        ? `已检测到：${mediaStatus.tools.ffprobePath}`
                        : '未检测到（可选，不影响文本创作与纯 JSON 剪映草稿导出）'}
                  </div>
                </div>
                <span
                  className={`badge${mediaStatus?.tools.ffprobePath !== null ? ' is-success' : ''}`}
                >
                  {mediaStatus?.tools.ffprobePath !== null ? '可用' : '未检测到'}
                </span>
              </div>
              <div className="settings-row">
                <div>
                  <div className="settings-row-label">yt-dlp（可选，本地兜底解析）</div>
                  <div className="settings-row-desc">
                    {mediaStatus === null
                      ? '检测中…'
                      : mediaStatus.tools.ytdlpPath !== null
                        ? `已检测到：${mediaStatus.tools.ytdlpPath}`
                        : '未检测到（可选；未配置第三方解析时用于 yt-dlp 兜底）'}
                  </div>
                </div>
                <div className="row">
                  <input
                    className="input"
                    style={{ width: 190 }}
                    value={ytdlpInput}
                    placeholder="手动指定 yt-dlp 路径"
                    onChange={(event) => setYtdlpInput(event.target.value)}
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={ytdlpInput.trim().length === 0}
                    onClick={() => {
                      void (async () => {
                        try {
                          const next = await unwrap(
                            window.mediadesk.settings.saveYtdlpPath(ytdlpInput.trim()),
                          );
                          setMediaStatus(next);
                          setYtdlpInput('');
                          toast.notify('yt-dlp 路径已保存。', 'success');
                        } catch (error) {
                          toast.notify(errorMessage(error), 'error');
                        }
                      })();
                    }}
                  >
                    保存
                  </Button>
                </div>
              </div>
              <div className="settings-row">
                <div>
                  <div className="settings-row-label">剪映专业版草稿目录</div>
                  <div className="settings-row-desc">
                    {mediaStatus?.tools.configuredJianyingRoot ??
                      mediaStatus?.tools.detectedJianyingRoot ??
                      '未检测到，可手动选择'}
                  </div>
                </div>
                <div className="row">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      void (async () => {
                        try {
                          const next = await unwrap(window.mediadesk.media.pickJianyingRoot());
                          setMediaStatus(next);
                        } catch (error) {
                          toast.notify(errorMessage(error), 'error');
                        }
                      })();
                    }}
                  >
                    选择目录
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      void (async () => {
                        try {
                          const next = await unwrap(window.mediadesk.media.clearJianyingRoot());
                          setMediaStatus(next);
                        } catch (error) {
                          toast.notify(errorMessage(error), 'error');
                        }
                      })();
                    }}
                  >
                    清除
                  </Button>
                </div>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <span className="card-title">本地环境与工作区</span>
              {info === null ? null : (
                <span
                  className={`badge${info.encryption.available ? ' is-success' : ' is-warning'}`}
                >
                  {info.encryption.available ? '安全存储可用' : '安全存储不可用'}
                </span>
              )}
            </div>
            <div className="card-body">
              <div className="settings-row">
                <div>
                  <div className="settings-row-label">工作区根目录</div>
                  <div className="settings-row-desc">
                    项目文件夹、SQLite 索引与账号资料均保存在这里，可直接用资源管理器打开。
                  </div>
                </div>
                <div className="row">
                  <Button
                    variant="secondary"
                    size="sm"
                    data-testid="pick-workspace"
                    onClick={() => {
                      void (async () => {
                        try {
                          await unwrap(window.mediadesk.settings.pickWorkspace());
                          await refreshAll();
                          await refreshInfo();
                          toast.notify('工作区已切换。', 'success');
                        } catch (error) {
                          toast.notify(errorMessage(error), 'error');
                        }
                      })();
                    }}
                  >
                    选择目录
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      void (async () => {
                        try {
                          await unwrap(window.mediadesk.settings.openWorkspace());
                        } catch (error) {
                          toast.notify(errorMessage(error), 'error');
                        }
                      })();
                    }}
                  >
                    打开目录
                  </Button>
                </div>
              </div>
              <div className="settings-row">
                <div>
                  <div className="settings-row-label">当前路径</div>
                  <div className="settings-row-desc">
                    {info === null ? '载入中…' : info.engine.workspaceRoot}
                  </div>
                </div>
              </div>
              <div className="settings-row">
                <div>
                  <div className="settings-row-label">本地索引</div>
                  <div className="settings-row-desc">
                    {info === null
                      ? '载入中…'
                      : `node:sqlite 可用 · schema v${info.engine.schemaVersion} · ${info.engine.dbPath}`}
                  </div>
                </div>
                <span
                  className={`badge${info?.engine.sqlite === true ? ' is-success' : ' is-danger'}`}
                >
                  {info?.engine.sqlite === true ? 'SQLite 正常' : 'SQLite 异常'}
                </span>
              </div>
              {info?.encryption.warning === null ||
              info?.encryption.warning === undefined ? null : (
                <div className="settings-row">
                  <div>
                    <div className="settings-row-label">安全存储提示</div>
                    <div className="settings-row-desc">{info.encryption.warning}</div>
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>

      {showCustom ? (
        <Modal
          title="添加自定义 OpenAI 兼容端点"
          onClose={() => {
            setShowCustom(false);
          }}
          footer={
            <>
              <Button variant="ghost" onClick={() => setShowCustom(false)}>
                取消
              </Button>
              <Button
                variant="primary"
                disabled={savingCustom}
                onClick={() => void addCustomProvider()}
              >
                {savingCustom ? '保存中…' : '添加端点'}
              </Button>
            </>
          }
        >
          <div className="field">
            <label className="field-label">名称</label>
            <input
              className="input"
              value={customName}
              placeholder="如：我的中转站 / Ollama"
              onChange={(event) => {
                setCustomName(event.target.value);
              }}
            />
          </div>
          <div className="field">
            <label className="field-label">Base URL</label>
            <input
              className="input"
              value={customBaseUrl}
              placeholder="https://api.example.com/v1"
              onChange={(event) => {
                setCustomBaseUrl(event.target.value);
              }}
            />
            <div className="field-hint">必须兼容 OpenAI Chat Completions 接口。</div>
          </div>
          <div className="field">
            <label className="field-label">模型 ID（逗号或换行分隔）</label>
            <textarea
              className="textarea"
              rows={3}
              value={customModels}
              placeholder="deepseek-chat, qwen-max"
              onChange={(event) => {
                setCustomModels(event.target.value);
              }}
            />
          </div>
          <div className="field">
            <label className="field-label">API Key（可选，稍后也可填写）</label>
            <input
              className="input"
              type="password"
              value={customKey}
              placeholder="sk-..."
              onChange={(event) => {
                setCustomKey(event.target.value);
              }}
            />
          </div>
        </Modal>
      ) : null}

      {oauthProvider === null ? null : (
        <Modal
          title={`${oauthProvider.name} OAuth 订阅登录`}
          onClose={() => setOauthProvider(null)}
          footer={
            <Button variant="secondary" onClick={() => setOauthProvider(null)}>
              关闭
            </Button>
          }
        >
          <div className="text-sm" style={{ lineHeight: 1.7 }}>
            正在通过厂商官方 OAuth
            流程登录。浏览器会自动打开授权页；完成后本窗口会自动刷新凭据状态。
          </div>
          {oauthEvent === null ? (
            <div className="text-xs muted">等待厂商返回授权地址…</div>
          ) : (
            <div className="provider-test-result test-ok" data-testid="provider-oauth-event">
              {oauthEvent.event.message ?? oauthEvent.event.promptMessage ?? oauthEvent.event.type}
              {oauthEvent.event.url === undefined ? null : (
                <div className="text-xs" style={{ wordBreak: 'break-all', marginTop: 6 }}>
                  {oauthEvent.event.url}
                </div>
              )}
              {oauthEvent.event.userCode === undefined ? null : (
                <div className="text-sm" style={{ marginTop: 6 }}>
                  设备码：<strong>{oauthEvent.event.userCode}</strong>
                </div>
              )}
            </div>
          )}
          {oauthEvent?.event.type === 'prompt' && oauthEvent.event.promptId !== undefined ? (
            <div className="field" style={{ marginTop: 12 }}>
              <label className="field-label">{oauthEvent.event.promptMessage}</label>
              {oauthEvent.event.promptType === 'select' &&
              oauthEvent.event.options !== undefined ? (
                <select
                  className="select"
                  value={oauthPromptValue}
                  onChange={(event) => setOauthPromptValue(event.target.value)}
                >
                  <option value="">请选择</option>
                  {oauthEvent.event.options.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className="input"
                  value={oauthPromptValue}
                  placeholder={oauthEvent.event.placeholder ?? '粘贴授权码'}
                  onChange={(event) => setOauthPromptValue(event.target.value)}
                />
              )}
              <Button
                variant="primary"
                size="sm"
                disabled={oauthPromptValue.trim().length === 0}
                onClick={() => {
                  const promptId = oauthEvent.event.promptId;
                  if (promptId === undefined) return;
                  void (async () => {
                    try {
                      await unwrap(
                        window.mediadesk.settings.submitProviderOAuthInput(
                          promptId,
                          oauthPromptValue,
                        ),
                      );
                      setOauthPromptValue('');
                    } catch (error) {
                      toast.notify(errorMessage(error), 'error');
                    }
                  })();
                }}
              >
                提交
              </Button>
            </div>
          ) : null}
          {oauthBusy ? <div className="text-xs muted">等待授权完成…</div> : null}
        </Modal>
      )}

      {deleteTarget === null ? null : (
        <Modal
          title="删除配置"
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
            {deleteTarget.kind === 'custom'
              ? `将删除自定义端点「${deleteTarget.name}」及其保存的密钥。`
              : `将删除「${deleteTarget.name}」已保存的密钥（不会影响其他配置）。`}
          </div>
        </Modal>
      )}
    </div>
  );
}
