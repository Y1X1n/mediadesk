import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AccountDto,
  RewriteReportDto,
  RewriteRiskDto,
  RewriteStyle,
  RewriteVariantDto,
  SheetSummaryDto,
  UiError,
} from '../../../shared/ipc';

interface Props {
  accountId: string | null;
  accounts: AccountDto[];
}

const STYLE_LABELS: Record<RewriteStyle, string> = {
  oral: '口语',
  insight: '干货',
  story: '故事',
};

const RISK_LABELS: Record<RewriteRiskDto['category'], string> = {
  violation: '违规',
  superlative: '极限词',
  diversion: '导流',
  rate_limit: '限流',
  duplicate: '重复',
};

const SCORE_LABELS: Record<string, string> = {
  hook: '钩子',
  resonance: '共鸣',
  speakability: '口播',
  structure: '结构',
};

const SIX_POINT_LABELS: Array<{ key: keyof RewriteReportDto['sixPoint']; label: string }> = [
  { key: 'hook', label: '钩子' },
  { key: 'pain', label: '痛点' },
  { key: 'solution', label: '方案' },
  { key: 'evidence', label: '证据' },
  { key: 'turn', label: '转折' },
  { key: 'action', label: '行动' },
];

function errorFromUnknown(error: unknown): UiError {
  return {
    code: 'MD_INTERNAL',
    message: error instanceof Error ? error.message : String(error),
    remediation: '请重试或检查工作区',
  };
}

export function RewritePanel({ accountId, accounts }: Props) {
  const [sheets, setSheets] = useState<SheetSummaryDto[]>([]);
  const [sheetId, setSheetId] = useState('');
  const [report, setReport] = useState<RewriteReportDto | null>(null);
  const [sourceText, setSourceText] = useState('');
  const [useSource, setUseSource] = useState(false);
  const [selectedStyle, setSelectedStyle] = useState<RewriteStyle>('oral');
  const [selectedTitle, setSelectedTitle] = useState(0);
  const [selectedTopic, setSelectedTopic] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<UiError | null>(null);
  const [message, setMessage] = useState<string | null>(null);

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
    const response = await window.mdesk.rewrite.read({ accountId, sheetId });
    if (response.ok) {
      setReport(response.data);
      setSelectedTitle(0);
    } else {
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
    if (useSource && sourceText.trim().length === 0) {
      setMessage('请输入待改写原文，或关闭「使用自定义原文」');
      return;
    }
    setLoading(true);
    setError(null);
    setMessage(null);
    setProgress('正在改写：六点拆解 → 3 版 → 过检 → 评分 → 标题/话题…');
    try {
      const response = await window.mdesk.rewrite.run({
        accountId,
        sheetId,
        ...(useSource && sourceText.trim().length > 0 ? { sourceText: sourceText.trim() } : {}),
      });
      if (!response.ok) {
        setError(response.error);
        return;
      }
      setReport(response.data);
      setSelectedTitle(0);
      setMessage(
        response.data.cacheHit
          ? '缓存命中（7 天内免扣），已复用上次改写'
          : `改写完成：${response.data.variants.length} 版 · 评分 ${response.data.score.total}/100`,
      );
    } catch (caught) {
      setError(errorFromUnknown(caught));
    } finally {
      setProgress(null);
      setLoading(false);
    }
  };

  const importFromDeconstruct = async (): Promise<void> => {
    if (accountId === null || sheetId.length === 0) {
      return;
    }
    const response = await window.mdesk.rewrite.deconstructSource({ accountId, sheetId });
    if (!response.ok) {
      setError(response.error);
      return;
    }
    setSourceText(response.data.text);
    setUseSource(true);
    setMessage('已载入拆解逐字稿作为改写原文（授权输入）');
  };

  const finalize = async (force = false): Promise<void> => {
    if (accountId === null || sheetId.length === 0 || report === null) {
      return;
    }
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const response = await window.mdesk.rewrite.finalize({
        accountId,
        sheetId,
        style: selectedStyle,
        titleIndex: selectedTitle,
        ...(force ? { force: true } : {}),
      });
      if (!response.ok) {
        // 已推进后覆盖不同版本：需用户显式确认（force），不静默覆盖。
        setError(
          response.error.code === 'MD_REWRITE_FINALIZE_LOCKED'
            ? {
                ...response.error,
                remediation: `${response.error.remediation ?? ''}；确认覆盖请点击「强制覆盖定稿」`,
              }
            : response.error,
        );
        return;
      }
      // 不把绝对路径回显到渲染层，仅展示相对产物名。
      setMessage(
        `已定稿「${response.data.title}」（${STYLE_LABELS[selectedStyle]}版）→ script_final.md`,
      );
      await loadExisting();
      await loadSheets();
    } catch (caught) {
      setError(errorFromUnknown(caught));
    } finally {
      setLoading(false);
    }
  };

  const copyVariant = async (variant: RewriteVariantDto): Promise<void> => {
    const text = [
      report?.titles[selectedTitle]?.title ?? variant.styleLabel,
      '',
      variant.bodyMarkdown,
    ].join(String.fromCharCode(10));
    const response = await window.mdesk.clipboard.write({ text });
    setMessage(response.ok ? '已复制到剪贴板' : `复制失败：${response.error.code}`);
  };

  const validSheets = sheets.filter((sheet) => sheet.valid);
  const currentVariant = report?.variants.find((variant) => variant.style === selectedStyle) ?? null;

  return (
    <section className="rewrite-page" data-testid="rewrite-page" aria-label="文案改写">
      <div className="radar-header">
        <div>
          <h2>文案改写</h2>
          <p className="muted">
            {account === null ? '未选择账号' : `${account.displayName} · 六点改写/评论融合/过检/评分`}
          </p>
        </div>
        <div className="radar-actions">
          <button
            type="button"
            className="secondary-button"
            data-testid="rewrite-refresh"
            onClick={() => void loadExisting()}
          >
            读取已有报告
          </button>
          <button
            type="button"
            className="primary-button"
            data-testid="rewrite-run"
            disabled={loading || accountId === null || sheetId.length === 0}
            onClick={() => void run()}
          >
            {loading ? '改写中…' : '开始改写'}
          </button>
        </div>
      </div>

      <div className="rewrite-form" data-testid="rewrite-form">
        <label>
          制片单
          <select
            data-testid="rewrite-sheet"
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
        <label className="checkbox-row">
          <input
            type="checkbox"
            data-testid="rewrite-use-source"
            checked={useSource}
            onChange={(event) => setUseSource(event.target.checked)}
          />
          使用自定义原文
        </label>
        <button
          type="button"
          className="secondary-button"
          data-testid="rewrite-import-deconstruct"
          onClick={() => void importFromDeconstruct()}
        >
          从拆解报告导入
        </button>
      </div>
      {useSource && (
        <textarea
          className="rewrite-source"
          data-testid="rewrite-source"
          value={sourceText}
          maxLength={20_000}
          placeholder="粘贴对标稿/授权原文；数字与事实会作为改写基线"
          onChange={(event) => setSourceText(event.target.value)}
        />
      )}

      {progress !== null && (
        <div className="deconstruct-progress" data-testid="rewrite-progress" role="status">
          {progress}
        </div>
      )}
      {message !== null && (
        <p className="form-hint" data-testid="rewrite-message">
          {message}
        </p>
      )}
      {error !== null && (
        <div className="error-panel" data-testid="rewrite-error" role="alert">
          <code className="error-code">{error.code}</code>
          <p className="error-message">{error.message}</p>
          {error.remediation !== undefined && (
            <p className="error-remediation">修复建议：{error.remediation}</p>
          )}
          <button
            type="button"
            className="secondary-button"
            data-testid="rewrite-retry"
            onClick={() => void run()}
          >
            重试
          </button>
        </div>
      )}

      {report !== null && (
        <div className="rewrite-report" data-testid="rewrite-report">
          <section className="deconstruct-section" aria-label="六点结构">
            <div className="panel-heading">
              <h3>六点结构</h3>
              <span className="panel-hint">
                {report.sourceKind === 'sheet' ? 'sheet core_story' : '授权原文'} · 授权评论{' '}
                {report.commentsUsed} 条{report.cacheHit ? ' · 缓存命中' : ''}
              </span>
            </div>
            <div className="rewrite-six-point" data-testid="rewrite-six-point">
              {SIX_POINT_LABELS.map(({ key, label }) => (
                <div className="rewrite-point" data-testid="rewrite-point" key={key}>
                  <strong>{label}</strong>
                  <p>{report.sixPoint[key]}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="deconstruct-section" aria-label="过检与评分">
            <div className="panel-heading">
              <h3>过检 / 评分</h3>
              <span className="panel-hint" data-testid="rewrite-score-total">
                评分 {report.score.total}/100
              </span>
            </div>
            <div
              className={`rewrite-review ${report.review.passed ? 'passed' : 'has-risk'}`}
              data-testid="rewrite-review"
            >
              <strong>
                过检：{report.review.passed ? '未发现本地风险' : `${report.review.risks.length} 项风险`}
              </strong>
              {report.review.risks.length > 0 && (
                <ul className="rewrite-risks" data-testid="rewrite-risk-list">
                  {report.review.risks.map((risk, index) => (
                    <li key={`${risk.category}-${index}`} data-testid="rewrite-risk">
                      <span className="rewrite-risk-badge">{RISK_LABELS[risk.category]}</span>
                      <span className="muted">「{risk.excerpt}」</span>
                      <span>{risk.suggestion}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="muted" data-testid="rewrite-review-disclaimer">
                {report.review.disclaimer}
              </p>
            </div>
            <div className="deconstruct-score-grid" data-testid="rewrite-score">
              {report.score.items.map((item) => (
                <div className="deconstruct-score-item" data-testid="rewrite-score-item" key={item.key}>
                  <strong>{SCORE_LABELS[item.key] ?? item.key}</strong>
                  <span>{item.score}/25</span>
                  <p className="muted">{item.reason}</p>
                </div>
              ))}
            </div>
            <p className="muted" data-testid="rewrite-score-disclaimer">
              {report.score.disclaimer}
            </p>
          </section>

          <section className="deconstruct-section" aria-label="3 版并列">
            <div className="panel-heading">
              <h3>3 版对比</h3>
              <span className="panel-hint">点击选择要定稿的版本</span>
            </div>
            <div className="rewrite-variants">
              {report.variants.map((variant) => (
                <button
                  type="button"
                  key={variant.style}
                  className={`rewrite-variant${selectedStyle === variant.style ? ' selected' : ''}`}
                  data-testid="rewrite-variant"
                  data-style={variant.style}
                  aria-pressed={selectedStyle === variant.style}
                  onClick={() => setSelectedStyle(variant.style)}
                >
                  <header>
                    <span className="deconstruct-style-badge">{variant.styleLabel}</span>
                    <span className="muted">
                      约 {variant.estimatedDurationSec}s · 去 AI 味{variant.deaiPassed ? '通过' : '未通过'}
                    </span>
                  </header>
                  <pre className="deconstruct-variant-body">{variant.bodyMarkdown}</pre>
                  <span className="text-button">复制此版</span>
                </button>
              ))}
            </div>
            {currentVariant !== null && (
              <div className="rewrite-variant-actions">
                <button
                  type="button"
                  className="secondary-button"
                  data-testid="rewrite-copy"
                  onClick={() => void copyVariant(currentVariant)}
                >
                  复制选中版本
                </button>
              </div>
            )}
          </section>

          <section className="deconstruct-section" aria-label="标题与话题">
            <div className="panel-heading">
              <h3>标题 / 话题</h3>
              <span className="panel-hint">定稿使用选中的标题</span>
            </div>
            <ul className="rewrite-titles" data-testid="rewrite-titles">
              {report.titles.map((title, index) => (
                <li key={title.title}>
                  <label className="rewrite-title-option">
                    <input
                      type="radio"
                      name="rewrite-title"
                      data-testid="rewrite-title-option"
                      checked={selectedTitle === index}
                      onChange={() => setSelectedTitle(index)}
                    />
                    {title.title}
                    <span className="muted">（{title.style}）</span>
                  </label>
                </li>
              ))}
            </ul>
            <div className="rewrite-topics" data-testid="rewrite-topics">
              {report.topics.map((topic) => (
                <button
                  type="button"
                  key={topic.topic}
                  className={`topic-chip${selectedTopic === topic.topic ? ' selected' : ''}`}
                  data-testid="rewrite-topic"
                  onClick={() => setSelectedTopic(topic.topic)}
                >
                  #{topic.topic}
                </button>
              ))}
            </div>
          </section>

          <section className="deconstruct-section" aria-label="积分明细">
            <div className="panel-heading">
              <h3>积分</h3>
              <span className="panel-hint" data-testid="rewrite-credits-balance">
                余额 {report.credits.balance}
                {report.credits.cacheHit ? ' · 本次缓存命中免扣' : ''}
              </span>
            </div>
            {report.credits.recent.length === 0 ? (
              <p className="muted">暂无积分明细</p>
            ) : (
              <ul className="rewrite-credit-list" data-testid="rewrite-credit-list">
                {report.credits.recent.map((entry) => (
                  <li key={entry.transactionId} data-testid="rewrite-credit-entry">
                    <span>{entry.type}</span>
                    <span>{entry.units > 0 ? `-${entry.units}` : '0'}</span>
                    <span className="muted">余额 {entry.balanceAfter}</span>
                    <span className="muted">{entry.note}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="muted">{report.credits.disclaimer}</p>
          </section>

          <div className="deconstruct-footer">
            <button
              type="button"
              className="primary-button"
              data-testid="rewrite-finalize"
              disabled={loading}
              onClick={() => void finalize()}
            >
              定稿写入 script_final.md
            </button>
            {error?.code === 'MD_REWRITE_FINALIZE_LOCKED' && (
              <button
                type="button"
                className="secondary-button"
                data-testid="rewrite-finalize-force"
                disabled={loading}
                onClick={() => void finalize(true)}
              >
                强制覆盖定稿
              </button>
            )}
            <span className="muted">
              定稿前不会推进状态；风险提示不代表平台审核结论。
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
