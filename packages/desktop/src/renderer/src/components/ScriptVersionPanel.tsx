import { useCallback, useEffect, useState } from 'react';
import type { ScriptVersionDto, UiError } from '../../../shared/ipc';

interface Props {
  accountId: string;
  sheetId: string;
  onRefresh?: () => void;
}

const ORIGIN_LABELS: Record<ScriptVersionDto['origin'], string> = {
  model: '模型初稿',
  human: '人工修改',
};

/**
 * F06 脚本版本面板：保留模型初稿 / 人工修改 / 选定稿三态；
 * 人工修改可保存为新版本；选定定稿前检测已确认事实改动，需显式确认复核；
 * 可导出提词稿纯文本。
 */
export function ScriptVersionPanel({ accountId, sheetId, onRefresh }: Props) {
  const [versions, setVersions] = useState<ScriptVersionDto[]>([]);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [finalized, setFinalized] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<UiError | null>(null);
  const [factWarning, setFactWarning] = useState<{
    versionId: string;
    changes: Array<{ fact: string; missing_numbers: string[] }>;
  } | null>(null);
  const [teleprompter, setTeleprompter] = useState<string | null>(null);

  const load = useCallback(async () => {
    const response = await window.mdesk.scriptVersion.list({ accountId, sheetId });
    if (response.ok) {
      setVersions(response.data.versions);
      setSelectedVersionId(response.data.selectedVersionId);
      setFinalized(response.data.finalized);
    }
  }, [accountId, sheetId]);

  useEffect(() => {
    void load();
  }, [load]);

  const recordHuman = async (): Promise<void> => {
    if (draft.trim().length === 0) {
      setError({ code: 'MD_SCRIPT_VERSION_INVALID', message: '人工稿不能为空' });
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const response = await window.mdesk.scriptVersion.recordHuman({
        accountId,
        sheetId,
        content: draft,
        author: 'editor',
      });
      if (!response.ok) {
        setError(response.error);
        return;
      }
      setDraft('');
      if (response.data.factChanges.length > 0) {
        setMessage(
          `已保存人工稿（${response.data.version.versionId}）；注意：${String(
            response.data.factChanges.length,
          )} 条已确认事实被改动，定稿前需复核`,
        );
      } else {
        setMessage(`已保存人工稿：${response.data.version.versionId}`);
      }
      await load();
      onRefresh?.();
    } finally {
      setBusy(false);
    }
  };

  const select = async (versionId: string, confirmFacts = false): Promise<void> => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const response = await window.mdesk.scriptVersion.select({
        accountId,
        sheetId,
        versionId,
        ...(confirmFacts ? { confirmFacts: true } : {}),
      });
      if (!response.ok) {
        if (response.error.code === 'MD_SCRIPT_FACT_REVIEW_REQUIRED') {
          const changes =
            (response.error as UiError & { details?: { changes?: Array<{ fact: string; missing_numbers: string[] }> } })
              .details?.changes ?? [];
          setFactWarning({ versionId, changes });
          setError(response.error);
          return;
        }
        setError(response.error);
        return;
      }
      setFactWarning(null);
      setSelectedVersionId(response.data.version.versionId);
      setFinalized(true);
      setMessage(`已定稿：${response.data.version.versionId}（${ORIGIN_LABELS[response.data.version.origin]}）`);
      await load();
      onRefresh?.();
    } finally {
      setBusy(false);
    }
  };

  const exportTeleprompter = async (versionId: string): Promise<void> => {
    const response = await window.mdesk.scriptVersion.teleprompter({ accountId, sheetId, versionId });
    if (!response.ok) {
      setError(response.error);
      return;
    }
    setTeleprompter(response.data.text);
    await window.mdesk.clipboard.write({ text: response.data.text });
    setMessage('提词稿已复制到剪贴板');
  };

  return (
    <section className="script-version-panel" data-testid="script-version-panel" aria-label="脚本版本与定稿">
      <div className="panel-heading">
        <h3>脚本版本与定稿</h3>
        <span className="panel-hint">
          {finalized ? `已定稿 ${selectedVersionId ?? ''}` : '未定稿'} · {versions.length} 个版本
        </span>
      </div>
      {error !== null && (
        <div className="error-panel" data-testid="script-version-error" role="alert">
          <code className="error-code">{error.code}</code>
          <p className="error-message">{error.message}</p>
        </div>
      )}
      {message !== null && <p className="form-hint" data-testid="script-version-message">{message}</p>}
      {factWarning !== null && (
        <div className="error-panel" data-testid="script-version-fact-warning" role="alert">
          <p>已确认事实被改动，需复核后再定稿：</p>
          <ul>
            {factWarning.changes.map((change) => (
              <li key={change.fact}>
                {change.fact}（缺失：{change.missing_numbers.join('、')}）
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="secondary-button"
            data-testid="script-version-confirm-facts"
            disabled={busy}
            onClick={() => void select(factWarning.versionId, true)}
          >
            已核对，确认定稿
          </button>
        </div>
      )}
      {versions.length === 0 ? (
        <p className="muted" data-testid="script-version-empty">
          尚无脚本版本；先「生成 3 版脚本」或粘贴人工稿保存。
        </p>
      ) : (
        <ul className="script-version-list" data-testid="script-version-list">
          {versions.map((version) => (
            <li
              key={version.versionId}
              data-testid="script-version-item"
              data-version-id={version.versionId}
              className={version.finalized ? 'active' : undefined}
            >
              <code>{version.versionId}</code>
              <span className="status-badge">{ORIGIN_LABELS[version.origin]}</span>
              <span className="muted">rev{version.revision}</span>
              {version.finalized && <strong>★ 定稿</strong>}
              <button
                type="button"
                className="secondary-button"
                data-testid="script-version-select"
                disabled={busy || version.finalized}
                onClick={() => void select(version.versionId)}
              >
                选定定稿
              </button>
              <button
                type="button"
                className="text-button"
                data-testid="script-version-teleprompter"
                onClick={() => void exportTeleprompter(version.versionId)}
              >
                导出提词稿
              </button>
            </li>
          ))}
        </ul>
      )}
      <label>
        人工修改（保存为新版本）
        <textarea
          data-testid="script-version-draft"
          value={draft}
          rows={4}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="粘贴或编辑人工稿，保存后成为 human 版本，不会被模型迟到结果覆盖。"
        />
      </label>
      <button
        type="button"
        className="secondary-button"
        data-testid="script-version-save-human"
        disabled={busy}
        onClick={() => void recordHuman()}
      >
        保存人工稿
      </button>
      {teleprompter !== null && (
        <pre className="script-teleprompter" data-testid="script-version-teleprompter-text">
          {teleprompter}
        </pre>
      )}
    </section>
  );
}
