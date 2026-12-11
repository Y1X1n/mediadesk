import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import type {
  ConnectionTestDto,
  UsageLedgerDto,
  CustomProviderDto,
  MediaToolsStatusDto,
  ModelSelectionDto,
  ModelsConfigDto,
  ProviderCardDto,
  ProviderOAuthEventDto,
  ResolverInfoDto,
  YoutubeInfoDto,
} from '../shared/types';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { Icon } from '../components/Icons';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';
import { formatDateTime } from '../shared/types';
import { UpdateBanner } from '../components/settings/UpdateBanner';
import { DeepseekToolsCard } from '../components/settings/DeepseekToolsCard';
import { AsrCard } from '../components/settings/AsrCard';
import { McpCard } from '../components/settings/McpCard';
import { FeishuCard } from '../components/settings/FeishuCard';

interface TestResult {
  ok: boolean;
  text: string;
}

const PROTOCOL_LABELS: Record<string, string> = {
  'openai-completions': 'OpenAI 兼容',
  'anthropic-messages': 'Anthropic Messages',
  'google-generate': 'Google Gemini',
  'codex-responses': 'OpenAI Responses (Codex)',
};

function serializeHeaderLines(headers: Record<string, string>): string {
  return Object.entries(headers)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');
}

function parseHeaderLines(text: string): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    const idx = trimmed.indexOf(':');
    if (idx <= 0) return null;
    out[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
  }
  return out;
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
  const [tab, setTab] = useState<'models' | 'tools' | 'connect' | 'workspace'>('models');
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(null);
  const [discoveredByProvider, setDiscoveredByProvider] = useState<Record<string, string[]>>({});
  const [discoveringId, setDiscoveringId] = useState<string | null>(null);
  const [modelInputs, setModelInputs] = useState<Record<string, string>>({});
  const [customProtocol, setCustomProtocol] = useState('openai-completions');
  const [keyInputs, setKeyInputs] = useState<Record<string, string>>({});
  const [overrideInputs, setOverrideInputs] = useState<Record<string, string>>({});
  const [keyVisible, setKeyVisible] = useState<Record<string, boolean>>({});
  const [headersInputs, setHeadersInputs] = useState<Record<string, string>>({});
  const [protocolInputs, setProtocolInputs] = useState<Record<string, string>>({});
  const [discoverQuery, setDiscoverQuery] = useState('');
  const [usageData, setUsageData] = useState<UsageLedgerDto | null>(null);
  const [customHeaders, setCustomHeaders] = useState('');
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
  const [oauthProvider, setOauthProvider] = useState<ProviderCardDto | null>(null);
  const [oauthEvent, setOauthEvent] = useState<ProviderOAuthEventDto | null>(null);
  const [oauthPromptValue, setOauthPromptValue] = useState('');
  const [oauthBusy, setOauthBusy] = useState(false);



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
    })();
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        setUsageData(await unwrap(window.mediadesk.settings.usageLedger({ days: 30 })));
      } catch {
        setUsageData(null);
      }
    })();
  }, []);

  const providers = catalog?.providers ?? [];
  const selectedProvider =
    providers.find((p) => p.id === selectedProviderId) ??
    providers.find((p) => p.configured && !p.hidden) ??
    providers[0] ??
    null;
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
      const headers = parseHeaderLines(customHeaders);
      if (headers === null) {
        toast.notify('Headers 格式不正确：每行一个 Name: Value。', 'error');
        return;
      }
      const next: CustomProviderDto[] = [
        ...customProviders,
        { id, name, baseUrl, modelIds, protocol: customProtocol, headers },
      ];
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
      setCustomProtocol('openai-completions');
      setCustomHeaders('');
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

  const saveOverride = async (provider: ProviderCardDto): Promise<void> => {
    try {
      await unwrap(
        window.mediadesk.settings.saveProviderOverride({
          id: provider.id,
          baseUrl: (overrideInputs[provider.id] ?? '').trim(),
        }),
      );
      await refreshCatalog();
      toast.notify('供应商端点已更新（留空则恢复默认端点）。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const toggleHidden = async (provider: ProviderCardDto): Promise<void> => {
    try {
      await unwrap(
        window.mediadesk.settings.saveProviderOverride({
          id: provider.id,
          hidden: !provider.hidden,
        }),
      );
      await refreshCatalog();
      toast.notify(
        provider.hidden ? `${provider.name} 已显示。` : `${provider.name} 已隐藏，自动解析将跳过它。`,
        'success',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const applyModels = async (provider: ProviderCardDto, next: string[]): Promise<void> => {
    const cleaned = [...new Set(next.map((m) => m.trim()).filter((m) => m.length > 0))];
    try {
      if (provider.kind === 'custom') {
        await unwrap(
          window.mediadesk.settings.saveCustomProviders(
            customProviders.map((p) => (p.id === provider.id ? { ...p, modelIds: cleaned } : p)),
          ),
        );
      } else {
        await unwrap(
          window.mediadesk.settings.saveProviderOverride({ id: provider.id, models: cleaned }),
        );
      }
      await refreshCatalog();
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const addManualModel = async (provider: ProviderCardDto): Promise<void> => {
    const value = discoverQuery.trim();
    if (value.length === 0) return;
    setDiscoverQuery('');
    await applyModels(provider, [...provider.models, value]);
  };

  const discoverModels = async (provider: ProviderCardDto): Promise<void> => {
    setDiscoveringId(provider.id);
    try {
      const result = await unwrap(window.mediadesk.settings.discoverModels({ provider: provider.id }));
      setDiscoveredByProvider((current) => ({ ...current, [provider.id]: result.models }));
      toast.notify(`发现 ${result.models.length} 个模型，点 + 添加到列表。`, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setDiscoveringId(null);
    }
  };

  const saveHeaders = async (provider: ProviderCardDto): Promise<void> => {
    const text = headersInputs[provider.id] ?? serializeHeaderLines(provider.headers);
    const parsed = parseHeaderLines(text);
    if (parsed === null) {
      toast.notify('Headers 格式不正确：每行一个 Name: Value。', 'error');
      return;
    }
    try {
      await unwrap(window.mediadesk.settings.saveProviderOverride({ id: provider.id, headers: parsed }));
      await refreshCatalog();
      toast.notify('请求头已保存。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const saveProtocol = async (provider: ProviderCardDto): Promise<void> => {
    const protocol = protocolInputs[provider.id] ?? provider.protocol;
    try {
      await unwrap(
        window.mediadesk.settings.saveCustomProviders(
          customProviders.map((p) => (p.id === provider.id ? { ...p, protocol } : p)),
        ),
      );
      await refreshCatalog();
      toast.notify('协议已更新。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const loadUsage = async (): Promise<void> => {
    try {
      setUsageData(await unwrap(window.mediadesk.settings.usageLedger({ days: 30 })));
    } catch {
      // 台账仅作参考，失败不打扰
    }
  };

  const renderProviderCard = (provider: ProviderCardDto): ReactNode => {
    const result = testResults[provider.id];
    const oauthOnly = provider.protocol === 'codex-responses';
    const discovered = (discoveredByProvider[provider.id] ?? []).filter(
      (mid) => !provider.models.includes(mid) && mid.toLowerCase().includes(discoverQuery.toLowerCase()),
    );
    return (
      <div key={provider.id} className="provider-card" data-testid={`provider-card-${provider.id}`}>
        <div className="provider-card-head">
          <div className="row">
            <span
              className={`status-dot ${provider.configured ? 'is-on' : 'is-off'}`}
              aria-hidden="true"
            />
            <span className="provider-card-name">{provider.name}</span>
            <span className={`badge${provider.configured ? ' is-success' : ''}`}>
              {provider.authType === 'oauth'
                ? 'OAuth 已授权'
                : provider.configured
                  ? '已连接'
                  : '未配置'}
            </span>
            {provider.kind === 'custom' ? <span className="badge is-accent">自定义</span> : null}
            {provider.kind === 'file' ? <span className="badge is-accent">文件定义</span> : null}
            {provider.hidden ? <span className="badge">已隐藏</span> : null}
          </div>
          <span className="row">
            <Button
              variant="ghost"
              size="sm"
              data-testid={`provider-hide-${provider.id}`}
              onClick={() => void toggleHidden(provider)}
            >
              {provider.hidden ? '显示供应商' : '隐藏供应商'}
            </Button>
            {provider.kind !== 'builtin' ? (
              <Button
                variant="ghost"
                size="sm"
                data-testid={`provider-delete-provider-${provider.id}`}
                onClick={() => setDeleteTarget(provider)}
              >
                删除供应商
              </Button>
            ) : provider.configured ? (
              <button
                type="button"
                className="icon-btn"
                style={{ width: 24, height: 24 }}
                title="删除密钥"
                onClick={() => {
                  setDeleteTarget(provider);
                }}
              >
                <Icon name="trash" size={13} />
              </button>
            ) : null}
          </span>
        </div>

        <div className="section-title" style={{ marginTop: 10 }}>凭据与连接</div>
        {provider.supportsOAuth ? (
          <div className="field">
            <label className="field-label">OAuth 订阅</label>
            <div className="row">
              {provider.authType === 'oauth' ? (
                <>
                  <span className="badge is-success">已登录</span>
                  <Button
                    variant="secondary"
                    size="sm"
                    data-testid={`provider-oauth-${provider.id}`}
                    disabled={oauthBusy}
                    onClick={() => {
                      void (async () => {
                        try {
                          await unwrap(window.mediadesk.settings.logoutProvider(provider.id));
                          await refreshCatalog();
                          toast.notify('已退出 OAuth 订阅登录。', 'success');
                        } catch (error) {
                          toast.notify(errorMessage(error), 'error');
                        }
                      })();
                    }}
                  >
                    退出登录
                  </Button>
                </>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid={`provider-oauth-${provider.id}`}
                  disabled={oauthBusy && oauthProvider?.id === provider.id}
                  onClick={() => {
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
                  OAuth 订阅登录
                </Button>
              )}
              {provider.id === 'openai-codex' && provider.authType !== 'oauth' ? (
                <Button
                  variant="ghost"
                  size="sm"
                  data-testid="provider-import-codex"
                  onClick={() => {
                    void (async () => {
                      try {
                        await unwrap(window.mediadesk.settings.importCodexLogin());
                        await refreshCatalog();
                        toast.notify('已导入本机 Codex 登录，订阅凭据生效。', 'success');
                      } catch (error) {
                        toast.notify(errorMessage(error), 'error');
                      }
                    })();
                  }}
                >
                  导入本机 Codex 登录
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
        {oauthOnly ? null : (
          <>
            <div className="field">
              <label className="field-label">API Key</label>
              <div className="provider-key-row">
                <input
                  className="input"
                  type={keyVisible[provider.id] ? 'text' : 'password'}
                  data-testid={`provider-key-${provider.id}`}
                  value={keyInputs[provider.id] ?? ''}
                  placeholder={
                    provider.configured
                      ? `已保存 ${provider.maskedKey}，输入新 Key 替换`
                      : '粘贴 API Key'
                  }
                  onChange={(event) => {
                    setKeyInputs((current) => ({ ...current, [provider.id]: event.target.value }));
                  }}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  data-testid={`provider-key-visibility-${provider.id}`}
                  onClick={() => {
                    setKeyVisible((current) => ({ ...current, [provider.id]: !current[provider.id] }));
                  }}
                >
                  {keyVisible[provider.id] ? '隐藏' : '显示'}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid={`provider-save-key-${provider.id}`}
                  onClick={() => void saveKey(provider)}
                >
                  保存
                </Button>
              </div>
            </div>
            <div className="field">
              <label className="field-label">Headers（每行一个 Name: Value）</label>
              <textarea
                className="textarea"
                rows={2}
                data-testid={`provider-headers-${provider.id}`}
                value={headersInputs[provider.id] ?? serializeHeaderLines(provider.headers)}
                placeholder="如 X-Custom-Flag: on"
                onChange={(event) => {
                  setHeadersInputs((current) => ({ ...current, [provider.id]: event.target.value }));
                }}
              />
              <div className="row">
                <Button
                  variant="ghost"
                  size="sm"
                  data-testid={`provider-headers-save-${provider.id}`}
                  onClick={() => void saveHeaders(provider)}
                >
                  保存 Headers
                </Button>
                <span className="text-xs muted">Authorization、X-Api-Key 等凭据类请求头不允许自定义</span>
              </div>
            </div>
          </>
        )}
        <div className="field">
          <label className="field-label">Base URL</label>
          <div className="row">
            <input
              className="input"
              style={{ flex: 1, minWidth: 180 }}
              data-testid={`provider-override-baseurl-${provider.id}`}
              value={overrideInputs[provider.id] ?? ''}
              placeholder={provider.baseUrl ?? '默认端点'}
              onChange={(event) => {
                setOverrideInputs((current) => ({ ...current, [provider.id]: event.target.value }));
              }}
            />
            <Button
              variant="secondary"
              size="sm"
              data-testid={`provider-override-save-${provider.id}`}
              onClick={() => void saveOverride(provider)}
            >
              保存端点
            </Button>
          </div>
          <div className="field-hint">留空保存恢复默认端点；自定义端点改这里会覆盖表单里的地址。</div>
        </div>
        <div className="field">
          <label className="field-label">API 协议</label>
          {provider.kind === 'custom' ? (
            <div className="row">
              <select
                className="select"
                data-testid={`provider-protocol-${provider.id}`}
                value={protocolInputs[provider.id] ?? provider.protocol}
                onChange={(event) => {
                  setProtocolInputs((current) => ({ ...current, [provider.id]: event.target.value }));
                }}
              >
                {Object.entries(PROTOCOL_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <Button
                variant="secondary"
                size="sm"
                data-testid={`provider-protocol-save-${provider.id}`}
                onClick={() => void saveProtocol(provider)}
              >
                保存协议
              </Button>
            </div>
          ) : (
            <div className="text-sm">{PROTOCOL_LABELS[provider.protocol] ?? provider.protocol}</div>
          )}
        </div>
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
          {result === undefined ? null : (
            <span className={`provider-test-result ${result.ok ? 'test-ok' : 'test-fail'}`}>
              {result.text}
            </span>
          )}
        </div>

        <div className="section-title" style={{ marginTop: 14 }}>
          模型（{provider.models.length}）
        </div>
        <div>
          {provider.models.map((mid) => (
            <div
              key={mid}
              className="row"
              style={{ justifyContent: 'space-between', padding: '3px 0' }}
            >
              <span className="text-sm">{mid}</span>
              <button
                type="button"
                className="icon-btn"
                data-testid={`provider-model-remove-${provider.id}-${mid}`}
                aria-label={`移除模型 ${mid}`}
                style={{ width: 22, height: 22 }}
                onClick={() => void applyModels(provider, provider.models.filter((m) => m !== mid))}
              >
                <Icon name="x" size={12} />
              </button>
            </div>
          ))}
          {provider.models.length === 0 ? (
            <div className="text-xs muted">暂无模型，用下方拉取或手动添加</div>
          ) : null}
        </div>
        <div className="row" style={{ marginTop: 8, flexWrap: 'wrap' }}>
          <input
            className="input"
            style={{ flex: 1, minWidth: 150 }}
            data-testid={`provider-model-search-${provider.id}`}
            placeholder="搜索已发现模型，或输入新模型 ID 回车添加"
            value={provider.id === selectedProvider?.id ? discoverQuery : ''}
            onChange={(event) => setDiscoverQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void addManualModel(provider);
            }}
          />
          <Button
            variant="secondary"
            size="sm"
            data-testid={`provider-model-add-${provider.id}`}
            onClick={() => void addManualModel(provider)}
          >
            添加
          </Button>
          <Button
            variant="ghost"
            size="sm"
            data-testid={`provider-discover-${provider.id}`}
            disabled={discoveringId === provider.id}
            onClick={() => void discoverModels(provider)}
          >
            {discoveringId === provider.id ? '拉取中…' : '拉取模型'}
          </Button>
        </div>
        {discovered.length > 0 ? (
          <div className="row" style={{ flexWrap: 'wrap', marginTop: 6 }}>
            <span className="text-xs muted">发现的模型（点 + 添加）：</span>
            {discovered.map((mid) => (
              <button
                key={mid}
                type="button"
                className="chip"
                data-testid={`provider-discovered-add-${provider.id}-${mid}`}
                onClick={() => void applyModels(provider, [...provider.models, mid])}
              >
                + {mid}
              </button>
            ))}
          </div>
        ) : null}
        {provider.imageModels.length > 0 ? (
          <div className="field-hint">生图模型：{provider.imageModels.join('、')}</div>
        ) : null}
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
          <UpdateBanner />
          <div className="discover-tabs" style={{ marginBottom: 4 }} role="tablist" aria-label="设置分类">
            {([
              ['models', '模型服务'],
              ['tools', '外部工具'],
              ['connect', '连接与集成'],
              ['workspace', '工作区'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                data-testid={`settings-tab-${key}`}
                className={`chip${tab === key ? ' is-on' : ''}`}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
          </div>
                    <div hidden={tab !== 'models'}>
<section className="card">
            <div className="card-header">
              <span className="card-title">厂商与密钥</span>
              <span className="text-xs muted">
                支持 DeepSeek、Gemini、OpenRouter、OpenAI 与任意兼容端点；也可把 JSON 定义文件放进用户目录的 provider-defs/ 自动注册
              </span>
            </div>
            <div className="card-body">
              <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
                <div className="creator-list" style={{ width: 230, flexShrink: 0 }}>
                  <div className="section-title">全部供应商</div>
                  {([
                    ['OAuth 订阅', providers.filter((p) => p.supportsOAuth && p.configured && !p.hidden)],
                    ['已配置', providers.filter((p) => !p.supportsOAuth && p.configured && !p.hidden)],
                    ['待接入', providers.filter((p) => !p.configured && !p.hidden)],
                    ['已隐藏', providers.filter((p) => p.hidden)],
                  ] as Array<[string, ProviderCardDto[]]>).map(([label, items]) =>
                    items.length === 0 ? null : (
                      <div key={label}>
                        <div className="section-title">{label}</div>
                        {items.map((provider) => (
                          <button
                            key={provider.id}
                            type="button"
                            data-testid={`provider-item-${provider.id}`}
                            className={`creator-item${provider.id === selectedProvider?.id ? ' is-active' : ''}`}
                            style={provider.hidden ? { opacity: 0.55 } : undefined}
                            onClick={() => setSelectedProviderId(provider.id)}
                          >
                            <span className="creator-item-main">
                              <span className="creator-name">{provider.name}</span>
                              <span className="creator-meta">
                                {provider.configured ? '已连接' : '未配置'} · {provider.models.length} 模型
                              </span>
                            </span>
                          </button>
                        ))}
                      </div>
                    ),
                  )}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  {selectedProvider ? (
                    renderProviderCard(selectedProvider)
                  ) : (
                    <div className="text-xs muted">暂无供应商</div>
                  )}
                </div>
              </div>
              <div style={{ marginTop: 18 }}>
                <div className="row-between">
                  <span className="section-title">用量台账（近 30 天）</span>
                  <Button variant="ghost" size="sm" data-testid="usage-refresh" onClick={() => void loadUsage()}>
                    刷新
                  </Button>
                </div>
                {usageData === null ? (
                  <div className="text-xs muted">暂无记录——配置好模型并完成一次对话后，这里会出现逐模型用量。</div>
                ) : usageData.rows.length === 0 ? (
                  <div className="text-xs muted">暂无记录——配置好模型并完成一次对话后，这里会出现逐模型用量。</div>
                ) : (
                  <>
                    <div className="text-xs muted" style={{ marginBottom: 8 }}>
                      共 {usageData.totalRequests} 次请求 · 输入 {usageData.totalInputTokens} · 输出{' '}
                      {usageData.totalOutputTokens} tokens
                    </div>
                    {usageData.rows.map((row) => (
                      <div
                        key={`${row.providerId}/${row.modelId}`}
                        className="row"
                        style={{ justifyContent: 'space-between', padding: '3px 0' }}
                      >
                        <span className="text-sm">
                          {row.providerId} · {row.modelId}
                        </span>
                        <span className="text-xs muted">
                          {row.requests} 次 · {row.totalTokens} tokens · 最后 {formatDateTime(row.lastUsedAt)}
                        </span>
                      </div>
                    ))}
                  </>
                )}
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
                <div className="field-hint">决定写稿、拆解等 AI 功能默认使用的模型。</div>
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

                    <div hidden={tab !== 'tools'}>
          </div>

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

          <DeepseekToolsCard />
          <AsrCard />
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

                    <div hidden={tab !== 'workspace'}>
          <div hidden={tab !== 'connect'}>
          <McpCard />
          <FeishuCard />
          </div>

          </div>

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
                    项目文件夹、SQLite 索引与账号资料均保存在这里，可直接用资源管理器打开；切换目录后下次启动生效。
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
                          toast.notify('已记录新工作区，下次启动生效（当前会话仍用原工作区）。', 'success');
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
            <label className="field-label">API 协议</label>
            <select
              className="select"
              data-testid="custom-provider-protocol"
              value={customProtocol}
              onChange={(event) => setCustomProtocol(event.target.value)}
            >
              <option value="openai-completions">OpenAI 兼容</option>
              <option value="anthropic-messages">Anthropic Messages</option>
              <option value="google-generate">Google Gemini</option>
              <option value="codex-responses">OpenAI Responses (Codex)</option>
            </select>
          </div>
          <div className="field">
            <label className="field-label">模型 ID（逗号或换行分隔，可留待自动发现）</label>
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
            <label className="field-label">Headers（可选，每行一个 Name: Value）</label>
            <textarea
              className="textarea"
              rows={2}
              data-testid="custom-provider-headers"
              value={customHeaders}
              placeholder="如 X-Custom-Flag: on"
              onChange={(event) => setCustomHeaders(event.target.value)}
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
