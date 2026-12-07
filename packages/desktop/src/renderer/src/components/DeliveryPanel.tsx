import { useCallback, useEffect, useState } from 'react';
import type { DeliveryFactDto, SheetDeliveryDto, UiError } from '../../../shared/ipc';

interface Props {
  accountId: string;
  sheetId: string;
  onRefresh?: () => void;
}

const REASON_LABELS: Record<NonNullable<DeliveryFactDto['reason']>, string> = {
  ok: '可定位',
  evidence_missing: '证据不存在',
  reference_missing: '参考已失效',
  media_missing: '素材未绑定',
  media_file_missing: '素材文件缺失',
};

function formatRange(fact: DeliveryFactDto): string {
  if (fact.startMs === null || fact.endMs === null) {
    return '时间未知';
  }
  return `${String(fact.startMs)}–${String(fact.endMs)}ms`;
}

/**
 * F07 交付面板：定稿/提词稿/拍摄清单/待补镜头四类交付物；重要事实点击定位来源；
 * 失效/缺失明确提示（不静默）；估算时间标注；立项依据回查角度/参考/裁决。
 */
export function DeliveryPanel({ accountId, sheetId }: Props) {
  const [delivery, setDelivery] = useState<SheetDeliveryDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const [activeFact, setActiveFact] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await window.mdesk.sheet.delivery({ accountId, sheetId });
      if (response.ok) {
        setDelivery(response.data);
      } else {
        setDelivery(null);
        setError(response.error);
      }
    } catch (caught) {
      setError({
        code: 'MD_INTERNAL',
        message: caught instanceof Error ? caught.message : String(caught),
      });
    } finally {
      setLoading(false);
    }
  }, [accountId, sheetId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <section className="delivery-panel" data-testid="delivery-panel">
        <p className="muted" data-testid="delivery-loading">加载交付视图…</p>
      </section>
    );
  }

  if (error !== null) {
    return (
      <section className="delivery-panel" data-testid="delivery-panel">
        <div className="error-panel" role="alert" data-testid="delivery-error">
          <code className="error-code">{error.code}</code>
          <p className="error-message">{error.message}</p>
          <button type="button" className="secondary-button" onClick={() => void load()}>
            重试
          </button>
        </div>
      </section>
    );
  }

  if (delivery === null) {
    return (
      <section className="delivery-panel" data-testid="delivery-panel">
        <p className="muted" data-testid="delivery-empty">暂无交付数据</p>
      </section>
    );
  }

  const selectedFact = delivery.facts.find((fact) => fact.evidenceId === activeFact) ?? null;

  return (
    <section className="delivery-panel" data-testid="delivery-panel" aria-label="交付与可追溯">
      <div className="panel-heading">
        <h3>交付与可追溯</h3>
        <span className="panel-hint">
          {delivery.files.finalScript.exists ? '定稿就绪' : '定稿缺失'} · 待补 {delivery.pendingShots.length} 条
        </span>
        <button type="button" className="text-button" data-testid="delivery-refresh" onClick={() => void load()}>
          刷新
        </button>
      </div>

      <ul className="delivery-files" data-testid="delivery-files">
        {(
          [
            { label: '定稿', file: delivery.files.finalScript },
            { label: '提词稿', file: delivery.files.teleprompter },
            { label: '拍摄清单', file: delivery.files.shotList },
          ] as const
        ).map(({ label, file }) => (
          <li key={label} data-testid="delivery-file">
            <strong>{label}</strong>
            <span className="muted">{file.path ?? '未登记'}</span>
            <span className={file.exists ? 'artifact-ok' : 'artifact-missing'}>
              {file.exists ? '已就绪' : '缺失'}
            </span>
            {file.source === 'script_version' && <span className="status-badge">script_version 选定稿</span>}
          </li>
        ))}
      </ul>

      <div className="delivery-texts">
        <div>
          <h4>定稿正文</h4>
          {delivery.finalScriptText === null ? (
            <p className="muted" data-testid="delivery-final-missing">定稿正文缺失</p>
          ) : (
            <pre className="delivery-script" data-testid="delivery-final-text">{delivery.finalScriptText}</pre>
          )}
        </div>
        <div>
          <h4>提词稿</h4>
          {delivery.teleprompterText === null ? (
            <p className="muted" data-testid="delivery-teleprompter-missing">提词稿缺失</p>
          ) : (
            <pre className="delivery-script" data-testid="delivery-teleprompter-text">{delivery.teleprompterText}</pre>
          )}
        </div>
      </div>

      <div className="panel-heading">
        <h4>待补镜头</h4>
        <span className="panel-hint">{delivery.pendingShots.length} 条</span>
      </div>
      {delivery.pendingShots.length === 0 ? (
        <p className="muted" data-testid="delivery-no-pending">无待补镜头记录</p>
      ) : (
        <ul data-testid="delivery-pending">
          {delivery.pendingShots.map((shot) => (
            <li key={`${shot.from}-${shot.decisionId ?? ''}-${shot.kind}-${shot.note}`}>
              [{shot.kind}] {shot.note}
              {shot.decisionId === null ? '（提案缺口）' : `（裁决 ${shot.decisionId}）`}
            </li>
          ))}
        </ul>
      )}

      <div className="panel-heading">
        <h4>重要事实定位</h4>
        <span className="panel-hint">{delivery.facts.length} 条</span>
      </div>
      {delivery.facts.length === 0 ? (
        <p className="muted" data-testid="delivery-no-facts">
          无证据链接；事实定位不可用（可回到编导讨论补齐证据）
        </p>
      ) : (
        <ul className="delivery-facts" data-testid="delivery-facts">
          {delivery.facts.map((fact) => (
            <li key={fact.evidenceId}>
              <button
                type="button"
                className={`delivery-fact${fact.evidenceId === activeFact ? ' active' : ''}`}
                data-testid="delivery-fact"
                data-available={fact.available ? 'true' : 'false'}
                onClick={() => setActiveFact(fact.evidenceId)}
              >
                <span className="delivery-fact-quote">{fact.quote ?? fact.shotNote ?? fact.evidenceId}</span>
                <span className="muted">
                  {fact.sourceKind ?? '?'}:{fact.sourceId ?? '?'} · {formatRange(fact)}
                </span>
                {fact.estimated && (
                  <span className="waiting-badge" data-testid="delivery-fact-estimated">估算时间，非精确</span>
                )}
                <span className={`status-badge${fact.available ? '' : ' danger'}`} data-testid="delivery-fact-reason">
                  {fact.available ? REASON_LABELS.ok : REASON_LABELS[fact.reason ?? 'evidence_missing']}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {selectedFact !== null && (
        <div className="delivery-fact-detail" data-testid="delivery-fact-detail" role="region" aria-live="polite">
          <p>
            来源：{selectedFact.sourceKind ?? '?'}:{selectedFact.sourceId ?? '?'} · {formatRange(selectedFact)}
            {selectedFact.locatorKind === 'estimated' ? '（估算时间，非精确）' : ''}
          </p>
          {selectedFact.sourceDescription !== null && (
            <p className="muted">
              {selectedFact.sourceDescription.title ?? '未知标题'}
              {selectedFact.sourceDescription.author === null ? '' : ` · ${selectedFact.sourceDescription.author}`}
              {selectedFact.sourceDescription.source === null ? '' : ` · ${selectedFact.sourceDescription.source}`}
              {selectedFact.sourceDescription.observedAt === null
                ? ''
                : ` · 观察于 ${selectedFact.sourceDescription.observedAt.slice(0, 10)}`}
            </p>
          )}
          {selectedFact.available ? (
            <p className="muted">已定位到来源；{selectedFact.estimated ? '时间为估算，请人工核对。' : '可按时间范围回看原片。'}</p>
          ) : (
            <p className="delivery-unavailable" data-testid="delivery-fact-unavailable">
              {selectedFact.unavailableReason ?? '来源不可用'}
              {selectedFact.rebindPath !== null && `（重新绑定：${selectedFact.rebindPath}）`}
            </p>
          )}
        </div>
      )}

      <div className="panel-heading">
        <h4>查看立项依据</h4>
        <span className="panel-hint">
          提案 {delivery.basis.proposalId ?? '无'} · 裁决 {delivery.basis.decisionId ?? '无'}
        </span>
      </div>
      <p className="muted" data-testid="delivery-basis">
        角度 {delivery.basis.angleIds.join('、') || '无'}；参考 {delivery.basis.referenceIds.join('、') || '无'}
      </p>
      {delivery.basis.references.length > 0 && (
        <ul data-testid="delivery-references">
          {delivery.basis.references.map((reference) => (
            <li key={reference.referenceId}>
              {reference.referenceId} · {reference.description?.title ?? '来源说明缺失'}
              {reference.available ? '' : '（已失效，保留来源说明）'}
            </li>
          ))}
        </ul>
      )}
      {delivery.basis.decisions.length > 0 && (
        <ul data-testid="delivery-decisions">
          {delivery.basis.decisions.map((decision) => (
            <li key={decision.decisionId}>
              {decision.outcome} · {decision.reason}
              {decision.confirmedFacts.length === 0 ? '' : `（确认事实：${decision.confirmedFacts.join('、')}）`}
            </li>
          ))}
        </ul>
      )}
      {delivery.notes.length > 0 && (
        <ul className="delivery-notes" data-testid="delivery-notes">
          {delivery.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
