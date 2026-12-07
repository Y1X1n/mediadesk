import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AccountDto,
  DeconstructReportDto,
  DeconstructVariantDto,
  SheetSummaryDto,
  UiError,
} from '../../../shared/ipc';
import { EstimatedNodeBadge, TimingModeBadge } from './timing';

interface Props {
  accountId: string | null;
  accounts: AccountDto[];
}

const STYLE_LABELS: Record<DeconstructVariantDto['style'], string> = {
  oral: '口语',
  insight: '干货',
  story: '故事',
};

const SCORE_LABELS: Record<string, string> = {
  hook: '钩子',
  structure: '结构',
  reuse: '复用',
  speakability: '口播',
};

function errorFromUnknown(error: unknown): UiError {
  return {
    code: 'MD_INTERNAL',
    message: error instanceof Error ? error.message : String(error),
    remediation: '请重试或检查工作区',
  };
}

export function DeconstructPanel({ accountId, accounts }: Props) {
  const [sheets, setSheets] = useState<SheetSummaryDto[]>([]);
  const [sheetId, setSheetId] = useState('');
  const [report, setReport] = useState<DeconstructReportDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<UiError | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [angleMessage, setAngleMessage] = useState<string | null>(null);
  const [angleBusy, setAngleBusy] = useState(false);

  const account = useMemo(
    () => accounts.find((entry) => entry.id === accountId) ?? null,
    [accounts, accountId],
  );

  const loadSheets = useCallback(async () => {
    if (accountId === null) {
      setSheets([]);
      setSheetId('');
      setReport(null);
      return;
    }
    const response = await window.mdesk.sheets.list({ accountId });
    if (!response.ok) {
      setError(response.error);
      return;
    }
    setSheets(response.data.sheets);
    setSheetId((previous) => {
      if (previous.length > 0 && response.data.sheets.some((sheet) => sheet.sheetId === previous)) {
        return previous;
      }
      return response.data.sheets.find((sheet) => sheet.valid)?.sheetId ?? '';
    });
  }, [accountId]);

  useEffect(() => {
    void loadSheets();
  }, [loadSheets]);

  const loadExisting = useCallback(async () => {
    if (accountId === null || sheetId.length === 0) {
      return;
    }
    setError(null);
    const response = await window.mdesk.deconstruct.read({ accountId, sheetId });
    if (response.ok) {
      setReport(response.data);
      setMessage(response.data.cacheHit ? '已读取缓存报告（7 天内免扣）' : null);
    } else {
      // 尚无报告属正常首跑；不当作错误展示。
      setReport(null);
    }
  }, [accountId, sheetId]);

  useEffect(() => {
    void loadExisting();
  }, [loadExisting]);

  const run = async (): Promise<void> => {
    if (accountId === null || sheetId.length === 0) {
      setMessage('请先选择账号与制片单');
      return;
    }
    setLoading(true);
    setError(null);
    setMessage(null);
    setProgress('正在拆解：逐字稿 → 结构 → 3 版新稿 → 评分…');
    try {
      const response = await window.mdesk.deconstruct.run({ accountId, sheetId });
      if (!response.ok) {
        setError(response.error);
        return;
      }
      setReport(response.data);
      setMessage(
        response.data.cacheHit
          ? '缓存命中（7 天内免扣），已复用上次拆解'
          : `拆解完成：3 版新稿 ${response.data.variants.length} 个${
              response.data.variantFailures.length > 0
                ? `，失败 ${response.data.variantFailures.length} 个`
                : ''
            }`,
      );
    } catch (caught) {
      setError(errorFromUnknown(caught));
    } finally {
      setProgress(null);
      setLoading(false);
    }
  };

  const copy = async (variant: DeconstructVariantDto): Promise<void> => {
    const text = [
      variant.title,
      '',
      variant.hook,
      '',
      variant.bodyMarkdown,
      '',
      variant.cta,
    ].join(String.fromCharCode(10));
    // 桌面端经 main 进程 clipboard（Electron file:// 下 navigator.clipboard 常不可用）。
    const response = await window.mdesk.clipboard.write({ text });
    if (!response.ok) {
      setMessage(`复制失败：${response.error.code}`);
      return;
    }
    setCopied(variant.variantId);
    setTimeout(() => setCopied(null), 2000);
  };

  const addToSheet = async (): Promise<void> => {
    if (accountId === null || sheetId.length === 0) {
      return;
    }
    const response = await window.mdesk.deconstruct.createSheet({
      accountId,
      sheetId,
      goal: 'traffic',
    });
    if (!response.ok) {
      setError(response.error);
      return;
    }
    setMessage(`已加入选题：新建制片单 ${response.data.sheetId}（1_brief）`);
    await loadSheets();
  };

  const validSheets = sheets.filter((sheet) => sheet.valid);

  /**
   * F02 提取角度：先把拆解报告留作参考（幂等），再从报告段落提取候选角度。
   * 定位必须落在报告转写内；无报告/无段落时明确拒绝，不伪造时间轴。
   */
  const extractAngles = async (): Promise<void> => {
    if (accountId === null || sheetId.length === 0) {
      setAngleMessage('请先选择账号与制片单');
      return;
    }
    setAngleBusy(true);
    setAngleMessage(null);
    try {
      const kept = await window.mdesk.director.keepReportReference({ accountId, sheetId });
      if (!kept.ok) {
        setAngleMessage(`${kept.error.code}：${kept.error.message}`);
        return;
      }
      const extracted = await window.mdesk.director.extractAnglesFromReport({
        accountId,
        referenceId: kept.data.referenceId,
        sheetId,
      });
      if (!extracted.ok) {
        setAngleMessage(
          extracted.error.code === 'MD_DIRECTOR_INVALID' ||
            extracted.error.code === 'MD_DECONSTRUCT_REPORT_INVALID'
            ? '该拆解暂无可用转写段落：请先生成拆解报告后再提取角度（不伪造时间轴）'
            : `${extracted.error.code}：${extracted.error.message}`,
        );
        return;
      }
      const { candidates, dropped } = extracted.data;
      const parts = [
        candidates.length === 0
          ? '未提取到可定位的候选角度'
          : `已生成 ${String(candidates.length)} 个候选角度（可在编导讨论页确认保存）`,
        ...(dropped.length > 0 ? [`已丢弃 ${String(dropped.length)} 个定位不可解析的候选`] : []),
      ];
      setAngleMessage(parts.join('；'));
    } finally {
      setAngleBusy(false);
    }
  };

  return (
    <section className="deconstruct-page" data-testid="deconstruct-page" aria-label="视频拆解">
      <div className="radar-header">
        <div>
          <h2>视频拆解</h2>
          <p className="muted">
            {account === null ? '未选择账号' : `${account.displayName} · 授权音视频/逐字稿`}
          </p>
        </div>
        <div className="radar-actions">
          <button
            type="button"
            className="secondary-button"
            data-testid="deconstruct-refresh"
            onClick={() => void loadExisting()}
          >
            读取已有报告
          </button>
          <button
            type="button"
            className="primary-button"
            data-testid="deconstruct-run"
            disabled={loading || accountId === null || sheetId.length === 0}
            onClick={() => void run()}
          >
            {loading ? '拆解中…' : '开始拆解'}
          </button>
        </div>
      </div>

      <div className="deconstruct-form" data-testid="deconstruct-form">
        <label>
          制片单
          <select
            data-testid="deconstruct-sheet"
            value={sheetId}
            onChange={(event) => setSheetId(event.target.value)}
            disabled={accountId === null}
          >
            <option value="">请选择制片单</option>
            {validSheets.map((sheet) => (
              <option key={sheet.sheetId} value={sheet.sheetId}>
                {sheet.sheetId} · {sheet.status}
              </option>
            ))}
          </select>
        </label>
        <p className="muted deconstruct-hint">
          输入为已授权音视频/用户导出字幕（Step 4 asr.json）；不抓取受保护页面。
        </p>
      </div>

      {progress !== null && (
        <div className="deconstruct-progress" data-testid="deconstruct-progress" role="status">
          {progress}
        </div>
      )}
      {message !== null && (
        <p className="form-hint" data-testid="deconstruct-message">
          {message}
        </p>
      )}
      {error !== null && (
        <div className="error-panel" data-testid="deconstruct-error" role="alert">
          <code className="error-code">{error.code}</code>
          <p className="error-message">{error.message}</p>
          {error.remediation !== undefined && (
            <p className="error-remediation">修复建议：{error.remediation}</p>
          )}
          <button
            type="button"
            className="secondary-button"
            data-testid="deconstruct-retry"
            onClick={() => void run()}
          >
            重试
          </button>
        </div>
      )}

      {report !== null && (
        <div className="deconstruct-report" data-testid="deconstruct-report">
          <section className="deconstruct-section" aria-label="钩子与结构">
            <div className="panel-heading">
              <h3>钩子与结构</h3>
              <span className="panel-hint">
                {report.sourceKind} · {report.durationMs}ms · {report.transcriptChars} 字
                {report.cacheHit ? ' · 缓存命中' : ''}
              </span>
            </div>
            {report.timingMode === 'estimated' && (
              <TimingModeBadge mode={report.timingMode} scope="逐字稿" />
            )}
            <p className="deconstruct-hook" data-testid="deconstruct-hook">
              「{report.hook.text}」
              <span className="muted"> — {report.hook.why}</span>
            </p>
            <ol className="deconstruct-structure">
              {report.structure.map((node, index) => (
                <li key={`${node.role}-${index}`} data-testid="deconstruct-structure-node">
                  <strong>{node.role}</strong>
                  <span>
                    {node.start_ms}–{node.end_ms}ms
                  </span>
                  {node.estimated === true && <EstimatedNodeBadge />}
                  <span>{node.summary}</span>
                  <em className="muted">「{node.quote}」</em>
                </li>
              ))}
            </ol>
          </section>

          <section className="deconstruct-section" aria-label="评论痛点与复用">
            <div className="panel-heading">
              <h3>评论痛点 / 复用建议</h3>
              <span className="panel-hint">授权评论 {report.commentsUsed} 条</span>
            </div>
            {report.painPoints.length === 0 ? (
              <p className="muted" data-testid="deconstruct-no-pain-points">
                无授权评论，未生成评论痛点（不编造）。
              </p>
            ) : (
              <ul className="deconstruct-pain-points">
                {report.painPoints.map((point) => (
                  <li key={point.text} data-testid="deconstruct-pain-point">
                    {point.text} <span className="muted">×{point.count}</span>
                  </li>
                ))}
              </ul>
            )}
            <ul className="deconstruct-reuse">
              {report.reuseSuggestions.map((suggestion) => (
                <li key={suggestion}>{suggestion}</li>
              ))}
            </ul>
          </section>

          {report.score !== null && (
            <section className="deconstruct-section" aria-label="评分">
              <div className="panel-heading">
                <h3>可解释评分</h3>
                <span className="panel-hint" data-testid="deconstruct-score-total">
                  总分 {report.score.total}/100
                </span>
              </div>
              <div className="deconstruct-score-grid" data-testid="deconstruct-score">
                {report.score.items.map((item) => (
                  <div className="deconstruct-score-item" data-testid="deconstruct-score-item" key={item.key}>
                    <strong>{SCORE_LABELS[item.key] ?? item.key}</strong>
                    <span>{item.score}/25</span>
                    <p className="muted">{item.reason}</p>
                  </div>
                ))}
              </div>
              <p className="muted" data-testid="deconstruct-score-disclaimer">
                {report.score.disclaimer}
              </p>
            </section>
          )}

          <section className="deconstruct-section" aria-label="3 版新稿">
            <div className="panel-heading">
              <h3>3 版新稿</h3>
              <span className="panel-hint">
                {report.variants.length} 版
                {report.variantFailures.length > 0 ? ` · ${report.variantFailures.length} 版失败` : ''}
              </span>
            </div>
            {report.variantFailures.length > 0 && (
              <ul className="deconstruct-failures" data-testid="deconstruct-variant-failures">
                {report.variantFailures.map((failure) => (
                  <li key={`${failure.variantId}-${failure.code}`}>
                    {STYLE_LABELS[failure.style]}（{failure.variantId}）失败：{failure.code}
                  </li>
                ))}
              </ul>
            )}
            {report.variants.length === 0 ? (
              <p className="muted" data-testid="deconstruct-no-variants">
                尚未生成 3 版新稿。
              </p>
            ) : (
              <div className="deconstruct-variants">
                {report.variants.map((variant) => (
                  <article
                    className="deconstruct-variant"
                    data-testid="deconstruct-variant"
                    data-variant-id={variant.variantId}
                    key={variant.variantId}
                  >
                    <header>
                      <span className="deconstruct-style-badge">{STYLE_LABELS[variant.style]}</span>
                      <strong>{variant.title}</strong>
                    </header>
                    <p className="deconstruct-variant-hook">{variant.hook}</p>
                    <pre className="deconstruct-variant-body">{variant.bodyMarkdown}</pre>
                    <p className="deconstruct-variant-cta">{variant.cta}</p>
                    <footer>
                      <span className="muted">
                        约 {variant.estimatedDurationSec}s · 去 AI 味
                        {variant.deaiPassed ? '通过' : '未通过'}
                      </span>
                      <button
                        type="button"
                        className="secondary-button"
                        data-testid="deconstruct-copy"
                        onClick={() => void copy(variant)}
                      >
                        {copied === variant.variantId ? '已复制' : '复制'}
                      </button>
                    </footer>
                  </article>
                ))}
              </div>
            )}
          </section>

          <div className="deconstruct-footer">
            <button
              type="button"
              className="primary-button"
              data-testid="deconstruct-add-to-sheet"
              onClick={() => void addToSheet()}
            >
              加入选题（新建制片单）
            </button>
            <button
              type="button"
              className="secondary-button"
              data-testid="deconstruct-extract-angle"
              disabled={angleBusy || accountId === null || sheetId.length === 0}
              onClick={() => void extractAngles()}
            >
              {angleBusy ? '提取中…' : '提取角度'}
            </button>
            <span className="muted">{report.disclaimer}</span>
          </div>
          {angleMessage !== null && (
            <p className="form-hint" data-testid="deconstruct-angle-message">
              {angleMessage}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
