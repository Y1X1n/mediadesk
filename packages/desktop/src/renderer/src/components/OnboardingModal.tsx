import { useCallback, useEffect, useState } from 'react';
import type {
  AboutDto,
  OnboardingDto,
  OnboardingUpdateInput,
  SecureStatusDto,
  UiError,
} from '../../../shared/ipc';

interface Props {
  onClose(): void;
  onFinished(): void;
}

function errorFromUnknown(error: unknown): UiError {
  return {
    code: 'MD_INTERNAL',
    message: error instanceof Error ? error.message : String(error),
  };
}

const STEP_KEYS: Array<{ key: OnboardingDto['steps'][number]['key']; hint: string }> = [
  { key: 'root', hint: '选择工作区根目录（可跳过，稍后在设置中配置）' },
  { key: 'account', hint: '创建首个账号（可跳过）' },
  { key: 'providers', hint: '导入或配置模型 provider（可跳过）' },
  { key: 'asr', hint: '选择 ASR 模式（云端/本地）' },
  { key: 'consent', hint: '云端 ASR 需显式同意上传音频' },
  { key: 'compliance', hint: '确认平台规则/素材授权由你负责（必选）' },
];

export function OnboardingModal({ onClose, onFinished }: Props) {
  // onClose 由外部控制显示；关闭统一走 onFinished/skip，避免两套状态源。
  void onClose;
  const [view, setView] = useState<OnboardingDto | null>(null);
  const [secure, setSecure] = useState<SecureStatusDto | null>(null);
  const [about, setAbout] = useState<AboutDto | null>(null);
  const [error, setError] = useState<UiError | null>(null);
  const [root, setRoot] = useState('');
  const [accountId, setAccountId] = useState('');
  const [asrMode, setAsrMode] = useState<'cloud' | 'local' | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  // 创建首个账号（引导步骤）：与现有字段独立，不改 API Key 部分。
  const [newAccountId, setNewAccountId] = useState('');
  const [newAccountMode, setNewAccountMode] = useState<1 | 2 | 3>(1);
  const [newAccountName, setNewAccountName] = useState('');
  const [newAccountRole, setNewAccountRole] = useState('');
  const [newAccountAudience, setNewAccountAudience] = useState('');
  const [providersConfigured, setProvidersConfigured] = useState<boolean | null>(null);

  const load = useCallback(async () => {
    const [onboardingResult, secureResult, aboutResult, providersResult] = await Promise.all([
      window.mdesk.onboarding.get(),
      window.mdesk.secure.status(),
      window.mdesk.about(),
      window.mdesk.providers.status(),
    ]);
    if (onboardingResult.ok) {
      setView(onboardingResult.data);
      setRoot(onboardingResult.data.state.root ?? '');
      setAccountId(onboardingResult.data.state.accountId ?? '');
      setAsrMode(onboardingResult.data.state.asrMode);
    } else {
      setError(onboardingResult.error);
    }
    if (secureResult.ok) {
      setSecure(secureResult.data);
    }
    if (aboutResult.ok) {
      setAbout(aboutResult.data);
    }
    if (providersResult.ok) {
      setProvidersConfigured(providersResult.data.configured);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const apply = async (patch: OnboardingUpdateInput): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const result = await window.mdesk.onboarding.update(patch);
      if (result.ok) {
        setView(result.data);
      } else {
        setError(result.error);
      }
    } catch (caught) {
      setError(errorFromUnknown(caught));
    } finally {
      setBusy(false);
    }
  };

  const saveApiKey = async (): Promise<void> => {
    if (apiKey.trim().length === 0) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await window.mdesk.secure.set({ name: 'provider.api_key', value: apiKey.trim() });
      if (result.ok) {
        setSecure(result.data);
        setApiKey('');
        // 保存成功后按 providers.json 是否存在给出下一步提示（而非只说“已加密保存”）。
        const providersResult = await window.mdesk.providers.status();
        const configured = providersResult.ok ? providersResult.data.configured : false;
        setProvidersConfigured(configured);
        const base = result.data.insecure ? '已保存（不安全后端）' : '已加密保存';
        setSaved(configured ? base : `${base}；还需初始化模型配置（点击「一键初始化模型配置」）`);
      } else {
        setError(result.error);
      }
    } catch (caught) {
      setError(errorFromUnknown(caught));
    } finally {
      setBusy(false);
    }
  };

  const bootstrapProviders = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const result = await window.mdesk.providers.bootstrap();
      if (result.ok) {
        setProvidersConfigured(true);
        setSaved(
          result.data.created
            ? `已写入模型配置模板：${result.data.path}（不含密钥；key 由上方加密保存）`
            : `模型配置已存在：${result.data.path}（未覆盖）`,
        );
      } else {
        setError(result.error);
      }
    } catch (caught) {
      setError(errorFromUnknown(caught));
    } finally {
      setBusy(false);
    }
  };

  const exportDiagnostics = async (): Promise<void> => {
    const result = await window.mdesk.diagnostics.export();
    if (result.ok) {
      setSaved(`已导出诊断（${String(result.data.bytes)} 字节）`);
    } else {
      setError(result.error);
    }
  };

  const exportBundle = async (): Promise<void> => {
    const result = await window.mdesk.diagnostics.bundle();
    if (result.ok) {
      setSaved(`已生成诊断包：${result.data.dir}（${String(result.data.files.length)} 个文件）`);
    } else {
      setError(result.error);
    }
  };

  const cleanLogs = async (): Promise<void> => {
    const result = await window.mdesk.logs.clean();
    if (result.ok) {
      setSaved(
        `已清理 ${String(result.data.removed.length)} 个过期日志（保留 ${String(result.data.kept)} 个；最近 5 个任务日志始终保留）`,
      );
    } else {
      setError(result.error);
    }
  };

  const finish = async (skipped: boolean): Promise<void> => {
    await apply({ skipped });
    onFinished();
  };

  const createAccount = async (): Promise<void> => {
    if (newAccountId.trim().length === 0) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await window.mdesk.accounts.create({
        id: newAccountId.trim(),
        mode: newAccountMode,
        ...(newAccountName.trim().length === 0 ? {} : { name: newAccountName.trim() }),
        ...(newAccountRole.trim().length === 0 ? {} : { role: newAccountRole.trim() }),
        ...(newAccountAudience.trim().length === 0 ? {} : { audience: newAccountAudience.trim() }),
      });
      if (result.ok) {
        setNewAccountId('');
        setNewAccountName('');
        setSaved(`已创建账号 ${result.data.accountId}（Mode-${String(result.data.mode)}）`);
      } else {
        setError(result.error);
      }
    } catch (caught) {
      setError(errorFromUnknown(caught));
    } finally {
      setBusy(false);
    }
  };

  const state = view?.state;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" data-testid="onboarding-modal">
      <div className="modal onboarding-modal">
        <header>
          <h2>首次启动设置</h2>
          <span className="muted">可随时跳过；合规确认不可默认勾选</span>
        </header>

        {secure !== null && secure.insecure && (
          <div className="error-panel" data-testid="onboarding-insecure" role="alert">
            <code className="error-code">SECURE_BACKEND_INSECURE</code>
            <p className="error-message">{secure.warning}</p>
          </div>
        )}
        {secure !== null && !secure.available && (
          <div className="error-panel" data-testid="onboarding-unavailable" role="alert">
            <code className="error-code">SECURE_BACKEND_UNAVAILABLE</code>
            <p className="error-message">{secure.warning}</p>
          </div>
        )}

        <ol className="onboarding-steps" data-testid="onboarding-steps">
          {STEP_KEYS.map((step) => {
            const entry = view?.steps.find((candidate) => candidate.key === step.key);
            return (
              <li key={step.key} data-testid="onboarding-step" data-step={step.key}>
                <span className={`step-dot${entry?.done === true ? ' done' : ''}`} aria-hidden="true" />
                <div>
                  <strong>{entry?.label ?? step.key}</strong>
                  <p className="muted">{step.hint}</p>
                </div>
              </li>
            );
          })}
        </ol>

        <div className="onboarding-form">
          <label>
            工作区根目录
            <input
              data-testid="onboarding-root"
              value={root}
              onChange={(event) => setRoot(event.target.value)}
              placeholder="例如 D:\\MediaDesk"
            />
            <button
              type="button"
              className="secondary-button"
              data-testid="onboarding-save-root"
              disabled={busy || root.trim().length === 0}
              onClick={() => void apply({ root: root.trim() })}
            >
              保存根目录
            </button>
          </label>

          <label>
            首个账号 ID
            <input
              data-testid="onboarding-account"
              value={accountId}
              onChange={(event) => setAccountId(event.target.value)}
              placeholder="acc_main"
            />
            <button
              type="button"
              className="secondary-button"
              data-testid="onboarding-save-account"
              disabled={busy || accountId.trim().length === 0}
              onClick={() => void apply({ accountId: accountId.trim() })}
            >
              保存账号
            </button>
          </label>

          <fieldset className="onboarding-account-create" data-testid="onboarding-account-create">
            <legend>创建首个账号（桌面内直接创建）</legend>
            <label>
              账号 ID
              <input
                data-testid="onboarding-create-id"
                value={newAccountId}
                onChange={(event) => setNewAccountId(event.target.value)}
                placeholder="acc_main"
              />
            </label>
            <label>
              模式
              <select
                data-testid="onboarding-create-mode"
                value={String(newAccountMode)}
                onChange={(event) => setNewAccountMode(Number(event.target.value) as 1 | 2 | 3)}
              >
                <option value="1">Mode-1（个人 IP）</option>
                <option value="2">Mode-2（门店/企业）</option>
                <option value="3">Mode-3（矩阵/团队）</option>
              </select>
            </label>
            <label>
              名称（可选）
              <input
                data-testid="onboarding-create-name"
                value={newAccountName}
                onChange={(event) => setNewAccountName(event.target.value)}
                placeholder="门店名/人名"
              />
            </label>
            <label>
              角色（可选）
              <input
                data-testid="onboarding-create-role"
                value={newAccountRole}
                onChange={(event) => setNewAccountRole(event.target.value)}
                placeholder="店主/主理人"
              />
            </label>
            <label>
              受众（可选）
              <input
                data-testid="onboarding-create-audience"
                value={newAccountAudience}
                onChange={(event) => setNewAccountAudience(event.target.value)}
                placeholder="本地顾客"
              />
            </label>
            <button
              type="button"
              className="primary-button"
              data-testid="onboarding-create-account"
              disabled={busy || newAccountId.trim().length === 0}
              onClick={() => void createAccount()}
            >
              创建账号
            </button>
          </fieldset>

          <label>
            ASR 模式
            <select
              data-testid="onboarding-asr"
              value={asrMode ?? ''}
              onChange={(event) => {
                const value = event.target.value === '' ? null : (event.target.value as 'cloud' | 'local');
                setAsrMode(value);
                void apply({ asrMode: value });
              }}
            >
              <option value="">未选择</option>
              <option value="cloud">云端 Whisper</option>
              <option value="local">本地 faster-whisper</option>
            </select>
          </label>

          <label className="checkbox-row">
            <input
              type="checkbox"
              data-testid="onboarding-consent"
              checked={state?.cloudConsent ?? false}
              disabled={state?.asrMode !== 'cloud'}
              onChange={(event) => void apply({ cloudConsent: event.target.checked })}
            />
            同意将音频上传到云端 ASR（仅云端模式）
          </label>

          <label className="checkbox-row">
            <input
              type="checkbox"
              data-testid="onboarding-compliance"
              checked={state?.complianceAccepted ?? false}
              onChange={(event) => void apply({ complianceAccepted: event.target.checked })}
            />
            我已阅读并同意：平台规则、素材授权与合规责任由我承担
          </label>

          <label>
            API Key（可选；加密保存）
            <input
              type="password"
              data-testid="onboarding-api-key"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={secure?.entries.includes('provider.api_key') ? '已保存（输入可覆盖）' : 'sk-...'}
            />
            <button
              type="button"
              className="secondary-button"
              data-testid="onboarding-save-key"
              disabled={busy || apiKey.trim().length === 0}
              onClick={() => void saveApiKey()}
            >
              加密保存
            </button>
          </label>

          <label>
            模型配置（config/providers.json）
            <span className="muted" data-testid="onboarding-providers-status">
              {providersConfigured === null
                ? '检查中…'
                : providersConfigured
                  ? '已存在（不会覆盖）'
                  : '缺失：点击右侧按钮生成最小可用模板（不含密钥）'}
            </span>
            <button
              type="button"
              className="secondary-button"
              data-testid="onboarding-bootstrap-providers"
              disabled={busy || providersConfigured === true}
              onClick={() => void bootstrapProviders()}
            >
              一键初始化模型配置
            </button>
          </label>
        </div>

        {saved !== null && (
          <p className="form-hint" data-testid="onboarding-saved">
            {saved}
          </p>
        )}
        {error !== null && (
          <div className="error-panel" data-testid="onboarding-error" role="alert">
            <code className="error-code">{error.code}</code>
            <p className="error-message">{error.message}</p>
          </div>
        )}

        {about !== null && (
          <details className="onboarding-about" data-testid="onboarding-about">
            <summary>版本与许可（v{about.version}）</summary>
            <ul>
              {about.licenses.map((license) => (
                <li key={license.component}>
                  <strong>{license.component}</strong> · {license.license} — {license.note}
                </li>
              ))}
            </ul>
            <p className="muted" data-testid="about-license">
              {about.licenseLabel}
            </p>
          </details>
        )}

        <footer className="modal-actions">
          <button
            type="button"
            className="secondary-button"
            data-testid="onboarding-diagnostics"
            onClick={() => void exportDiagnostics()}
          >
            导出诊断
          </button>
          <button
            type="button"
            className="secondary-button"
            data-testid="onboarding-diagnostics-bundle"
            onClick={() => void exportBundle()}
          >
            生成诊断包
          </button>
          <button
            type="button"
            className="text-button"
            data-testid="onboarding-logs-clean"
            onClick={() => void cleanLogs()}
          >
            清理过期日志
          </button>
          <button
            type="button"
            className="text-button"
            data-testid="onboarding-skip"
            onClick={() => void finish(true)}
          >
            跳过
          </button>
          <button
            type="button"
            className="primary-button"
            data-testid="onboarding-finish"
            disabled={busy || state?.complianceAccepted !== true}
            onClick={() => void finish(false)}
          >
            完成设置
          </button>
        </footer>
      </div>
    </div>
  );
}
