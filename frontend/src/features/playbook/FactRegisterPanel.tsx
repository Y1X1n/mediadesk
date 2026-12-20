import type { ReactNode } from 'react';
import { useState } from 'react';
import type { FactStatus, PlaybookDetailDto } from '../../shared/types';
import { errorMessage, unwrap } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { useToast } from '../../components/ui/Toast';
import { FACT_STATUS_META } from './labels';

interface Props {
  detail: PlaybookDetailDto;
  onUpdated: (next: PlaybookDetailDto) => void;
}

export function FactRegisterPanel({ detail, onUpdated }: Props): ReactNode {
  const toast = useToast();
  const [editingField, setEditingField] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [status, setStatus] = useState<FactStatus>('confirmed');
  const [source, setSource] = useState('');
  const [customLabel, setCustomLabel] = useState('');
  const [saving, setSaving] = useState(false);

  const factByKey = new Map(detail.facts.map((f) => [f.field, f]));

  const beginEdit = (fieldKey: string): void => {
    const cur = factByKey.get(fieldKey);
    setEditingField(fieldKey);
    setValue(cur?.value ?? '');
    setStatus(cur?.status ?? 'confirmed');
    setSource(cur?.source ?? '');
  };

  const commitFact = async (fieldKey: string): Promise<void> => {
    setSaving(true);
    try {
      const res = await unwrap(
        window.mediadesk.playbook.saveFact(detail.product.id, {
          field: fieldKey,
          value,
          status,
          source,
          expectedRevision: detail.product.factRevision,
        }),
      );
      onUpdated(res.detail);
      setEditingField(null);
      setCustomLabel('');
      if (res.change && res.change.impact > 0) {
        toast.notify(
          `已更新至事实 v${res.change.revision}（${res.change.impactLabel}）：${res.change.impactAction}`,
          'info',
        );
      } else {
        toast.notify('事实已保存', 'success');
      }
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const addCustomFact = async (): Promise<void> => {
    const label = customLabel.trim();
    if (!label) return;
    await commitFact('custom:' + label);
  };

  const customFacts = detail.facts.filter((f) => f.field.startsWith('custom:'));

  return (
    <section className="pb-section" aria-label="商品事实档案">
      <div className="pb-section-head">
        <div>
          <h2 className="pb-h2">
            商品事实档案 <span className="pb-rev tabular-nums">v{detail.product.factRevision}</span>
          </h2>
          <p className="pb-hint">
            每条事实显式标注来源状态；更改尺寸、功能、包装或不含配件等一级字段会自动触发矩阵待复核提醒。
          </p>
        </div>
      </div>

      <div className="pb-fact-grid">
        {detail.standardFields.map((def) => {
          const cur = factByKey.get(def.key);
          const isEditing = editingField === def.key;
          const meta = cur ? FACT_STATUS_META[cur.status] : FACT_STATUS_META.unknown;
          return (
            <div key={def.key} className={`pb-fact-card${cur?.value ? ' is-filled' : ''}`}>
              <div className="pb-fact-top">
                <span className="pb-fact-label">
                  {def.label}
                  {def.level === 1 && <span className="pb-dot-major" title="一级重大字段" />}
                </span>
                <span className={`pb-badge tone-${meta.tone}`}>{meta.label}</span>
              </div>
              {isEditing ? (
                <div className="pb-fact-form">
                  <textarea
                    rows={2}
                    value={value}
                    placeholder={def.hint || '填写具体事实'}
                    onChange={(e) => setValue(e.target.value)}
                  />
                  <div className="pb-fact-row">
                    <select
                      aria-label="事实状态"
                      value={status}
                      onChange={(e) => setStatus(e.target.value as FactStatus)}
                    >
                      {detail.statuses.map((st) => (
                        <option key={st} value={st}>
                          {FACT_STATUS_META[st].label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={source}
                      placeholder="来源/实测说明"
                      onChange={(e) => setSource(e.target.value)}
                    />
                  </div>
                  <div className="pb-fact-actions">
                    <Button variant="primary" size="sm" disabled={saving} onClick={() => void commitFact(def.key)}>
                      保存事实
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setEditingField(null)}>
                      取消
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="pb-fact-value">
                    {cur?.value ? cur.value : <span className="pb-empty-val">{def.hint || '尚未录入'}</span>}
                  </div>
                  <div className="pb-fact-foot">
                    <span className="pb-fact-src">{cur?.source || '未标来源'}</span>
                    <button
                      type="button"
                      className="pb-link-btn"
                      data-testid={`fact-edit-${def.key}`}
                      onClick={() => beginEdit(def.key)}
                    >
                      {cur?.value ? '修订' : '录入'}
                    </button>
                  </div>
                </>
              )}
            </div>
          );
        })}

        {customFacts.map((cur) => {
          const isEditing = editingField === cur.field;
          const meta = FACT_STATUS_META[cur.status];
          return (
            <div key={cur.field} className="pb-fact-card is-filled">
              <div className="pb-fact-top">
                <span className="pb-fact-label">{cur.label}</span>
                <span className={`pb-badge tone-${meta.tone}`}>{meta.label}</span>
              </div>
              {isEditing ? (
                <div className="pb-fact-form">
                  <textarea rows={2} value={value} onChange={(e) => setValue(e.target.value)} />
                  <div className="pb-fact-row">
                    <select value={status} onChange={(e) => setStatus(e.target.value as FactStatus)}>
                      {detail.statuses.map((st) => (
                        <option key={st} value={st}>
                          {FACT_STATUS_META[st].label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={source}
                      placeholder="来源说明"
                      onChange={(e) => setSource(e.target.value)}
                    />
                  </div>
                  <div className="pb-fact-actions">
                    <Button variant="primary" size="sm" disabled={saving} onClick={() => void commitFact(cur.field)}>
                      保存
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setEditingField(null)}>
                      取消
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="pb-fact-value">{cur.value || '未知待确认'}</div>
                  <div className="pb-fact-foot">
                    <span className="pb-fact-src">{cur.source || '自定义字段'}</span>
                    <button type="button" className="pb-link-btn" onClick={() => beginEdit(cur.field)}>
                      修订
                    </button>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>

      <div className="pb-custom-add">
        <input
          type="text"
          value={customLabel}
          placeholder="新增自定义事实字段名（如：保质期、颜色实拍偏差）"
          onChange={(e) => setCustomLabel(e.target.value)}
        />
        <Button
          size="sm"
          disabled={!customLabel.trim() || saving}
          onClick={() => {
            setValue('');
            setStatus('confirmed');
            setSource('');
            void addCustomFact();
          }}
        >
          添加字段
        </Button>
      </div>

      {detail.changes.length > 0 && (
        <details className="pb-changes" open={detail.product.staleCount > 0}>
          <summary>
            事实变更记录（共 {detail.changes.length} 次修订，当前 v{detail.product.factRevision}）
          </summary>
          <div className="pb-change-list">
            {detail.changes.slice(0, 12).map((chg) => (
              <div key={chg.id} className="pb-change-row">
                <span className="pb-rev tabular-nums">v{chg.revision}</span>
                <span className={`pb-badge tone-${chg.impact === 1 ? 'err' : chg.impact === 2 ? 'warn' : 'muted'}`}>
                  {chg.impactLabel}
                </span>
                <strong className="pb-change-field">{chg.label}</strong>
                <span className="pb-change-diff">
                  {chg.oldValue || '（空）'} → {chg.newValue || '（未知）'}
                </span>
                <span className="pb-change-act">{chg.impactAction}</span>
              </div>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
