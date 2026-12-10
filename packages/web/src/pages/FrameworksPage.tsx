import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import type {
  CopyFrameworkDto,
  FrameworkCategoryDto,
  FrameworkDraftDto,
  FrameworkSlotDto,
} from '../shared/types';
import { CHANNEL_PLATFORM_LABELS } from '../shared/types';
import { PageHeader } from '../components/PageHeader';
import { FRAMEWORK_CATEGORY_LABELS, FrameworkComposer } from '../components/FrameworkComposer';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';
import { apiV6 } from '../lib/api-v6';
import { useApp } from '../state/AppContext';

const CATEGORIES = Object.keys(FRAMEWORK_CATEGORY_LABELS) as FrameworkCategoryDto[];
const PLATFORMS = ['douyin', 'xiaohongshu', 'bilibili', 'channels', 'wechat', 'youtube', 'x'];
const ROLE_LABELS: Record<FrameworkSlotDto['roleTag'], string> = {
  hook: '钩子',
  pain: '痛点',
  proof: '证据',
  method: '方法',
  turn: '转折',
  cta: '行动收口',
};
const ROLE_COLORS: Record<FrameworkSlotDto['roleTag'], string> = {
  hook: '#EA580C',
  pain: '#DC2626',
  proof: '#2563EB',
  method: '#047857',
  turn: '#7C3AED',
  cta: '#0F172A',
};

function emptyDraft(): FrameworkDraftDto {
  return {
    name: '',
    category: 'pain_reversal',
    summary: '',
    platformFit: ['douyin'],
    targetDurationSec: 60,
    slots: [
      {
        stepNo: 1,
        name: '3秒钩子',
        pct: 20,
        roleTag: 'hook',
        formula: '「{反差事实}」',
        writingTips: '',
        exampleSnippet: '',
      },
      {
        stepNo: 2,
        name: '案例演示',
        pct: 60,
        roleTag: 'proof',
        formula: '{单案例步骤}',
        writingTips: '',
        exampleSnippet: '',
      },
      {
        stepNo: 3,
        name: '行动收口',
        pct: 20,
        roleTag: 'cta',
        formula: '{最小动作}',
        writingTips: '',
        exampleSnippet: '',
      },
    ],
    requiredFacts: [
      { key: 'case', label: '真实案例', placeholder: '填写你的真实案例', required: true },
      { key: 'numbers', label: '具体数字', placeholder: '填写真实数字', required: true },
    ],
    constraints: [],
  };
}

function draftOf(framework: CopyFrameworkDto): FrameworkDraftDto {
  return {
    name: framework.name,
    category: framework.category,
    summary: framework.summary,
    platformFit: framework.platformFit,
    targetDurationSec: framework.targetDurationSec,
    slots: framework.slots,
    requiredFacts: framework.requiredFacts,
    constraints: framework.constraints,
  };
}

export function FrameworksPage(): ReactNode {
  const { openShortCopy } = useApp();
  const toast = useToast();
  const [frameworks, setFrameworks] = useState<CopyFrameworkDto[]>([]);
  const [category, setCategory] = useState<'all' | FrameworkCategoryDto>('all');
  const [platform, setPlatform] = useState<string>('all');
  const [keyword, setKeyword] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [composer, setComposer] = useState<{ frameworkId?: string } | null>(null);
  const [editing, setEditing] = useState<CopyFrameworkDto | 'new' | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await unwrap(
        apiV6.frameworks.list({
          ...(category === 'all' ? {} : { category }),
          ...(platform === 'all' ? {} : { platform }),
          ...(keyword.trim().length === 0 ? {} : { keyword }),
        }),
      );
      setFrameworks(list);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setLoading(false);
    }
  }, [category, platform, keyword, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const duplicate = async (id: string): Promise<void> => {
    setBusy(`dup-${id}`);
    try {
      await unwrap(apiV6.frameworks.duplicate(id));
      await load();
      toast.notify('已复制框架，可自由修改。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const remove = async (framework: CopyFrameworkDto): Promise<void> => {
    if (framework.isBuiltin) {
      toast.notify('内置框架不可删除；请复制后修改。', 'info');
      return;
    }
    setBusy(`del-${framework.id}`);
    try {
      await unwrap(apiV6.frameworks.delete(framework.id));
      await load();
      toast.notify('框架已删除。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      data-testid="page-frameworks"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <PageHeader
        title="文案框架库"
        subtitle="8 套实战结构 + 拆解沉淀 + 填真实事实由 pi 生成 3 版可拍脚本"
        actions={
          <Button
            variant="primary"
            size="sm"
            data-testid="framework-new"
            onClick={() => setEditing('new')}
          >
            新建框架
          </Button>
        }
      />
      <div className="page-canvas" style={{ padding: '4px 24px 24px', overflow: 'auto' }}>
        <div className="framework-toolbar">
          <div className="discover-tabs">
            <button
              type="button"
              className={`chip${category === 'all' ? ' is-on' : ''}`}
              onClick={() => setCategory('all')}
            >
              全部
            </button>
            {CATEGORIES.map((item) => (
              <button
                key={item}
                type="button"
                className={`chip${category === item ? ' is-on' : ''}`}
                onClick={() => setCategory(item)}
              >
                {FRAMEWORK_CATEGORY_LABELS[item]}
              </button>
            ))}
          </div>
          <div className="row" style={{ gap: 10 }}>
            <select
              className="select"
              style={{ width: 140 }}
              value={platform}
              onChange={(e) => setPlatform(e.target.value)}
            >
              <option value="all">全部平台</option>
              {PLATFORMS.map((item) => (
                <option key={item} value={item}>
                  {CHANNEL_PLATFORM_LABELS[item] ?? item}
                </option>
              ))}
            </select>
            <input
              className="input"
              style={{ width: 220 }}
              placeholder="搜索框架名称 / 用途"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
          </div>
        </div>

        {loading ? (
          <div className="text-xs muted">正在读取框架库…</div>
        ) : frameworks.length === 0 ? (
          <EmptyState
            icon="pen"
            title="还没有匹配的框架"
            description="内置 8 套框架会随首次启动自动种入；也可以从「视频深度拆解」报告一键沉淀，或手动新建。"
          />
        ) : (
          <div className="framework-grid" data-testid="framework-grid">
            {frameworks.map((framework) => (
              <article
                key={framework.id}
                className="framework-card"
                data-testid={`framework-${framework.id}`}
              >
                <div className="framework-card-head">
                  <span className="badge is-neutral">
                    {FRAMEWORK_CATEGORY_LABELS[framework.category]}
                  </span>
                  {framework.isBuiltin ? <span className="badge is-success">内置</span> : null}
                  {framework.sourceRefId === null ? null : (
                    <span className="badge is-success">拆解沉淀</span>
                  )}
                </div>
                <h3 className="framework-card-title">{framework.name}</h3>
                <p className="framework-card-summary">{framework.summary}</p>
                <div className="framework-structure" aria-label="槽位结构占比">
                  {framework.slots.map((slot) => (
                    <span
                      key={slot.stepNo}
                      className="framework-structure-seg"
                      style={{ width: `${slot.pct}%`, background: ROLE_COLORS[slot.roleTag] }}
                      title={`${slot.stepNo}. ${slot.name} · ${slot.pct}% · ${ROLE_LABELS[slot.roleTag]}`}
                    >
                      {slot.pct}%
                    </span>
                  ))}
                </div>
                <div className="framework-slot-list">
                  {framework.slots.map((slot) => (
                    <div key={slot.stepNo} className="framework-slot-row">
                      <span className="framework-slot-no">{slot.stepNo}</span>
                      <span className="framework-slot-name">{slot.name}</span>
                      <span className="framework-slot-pct">{slot.pct}%</span>
                    </div>
                  ))}
                </div>
                <div className="framework-card-meta">
                  <span>
                    {framework.platformFit.map((p) => CHANNEL_PLATFORM_LABELS[p] ?? p).join(' / ')}
                  </span>
                  <span>目标 {framework.targetDurationSec}s</span>
                  <span>使用 {framework.usageCount} 次</span>
                </div>
                <div className="framework-card-actions">
                  <Button
                    variant="primary"
                    size="sm"
                    data-testid={`framework-use-${framework.id}`}
                    onClick={() => setComposer({ frameworkId: framework.id })}
                  >
                    用此框架写稿 →
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setEditing(framework)}>
                    编辑
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy === `dup-${framework.id}`}
                    onClick={() => void duplicate(framework.id)}
                  >
                    复制
                  </Button>
                  {framework.isBuiltin ? null : (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy === `del-${framework.id}`}
                      onClick={() => void remove(framework)}
                    >
                      删除
                    </Button>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {composer === null ? null : (
        <FrameworkComposer
          frameworks={frameworks.length > 0 ? frameworks : []}
          {...(composer.frameworkId === undefined
            ? {}
            : { initialFrameworkId: composer.frameworkId })}
          onClose={() => setComposer(null)}
          onDone={(projectId) => {
            setComposer(null);
            void load();
            openShortCopy(projectId);
          }}
        />
      )}

      {editing === null ? null : (
        <FrameworkEditor
          framework={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await load();
          }}
        />
      )}
    </div>
  );
}

function FrameworkEditor({
  framework,
  onClose,
  onSaved,
}: {
  framework: CopyFrameworkDto | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}): ReactNode {
  const toast = useToast();
  const [draft, setDraft] = useState<FrameworkDraftDto>(
    framework === null ? emptyDraft() : draftOf(framework),
  );
  const [constraintsText, setConstraintsText] = useState(draft.constraints.join('\n'));
  const [busy, setBusy] = useState(false);
  const pctSum = draft.slots.reduce((sum, slot) => sum + slot.pct, 0);
  const valid = draft.name.trim().length >= 2 && pctSum === 100 && draft.requiredFacts.length >= 2;

  const save = async (): Promise<void> => {
    setBusy(true);
    try {
      const payload: FrameworkDraftDto = {
        ...draft,
        constraints: constraintsText
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line.length > 0),
      };
      if (framework === null) {
        await unwrap(apiV6.frameworks.create(payload));
        toast.notify('新框架已创建。', 'success');
      } else {
        await unwrap(apiV6.frameworks.update(framework.id, payload));
        toast.notify('框架已保存。', 'success');
      }
      await onSaved();
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const patchSlot = (index: number, patch: Partial<FrameworkSlotDto>): void => {
    setDraft((current) => ({
      ...current,
      slots: current.slots.map((slot, slotIndex) =>
        slotIndex === index ? { ...slot, ...patch } : slot,
      ),
    }));
  };

  return (
    <Modal
      title={framework === null ? '新建文案框架' : `编辑：${framework.name}`}
      onClose={onClose}
      testId="framework-editor"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" disabled={busy || !valid} onClick={() => void save()}>
            {busy ? '保存中…' : '保存框架'}
          </Button>
        </>
      }
    >
      <div className="form-grid">
        <div className="field">
          <label className="field-label">名称</label>
          <input
            className="input"
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
        </div>
        <div className="field">
          <label className="field-label">分类</label>
          <select
            className="select"
            value={draft.category}
            onChange={(e) =>
              setDraft({ ...draft, category: e.target.value as FrameworkCategoryDto })
            }
          >
            {CATEGORIES.map((item) => (
              <option key={item} value={item}>
                {FRAMEWORK_CATEGORY_LABELS[item]}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="field">
        <label className="field-label">一句话用途总结</label>
        <textarea
          className="textarea"
          rows={2}
          value={draft.summary}
          onChange={(e) => setDraft({ ...draft, summary: e.target.value })}
        />
      </div>
      <div className="form-grid">
        <div className="field">
          <label className="field-label">目标时长（秒）</label>
          <input
            className="input"
            type="number"
            min={10}
            max={600}
            value={draft.targetDurationSec}
            onChange={(e) =>
              setDraft({ ...draft, targetDurationSec: Math.max(10, Number(e.target.value) || 60) })
            }
          />
        </div>
        <div className="field">
          <label className="field-label">适用平台</label>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            {PLATFORMS.map((item) => {
              const checked = draft.platformFit.includes(item);
              return (
                <button
                  key={item}
                  type="button"
                  className={`chip${checked ? ' is-on' : ''}`}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      platformFit: checked
                        ? draft.platformFit.filter((value) => value !== item)
                        : [...draft.platformFit, item],
                    })
                  }
                >
                  {CHANNEL_PLATFORM_LABELS[item] ?? item}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="section-title">
        结构槽位（合计{' '}
        <span className={pctSum === 100 ? 'is-success-text' : 'is-danger-text'}>{pctSum}%</span>）
      </div>
      {draft.slots.map((slot, index) => (
        <div key={`${slot.stepNo}-${index}`} className="framework-editor-slot">
          <div className="form-grid">
            <div className="field">
              <label className="field-label">第 {index + 1} 步名称</label>
              <input
                className="input"
                value={slot.name}
                onChange={(e) => patchSlot(index, { name: e.target.value })}
              />
            </div>
            <div className="field">
              <label className="field-label">占比 %</label>
              <input
                className="input"
                type="number"
                min={5}
                max={60}
                value={slot.pct}
                onChange={(e) => patchSlot(index, { pct: Number(e.target.value) || 5 })}
              />
            </div>
            <div className="field">
              <label className="field-label">功能角色</label>
              <select
                className="select"
                value={slot.roleTag}
                onChange={(e) =>
                  patchSlot(index, { roleTag: e.target.value as FrameworkSlotDto['roleTag'] })
                }
              >
                {Object.entries(ROLE_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="field">
            <label className="field-label">可复用句式（用 {'{槽位}'} 标记占位）</label>
            <textarea
              className="textarea"
              rows={2}
              value={slot.formula}
              onChange={(e) => patchSlot(index, { formula: e.target.value })}
            />
          </div>
          <div className="form-grid">
            <div className="field">
              <label className="field-label">写作要点</label>
              <textarea
                className="textarea"
                rows={2}
                value={slot.writingTips}
                onChange={(e) => patchSlot(index, { writingTips: e.target.value })}
              />
            </div>
            <div className="field">
              <label className="field-label">简短示例</label>
              <textarea
                className="textarea"
                rows={2}
                value={slot.exampleSnippet}
                onChange={(e) => patchSlot(index, { exampleSnippet: e.target.value })}
              />
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            disabled={draft.slots.length <= 3}
            onClick={() => {
              setDraft((current) => ({
                ...current,
                slots: current.slots
                  .filter((_, slotIndex) => slotIndex !== index)
                  .map((item, slotIndex) => ({ ...item, stepNo: slotIndex + 1 })),
              }));
            }}
          >
            删除此槽位
          </Button>
        </div>
      ))}
      <div className="row">
        <Button
          variant="secondary"
          size="sm"
          disabled={draft.slots.length >= 7}
          onClick={() =>
            setDraft((current) => ({
              ...current,
              slots: [
                ...current.slots,
                {
                  stepNo: current.slots.length + 1,
                  name: '新步骤',
                  pct: 10,
                  roleTag: 'method',
                  formula: '{真实事实}',
                  writingTips: '',
                  exampleSnippet: '',
                },
              ],
            }))
          }
        >
          添加槽位
        </Button>
      </div>

      <div className="section-title">必填真实事实（至少 2 个）</div>
      {draft.requiredFacts.map((fact, index) => (
        <div key={`${fact.key}-${index}`} className="form-grid">
          <div className="field">
            <label className="field-label">字段 Key</label>
            <input
              className="input"
              value={fact.key}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  requiredFacts: draft.requiredFacts.map((item, itemIndex) =>
                    itemIndex === index ? { ...item, key: e.target.value } : item,
                  ),
                })
              }
            />
          </div>
          <div className="field">
            <label className="field-label">给编导看的标签</label>
            <input
              className="input"
              value={fact.label}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  requiredFacts: draft.requiredFacts.map((item, itemIndex) =>
                    itemIndex === index ? { ...item, label: e.target.value } : item,
                  ),
                })
              }
            />
          </div>
          <div className="field">
            <label className="field-label">占位提示</label>
            <input
              className="input"
              value={fact.placeholder}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  requiredFacts: draft.requiredFacts.map((item, itemIndex) =>
                    itemIndex === index ? { ...item, placeholder: e.target.value } : item,
                  ),
                })
              }
            />
          </div>
          <div className="field">
            <label className="field-label">是否必填</label>
            <select
              className="select"
              value={fact.required ? 'yes' : 'no'}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  requiredFacts: draft.requiredFacts.map((item, itemIndex) =>
                    itemIndex === index ? { ...item, required: e.target.value === 'yes' } : item,
                  ),
                })
              }
            >
              <option value="yes">必填</option>
              <option value="no">可选</option>
            </select>
          </div>
        </div>
      ))}
      <div className="row">
        <Button
          variant="secondary"
          size="sm"
          onClick={() =>
            setDraft({
              ...draft,
              requiredFacts: [
                ...draft.requiredFacts,
                {
                  key: `fact_${draft.requiredFacts.length + 1}`,
                  label: '新事实',
                  placeholder: '填写真实信息',
                  required: false,
                },
              ],
            })
          }
        >
          添加事实字段
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={draft.requiredFacts.length <= 2}
          onClick={() => setDraft({ ...draft, requiredFacts: draft.requiredFacts.slice(0, -1) })}
        >
          删除最后一个
        </Button>
      </div>

      <div className="field">
        <label className="field-label">硬约束（每行一条）</label>
        <textarea
          className="textarea"
          rows={3}
          value={constraintsText}
          onChange={(e) => setConstraintsText(e.target.value)}
        />
      </div>
      {pctSum !== 100 ? (
        <div className="field-hint is-warning">槽位占比合计必须为 100%，当前 {pctSum}%。</div>
      ) : null}
    </Modal>
  );
}
