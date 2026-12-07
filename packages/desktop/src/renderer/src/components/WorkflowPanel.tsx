import { useEffect, useState } from 'react';
import type { SheetReadDto, TaskDto } from '../../../shared/ipc';
import { TimingModeBadge } from './timing';

interface Props {
  detail: SheetReadDto;
  onTask(task: TaskDto): void;
  onRefresh(): void;
  /** v3.0：视频能力默认禁用；关闭时 Step 4–5 仅保留字幕与提词，并显示禁用说明。 */
  videoDisabled?: boolean;
  /** 离线演示（MEDIADESK_OFFLINE=1）：脚本生成使用 fixture 引擎，非真实模型。 */
  offlineDemo?: boolean;
}

export function WorkflowPanel({
  detail,
  onTask,
  onRefresh,
  videoDisabled = true,
  offlineDemo = false,
}: Props) {
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [imagePreviews, setImagePreviews] = useState<Record<string, string>>({});
  const status = detail.sheet.status;
  const isBrief = status === '1_brief';
  const isScripted = status === '2_scripted';
  const isPrepped = status === '3_prepped';
  const canGenerate = isBrief && !detail.sheet.awaitingConfirmation;
  const variants = detail.variants;
  const generatedImages = detail.generatedImages;

  useEffect(() => {
    let cancelled = false;
    if (generatedImages.length === 0) {
      setImagePreviews({});
      return () => {
        cancelled = true;
      };
    }
    void Promise.all(
      generatedImages.map(async (image) => {
        if (!image.exists) {
          return null;
        }
        const result = await window.mdesk.sheet.artifactPreview({
          accountId: detail.sheet.accountId,
          sheetId: detail.sheet.sheetId,
          path: image.path,
        });
        if (!result.ok || result.data.kind !== 'image') {
          return null;
        }
        return [image.id, result.data.content] as const;
      }),
    ).then((entries) => {
      if (cancelled) {
        return;
      }
      setImagePreviews(
        Object.fromEntries(entries.filter((entry): entry is readonly [string, string] => entry !== null)),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [detail.sheet.accountId, detail.sheet.sheetId, generatedImages]);

  const submit = async (
    action: () => Promise<{ ok: true; data: TaskDto } | { ok: false; error: { code: string; message: string } }>,
  ): Promise<void> => {
    setBusy(true);
    setMessage(null);
    try {
      const result = await action();
      if (!result.ok) {
        setMessage(`${result.error.code}：${result.error.message}`);
        return;
      }
      onTask(result.data);
      setMessage('任务已入队，进度见下方任务面板');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="workflow-panel" data-testid="workflow-panel" aria-label="Step 1–3 生产操作">
      <div className="panel-heading"><h3>生产操作</h3><span className="panel-hint">Step 1–3</span></div>
      {message !== null && <p className="form-hint" data-testid="workflow-message">{message}</p>}
      <TimingModeBadge mode={detail.sheet.timingMode} />
      {videoDisabled && (
        <p className="form-hint capability-disabled-note" data-testid="video-capability-disabled">
          v3.0 不生成视频、不拆分视频；Step 4–5 仅保留字幕与提词稿。
        </p>
      )}

      <div className="workflow-step">
        <div className="workflow-step-head">
          <strong>Step 2 · 写稿</strong>
          <span className="muted">{isScripted || isPrepped ? '已选定' : isBrief ? '待生成' : '等待 Step 1'}</span>
        </div>
        <p className="form-hint" data-testid="script-engine-mode">
          {offlineDemo
            ? '脚本生成：离线演示（fixture 引擎，不调用真实模型）'
            : '脚本生成：真实模型（config/providers.json，provider 无关）'}
        </p>
        {isBrief && detail.sheet.awaitingConfirmation && (
          <p className="form-hint">Step 1 尚未人工确认，请新建时勾选确认，或先完成 Step 1。</p>
        )}
        {isBrief && (
          <div className="button-row">
            <button
              type="button"
              className="primary-button"
              data-testid="script-generate-button"
              disabled={!canGenerate || busy}
              onClick={() => void submit(() => window.mdesk.tasks.generateScript({
                accountId: detail.sheet.accountId,
                sheetId: detail.sheet.sheetId,
              }))}
            >
              生成 3 版脚本
            </button>
            <button type="button" className="secondary-button" onClick={onRefresh}>刷新</button>
          </div>
        )}
        {variants.length > 0 && (
          <div className="variant-list" data-testid="variants-list">
            {variants.map((variant) => (
              <article className="variant-card" data-testid="variant-card" data-variant-id={variant.variantId} key={variant.variantId}>
                <div className="variant-title">
                  <strong>{variant.title}</strong>
                  <span className={`deai-badge ${variant.deaiPassed ? 'ok' : 'warn'}`}>
                    {variant.deaiPassed ? '去 AI 味通过' : '待修复'}
                  </span>
                </div>
                <p className="variant-hook">{variant.hook}</p>
                <p className="variant-body">{variant.bodyExcerpt}</p>
                {variant.dedupMaxSimilarity !== null && (
                  <p className="muted">查重最高相似度：{(variant.dedupMaxSimilarity * 100).toFixed(1)}%</p>
                )}
                <button
                  type="button"
                  className="secondary-button"
                  data-testid="variant-select"
                  disabled={!isBrief || !variant.deaiPassed || busy}
                  onClick={() => void submit(() => window.mdesk.tasks.selectScript({
                    accountId: detail.sheet.accountId,
                    sheetId: detail.sheet.sheetId,
                    variantId: variant.variantId,
                  }))}
                >
                  选定 {variant.variantId}
                </button>
              </article>
            ))}
          </div>
        )}
        {isBrief && variants.length === 0 && (
          <p className="muted" data-testid="variants-empty">尚无变体，生成后在这里人工选择。</p>
        )}
        {isBrief && variants.length > 0 && (
          <p className="form-hint" data-testid="selection-required">未选定变体前不得推进到 Step 3。</p>
        )}
      </div>

      <div className="workflow-step">
        <div className="workflow-step-head">
          <strong>Step 3 · 筹备</strong>
          <span className="muted">{isPrepped ? '已生成' : '提词器 / 拍摄清单 / 配图'}</span>
        </div>
        <button
          type="button"
          className="primary-button"
          data-testid="prep-generate-button"
          disabled={(!isScripted && !isPrepped) || busy}
          onClick={() => void submit(() => window.mdesk.tasks.generatePrep({
            accountId: detail.sheet.accountId,
            sheetId: detail.sheet.sheetId,
          }))}
        >
          {isPrepped ? '重新生成筹备产物' : '生成筹备产物（fixture 配图）'}
        </button>
        {isScripted && <p className="form-hint">Step 2 已选定，可生成提词器、拍摄清单与 mock 配图。</p>}
        {videoDisabled && (
          <p className="muted" data-testid="video-disabled-step4-5">
            视频生成已禁用：Step 4–5 不再提供成片渲染与剪映导出入口，仅保留字幕与提词稿。
          </p>
        )}
        {generatedImages.length > 0 && (
          <div className="generated-images" data-testid="generated-images">
            {generatedImages.map((image) => (
              <figure className="generated-image" data-testid="generated-image" data-image-id={image.id} key={image.id}>
                {imagePreviews[image.id] === undefined ? (
                  <div className="generated-image-placeholder" data-testid="generated-image-placeholder">
                    {image.exists ? '配图加载中' : '配图缺失'}
                  </div>
                ) : (
                  <img
                    src={imagePreviews[image.id]}
                    alt={`${image.role} 配图 ${image.id}`}
                    data-testid={`generated-image-preview-${image.id}`}
                  />
                )}
                <figcaption>{image.cue ?? `${image.role} 配图`} · {image.path}</figcaption>
              </figure>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
