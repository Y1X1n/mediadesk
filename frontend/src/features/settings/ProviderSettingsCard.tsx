import { Icon } from '../../components/Icons';
import { Button } from '../../components/ui/Button';
import type { ToastApi } from '../../components/ui/Toast';
import { errorMessage, unwrap } from '../../lib/api';
import type { ProviderCardDto, ProviderOAuthEventDto } from '../../shared/types';
import type { TestResult } from '../../pages/SettingsPage';

interface ProviderSettingsCardModel {
  provider: ProviderCardDto;
  toggleHidden: (provider: ProviderCardDto) => Promise<void>;
  setDeleteTarget: React.Dispatch<React.SetStateAction<ProviderCardDto | null>>;
  oauthBusy: boolean;
  refreshCatalog: () => Promise<void>;
  toast: ToastApi;
  oauthProvider: ProviderCardDto | null;
  setOauthProvider: React.Dispatch<React.SetStateAction<ProviderCardDto | null>>;
  setOauthEvent: React.Dispatch<React.SetStateAction<ProviderOAuthEventDto | null>>;
  setOauthBusy: React.Dispatch<React.SetStateAction<boolean>>;
  oauthOnly: boolean;
  keyVisible: Record<string, boolean>;
  keyInputs: Record<string, string>;
  setKeyInputs: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setKeyVisible: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  saveKey: (provider: ProviderCardDto) => Promise<void>;
  headersInputs: Record<string, string>;
  serializeHeaderLines: (headers: Record<string, string>) => string;
  setHeadersInputs: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  saveHeaders: (provider: ProviderCardDto) => Promise<void>;
  overrideInputs: Record<string, string>;
  setOverrideInputs: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  saveOverride: (provider: ProviderCardDto) => Promise<void>;
  protocolInputs: Record<string, string>;
  setProtocolInputs: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  PROTOCOL_LABELS: Record<string, string>;
  saveProtocol: (provider: ProviderCardDto) => Promise<void>;
  testingId: string | null;
  testProvider: (provider: ProviderCardDto) => Promise<void>;
  result: TestResult;
  applyModels: (provider: ProviderCardDto, next: string[]) => Promise<void>;
  selectedProvider: ProviderCardDto;
  discoverQuery: string;
  setDiscoverQuery: React.Dispatch<React.SetStateAction<string>>;
  addManualModel: (provider: ProviderCardDto) => Promise<void>;
  discoveringId: string | null;
  discoverModels: (provider: ProviderCardDto) => Promise<void>;
  discovered: string[];
}

export function ProviderSettingsCard({ model }: { model: ProviderSettingsCardModel }) {
  const { provider, toggleHidden, setDeleteTarget, oauthBusy, refreshCatalog, toast, oauthProvider, setOauthProvider, setOauthEvent, setOauthBusy, oauthOnly, keyVisible, keyInputs, setKeyInputs, setKeyVisible, saveKey, headersInputs, serializeHeaderLines, setHeadersInputs, saveHeaders, overrideInputs, setOverrideInputs, saveOverride, protocolInputs, setProtocolInputs, PROTOCOL_LABELS, saveProtocol, testingId, testProvider, result, applyModels, selectedProvider, discoverQuery, setDiscoverQuery, addManualModel, discoveringId, discoverModels, discovered } = model;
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
                  ? '已配置'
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
                  aria-label={`${provider.name} API Key`} data-testid={`provider-key-${provider.id}`}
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
              <label htmlFor={`provider-headers-${provider.id}`} className="field-label">Headers（每行一个 Name: Value）</label>
              <textarea
                className="textarea"
                rows={2}
                id={`provider-headers-${provider.id}`} data-testid={`provider-headers-${provider.id}`}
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
          <label htmlFor={`provider-override-baseurl-${provider.id}`} className="field-label">Base URL</label>
          <div className="row">
            <input
              className="input"
              style={{ flex: 1, minWidth: 180 }}
              id={`provider-override-baseurl-${provider.id}`} data-testid={`provider-override-baseurl-${provider.id}`}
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
          <label htmlFor={`provider-protocol-${provider.id}`} className="field-label">API 协议</label>
          {provider.kind === 'custom' ? (
            <div className="row">
              <select
                className="select"
                id={`provider-protocol-${provider.id}`} data-testid={`provider-protocol-${provider.id}`}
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
            disabled={testingId !== null || !!keyInputs[provider.id]?.trim()}
            title="使用已保存的配置测试，可能产生模型用量"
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
            aria-label={`${provider.name} 搜索或添加模型`}
            data-testid={`provider-model-search-${provider.id}`}
            placeholder="搜索已发现模型，或输入新模型 ID 回车添加"
            value={provider.id === selectedProvider?.id ? discoverQuery : ''}
            onChange={(event) => setDiscoverQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && !event.repeat) void addManualModel(provider);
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
}
