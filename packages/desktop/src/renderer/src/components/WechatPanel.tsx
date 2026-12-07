import { useCallback, useEffect, useState } from 'react';
import type {
  AccountDto,
  SheetSummaryDto,
  UiError,
  WechatArticlePreviewDto,
  WechatCredentialStatusDto,
  WechatPublishProgressDto,
  WechatPublishResultDto,
} from '../../../shared/ipc';
import {
  deriveWechatButtons,
  describeWechatProgress,
  describeWechatReadback,
  wechatErrorMessage,
} from './wechat-ui';

interface Props {
  accountId: string | null;
  accounts: AccountDto[];
}

type PublishAction = 'draft' | 'publish';

function errorFromUnknown(error: unknown): UiError {
  return {
    code: 'MD_INTERNAL',
    message: error instanceof Error ? error.message : String(error),
    remediation: '请重试或检查工作区',
  };
}

function coverDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * 公众号发布页（V22-WX3）：预览 CLI 画布生成的草稿 → 推送草稿/提交发布 → 回读校验。
 * 渲染进程不接触 AppSecret；密钥只在 main 读取 safeStorage/环境变量。
 */
export function WechatPanel({ accountId, accounts }: Props) {
  const [credential, setCredential] = useState<WechatCredentialStatusDto | null>(null);
  const [credentialError, setCredentialError] = useState<UiError | null>(null);
  const [sheets, setSheets] = useState<SheetSummaryDto[]>([]);
  const [sheetId, setSheetId] = useState('');
  const [sheetsLoading, setSheetsLoading] = useState(false);
  const [article, setArticle] = useState<WechatArticlePreviewDto | null>(null);
  const [articleError, setArticleError] = useState<UiError | null>(null);
  const [articleLoading, setArticleLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<WechatPublishProgressDto | null>(null);
  const [result, setResult] = useState<WechatPublishResultDto | null>(null);
  const [publishError, setPublishError] = useState<UiError | null>(null);
  const [lastAction, setLastAction] = useState<PublishAction>('draft');
  const [copied, setCopied] = useState(false);

  const account = accounts.find((entry) => entry.id === accountId) ?? null;

  const loadStatus = useCallback(async () => {
    if (accountId === null) {
      setCredential(null);
      setCredentialError(null);
      return;
    }
    const response = await window.mdesk.wechat.status({ accountId });
    if (response.ok) {
      setCredential(response.data);
      setCredentialError(null);
    } else {
      setCredential(null);
      setCredentialError(response.error);
    }
  }, [accountId]);

  const loadSheets = useCallback(async () => {
    if (accountId === null) {
      setSheets([]);
      setSheetId('');
      return;
    }
    setSheetsLoading(true);
    const response = await window.mdesk.sheets.list({ accountId });
    if (response.ok) {
      const valid = response.data.sheets.filter((sheet) => sheet.valid);
      setSheets(valid);
      setSheetId((previous) =>
        valid.some((sheet) => sheet.sheetId === previous)
          ? previous
          : (valid[0]?.sheetId ?? ''),
      );
    } else {
      setSheets([]);
      setSheetId('');
      setArticleError(response.error);
    }
    setSheetsLoading(false);
  }, [accountId]);

  const loadArticle = useCallback(async () => {
    if (accountId === null || sheetId.length === 0) {
      setArticle(null);
      setArticleError(null);
      return;
    }
    setArticleLoading(true);
    setArticle(null);
    setArticleError(null);
    const response = await window.mdesk.wechat.read({ accountId, sheetId });
    if (response.ok) {
      setArticle(response.data);
    } else {
      setArticle(null);
      setArticleError(response.error);
    }
    setArticleLoading(false);
  }, [accountId, sheetId]);

  useEffect(() => {
    void loadStatus();
    void loadSheets();
  }, [loadStatus, loadSheets]);

  useEffect(() => {
    setResult(null);
    setPublishError(null);
    setProgress(null);
    void loadArticle();
  }, [loadArticle]);

  useEffect(() => {
    const unsubscribe = window.mdesk.wechat.onProgress((event) => {
      if (event.accountId === accountId && event.sheetId === sheetId) {
        setProgress(event);
      }
    });
    return unsubscribe;
  }, [accountId, sheetId]);

  const buttons = deriveWechatButtons({ credential, article, busy });
  const progressView = progress === null ? null : describeWechatProgress(progress);
  const readbackLines = result === null ? [] : describeWechatReadback(result);
  const error = publishError ?? credentialError;

  const runPublish = async (action: PublishAction) => {
    if (accountId === null || sheetId.length === 0) {
      return;
    }
    setLastAction(action);
    setBusy(true);
    setPublishError(null);
    setResult(null);
    setCopied(false);
    setProgress({
      accountId,
      sheetId,
      step: 'read',
      label: '读取文章',
    });
    try {
      const response = await window.mdesk.wechat.publish({ accountId, sheetId, action });
      if (response.ok) {
        setResult(response.data);
        setArticle((previous) =>
          previous === null
            ? previous
            : {
                ...previous,
                status: response.data.status,
                draftMediaId: response.data.draftMediaId,
                coverMediaId: response.data.coverMediaId,
                publishId: response.data.publishId,
                readbackUrl: response.data.readback?.articleUrl ?? previous.readbackUrl,
              },
        );
      } else {
        setPublishError(response.error);
      }
    } catch (caught) {
      setPublishError(errorFromUnknown(caught));
    } finally {
      setBusy(false);
    }
  };

  const copyDiagnostics = async () => {
    if (error === null) {
      return;
    }
    const response = await window.mdesk.clipboard.write({ text: wechatErrorMessage(error) });
    setCopied(response.ok);
  };

  if (accountId === null) {
    return (
      <section className="wechat-page" data-testid="wechat-page" aria-label="公众号发布">
        <div className="empty-state" data-testid="wechat-empty-account">
          <h2>先选择账号</h2>
          <p>公众号草稿按账号隔离；在左侧或看板选择账号后进入发布。</p>
        </div>
      </section>
    );
  }

  return (
    <section className="wechat-page" data-testid="wechat-page" aria-label="公众号发布">
      <header className="wechat-toolbar">
        <div>
          <h2>公众号草稿发布</h2>
          <p>
            账号：{account?.displayName ?? accountId} · 预览 2.35:1 封面与正文，推送草稿或提交发布；发布结果需回读校验，提交成功不等于完成。
          </p>
        </div>
        <label className="wechat-sheet-select">
          <span>制片单</span>
          <select
            value={sheetId}
            data-testid="wechat-sheet-select"
            disabled={sheetsLoading || sheets.length === 0 || busy}
            onChange={(event) => setSheetId(event.target.value)}
          >
            {sheets.length === 0 && <option value="">暂无制片单</option>}
            {sheets.map((sheet) => (
              <option key={sheet.sheetId} value={sheet.sheetId}>
                {sheet.sheetId} · {sheet.status}
              </option>
            ))}
          </select>
        </label>
      </header>

      <div className="wechat-grid">
        <section className="wechat-controls" aria-label="发布控制">
          <div className={`wechat-credential${credential?.configured === true ? ' ready' : ' warning'}`} data-testid="wechat-credential-status">
            <strong>{credential === null ? '检查凭据…' : credential.configured ? '公众号凭据已配置' : '公众号凭据未配置'}</strong>
            <p>{credential?.message ?? '只显示是否存在，不显示 AppSecret。'}</p>
            {credential !== null && credential.displayName !== null && (
              <span className="wechat-credential-meta">
                连接器：{credential.displayName} · {credential.status}
              </span>
            )}
            {credential !== null && !credential.configured && (
              <p className="wechat-credential-hint" data-testid="wechat-credential-missing">
                请在连接器设置填写 AppID/AppSecret（密文），或配置环境变量 WECHAT_MP_APP_ID / WECHAT_MP_APP_SECRET。
              </p>
            )}
          </div>

          <div className="wechat-actions">
            <button
              type="button"
              className="secondary-button"
              data-testid="wechat-draft-button"
              disabled={buttons.draftDisabled}
              title={buttons.reason ?? '上传图片/封面并新增或更新草稿'}
              onClick={() => void runPublish('draft')}
            >
              推送草稿
            </button>
            <button
              type="button"
              className="primary-button"
              data-testid="wechat-publish-button"
              disabled={buttons.publishDisabled}
              title={buttons.reason ?? '提交发布并回读状态'}
              onClick={() => void runPublish('publish')}
            >
              提交发布
            </button>
            {busy && <span className="wechat-busy" data-testid="wechat-busy">处理中…</span>}
          </div>
          {buttons.reason !== null && (
            <p className="wechat-disabled-reason" data-testid="wechat-disabled-reason">
              {buttons.reason}
            </p>
          )}

          {progressView !== null && (
            <div className="wechat-progress" data-testid="wechat-progress" role="status" aria-live="polite">
              <div className="wechat-progress-head">
                <span>{progressView.label}</span>
                <span>{progressView.percent}%</span>
              </div>
              <div className="wechat-progress-track" aria-hidden="true">
                <div className="wechat-progress-bar" style={{ width: `${String(progressView.percent)}%` }} />
              </div>
            </div>
          )}

          {error !== null && (
            <div className="wechat-error" role="alert" data-testid="wechat-error">
              <strong>{error.code}</strong>
              <p>{error.message}</p>
              {error.remediation !== undefined && <p className="wechat-error-hint">修复建议：{error.remediation}</p>}
              <div className="wechat-error-actions">
                <button
                  type="button"
                  className="secondary-button"
                  data-testid="wechat-retry-button"
                  disabled={busy}
                  onClick={() => {
                    if (publishError !== null) {
                      void runPublish(lastAction);
                    } else {
                      void loadStatus();
                      void loadSheets();
                    }
                  }}
                >
                  {publishError === null ? '重试检查' : `重试${lastAction === 'publish' ? '发布' : '推送草稿'}`}
                </button>
                <button
                  type="button"
                  className="ghost-button"
                  data-testid="wechat-copy-error"
                  onClick={() => void copyDiagnostics()}
                >
                  {copied ? '已复制' : '复制诊断'}
                </button>
              </div>
            </div>
          )}

          {result !== null && (
            <div className="wechat-readback" data-testid="wechat-readback">
              <h3>回读校验</h3>
              <ul>
                {readbackLines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              {result.readback?.articleUrl !== null && result.readback?.articleUrl !== undefined && (
                <a href={result.readback.articleUrl} target="_blank" rel="noreferrer">
                  打开已发布文章
                </a>
              )}
            </div>
          )}
        </section>

        <section className="wechat-preview-area" aria-label="草稿预览">
          {articleLoading && <div className="wechat-preview-placeholder">加载草稿…</div>}
          {!articleLoading && articleError !== null && (
            <div className="wechat-preview-placeholder" data-testid="wechat-article-error">
              <h3>尚未生成公众号草稿</h3>
              <p>{articleError.message}</p>
              <p>先在终端用画布生成：</p>
              <code>
                mdesk wechat canvas --account {accountId} --sheet {sheetId || '<sheet>'} --input &lt;md/txt&gt; --title &quot;...&quot;
              </code>
            </div>
          )}
          {!articleLoading && article === null && articleError === null && (
            <div className="wechat-preview-placeholder" data-testid="wechat-no-article">
              选择含公众号草稿的制片单。
            </div>
          )}
          {article !== null && (
            <article className="wechat-preview" data-testid="wechat-preview">
              <div className="wechat-cover" data-testid="wechat-cover-preview">
                <img src={coverDataUrl(article.coverSvg)} alt="2.35:1 封面预览" width={article.coverWidth} height={article.coverHeight} />
                <span className="wechat-cover-badge">2.35:1 · {article.coverWidth}×{article.coverHeight}</span>
              </div>
              <div className="wechat-preview-meta">
                <h3>{article.title}</h3>
                <p>
                  {article.author} · {article.themeLabel} · 图片 {article.images.local}/{article.images.total}
                  {article.images.external > 0 ? `（外链 ${article.images.external}）` : ''}
                </p>
                <p className="wechat-digest">{article.digest}</p>
              </div>
              {/* HTML 由 @mediadesk/wechat 渲染且在 main 经 assertNoScript 校验；不接受渲染进程拼接。 */}
              <div
                className="wechat-body"
                data-testid="wechat-body-preview"
                dangerouslySetInnerHTML={{ __html: article.html }}
              />
            </article>
          )}
        </section>
      </div>
    </section>
  );
}
