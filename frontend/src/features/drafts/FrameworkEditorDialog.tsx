import { ROLE_LABELS } from '../../components/ScriptRhythm';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import type { FrameworkDraftDto, FrameworkSlotDto, RequiredFactDto } from '../../shared/types';

interface FrameworkEditorDialogModel {
  editingId: string | null;
  closeEditor: () => void;
  draftProblem: string;
  busy: string | null;
  saveFramework: () => Promise<void>;
  editFailure: string;
  setActiveEdit: React.Dispatch<React.SetStateAction<boolean>>;
  draft: FrameworkDraftDto;
  setDraft: React.Dispatch<React.SetStateAction<FrameworkDraftDto>>;
  CATEGORIES: string[];
  CATEGORY_LABELS: Record<string, string>;
  PLATFORMS: string[];
  PLATFORM_LABELS: Record<string, string>;
  slotSum: number;
  updateSlot: (index: number, patch: Partial<FrameworkSlotDto>) => void;
  emptySlot: (stepNo: number) => FrameworkSlotDto;
  updateFact: (index: number, patch: Partial<RequiredFactDto>) => void;
  constraintsText: string;
  setConstraintsText: React.Dispatch<React.SetStateAction<string>>;
}

export function FrameworkEditorDialog({ model }: { model: FrameworkEditorDialogModel }) {
  const { editingId, closeEditor, draftProblem, busy, saveFramework, editFailure, setActiveEdit, draft, setDraft, CATEGORIES, CATEGORY_LABELS, PLATFORMS, PLATFORM_LABELS, slotSum, updateSlot, emptySlot, updateFact, constraintsText, setConstraintsText } = model;
  return (
    <Modal
          title={editingId !== null ? '编辑文案框架' : '新建文案框架'}
          testId="framework-editor"
          onClose={closeEditor}
          footer={
            <>
              <div style={{ marginRight: 'auto' }} className="text-xs" role="status">
                {draftProblem || '结构与事实字段已就绪'}
              </div>
              <Button variant="ghost" disabled={busy === 'create'} onClick={closeEditor}>
                取消
              </Button>
              <Button
                variant="primary"
                disabled={busy === 'create' || Boolean(draftProblem)}
                onClick={() => void saveFramework()}
              >
                {busy === 'create' ? '保存中…' : editingId !== null ? '保存修改' : '保存框架'}
              </Button>
            </>
          }
        >
          {editFailure && (
            <p role="alert" className="fw-failure">
              {editFailure} 输入内容仍在，请检查后重试。
            </p>
          )}
          <fieldset
            className="fw-edit-fields"
            disabled={busy === 'create'}
            onChange={() => setActiveEdit(true)}
            onClick={(e) => {
              if ((e.target as HTMLElement).closest('button')) setActiveEdit(true);
            }}
          >
            <div className="form-grid">
              <div className="field">
                <label className="field-label" htmlFor="fw-1">
                  框架名称
                </label>
                <input
                  id="fw-1"
                  className="input"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="fw-2">
                  分类
                </label>
                <select
                  id="fw-2"
                  className="select"
                  value={draft.category}
                  onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_LABELS[c]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="fw-3">
                简介
              </label>
              <input
                id="fw-3"
                className="input"
                value={draft.summary}
                onChange={(e) => setDraft({ ...draft, summary: e.target.value })}
              />
            </div>
            <div className="form-grid">
              <div className="field">
                <label className="field-label" htmlFor="fw-4">
                  目标时长（秒）
                </label>
                <input
                  id="fw-4"
                  className="input"
                  type="number"
                  min={1}
                  value={draft.targetDurationSec}
                  onChange={(e) =>
                    setDraft({ ...draft, targetDurationSec: Number(e.target.value) })
                  }
                />
              </div>
              <div className="field">
                <div className="field-label">适配平台</div>
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  {PLATFORMS.map((p) => (
                    <label key={p} className="text-sm">
                      <input
                        type="checkbox"
                        checked={draft.platformFit.includes(p)}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            platformFit: e.target.checked
                              ? [...prev.platformFit, p]
                              : prev.platformFit.filter((x) => x !== p),
                          }))
                        }
                      />{' '}
                      {PLATFORM_LABELS[p]}
                    </label>
                  ))}
                </div>
              </div>
            </div>
            <div className="fw-distribute">
              <h3>分段占比 {slotSum}% / 100%</h3>
              <Button
                size="sm"
                onClick={() => {
                  setActiveEdit(true);
                  setDraft((prev) => ({
                    ...prev,
                    slots: prev.slots.map((slot, i) => ({
                      ...slot,
                      pct:
                        Math.floor(100 / prev.slots.length) + (i < 100 % prev.slots.length ? 1 : 0),
                    })),
                  }));
                }}
              >
                均分占比
              </Button>
            </div>
            {draft.slots.map((slot, index) => (
              <div key={index} className="framework-editor-slot">
                <div className="form-grid">
                  <div className="field">
                    <label className="field-label" htmlFor={'fw-5-' + index}>
                      名称
                    </label>
                    <input
                      id={'fw-5-' + index}
                      className="input"
                      value={slot.name}
                      onChange={(e) => updateSlot(index, { name: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor={'fw-6-' + index}>
                      占比 %
                    </label>
                    <input
                      id={'fw-6-' + index}
                      className="input"
                      type="number"
                      min={5}
                      max={60}
                      value={slot.pct}
                      onChange={(e) => updateSlot(index, { pct: Number(e.target.value) })}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor={'fw-7-' + index}>
                      角色
                    </label>
                    <select
                      id={'fw-7-' + index}
                      className="select"
                      value={slot.roleTag}
                      onChange={(e) => updateSlot(index, { roleTag: e.target.value })}
                    >
                      {Object.keys(ROLE_LABELS).map((role) => (
                        <option key={role} value={role}>
                          {ROLE_LABELS[role]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor={'fw-8-' + index}>
                      公式（用 {'{事实}'} 占位）
                    </label>
                    <input
                      id={'fw-8-' + index}
                      className="input"
                      value={slot.formula}
                      onChange={(e) => updateSlot(index, { formula: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor={'fw-9-' + index}>
                      写作要点
                    </label>
                    <input
                      id={'fw-9-' + index}
                      className="input"
                      value={slot.writingTips}
                      onChange={(e) => updateSlot(index, { writingTips: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor={'fw-10-' + index}>
                      简短示例
                    </label>
                    <input
                      id={'fw-10-' + index}
                      className="input"
                      value={slot.exampleSnippet}
                      onChange={(e) => updateSlot(index, { exampleSnippet: e.target.value })}
                    />
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={draft.slots.length <= 3}
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      slots: prev.slots.filter((_, i) => i !== index),
                    }))
                  }
                >
                  删除槽位
                </Button>
              </div>
            ))}
            <Button
              variant="secondary"
              size="sm"
              disabled={draft.slots.length >= 7}
              onClick={() =>
                setDraft((prev) => ({
                  ...prev,
                  slots: [...prev.slots, emptySlot(prev.slots.length + 1)],
                }))
              }
            >
              + 加槽位
            </Button>
            <h3>事实字段（至少 2 项，按需设为必填）</h3>
            {draft.requiredFacts.map((fact, index) => (
              <div key={index} className="framework-editor-slot">
                <div className="form-grid">
                  <div className="field">
                    <label className="field-label" htmlFor={'fw-11-' + index}>
                      键
                    </label>
                    <input
                      id={'fw-11-' + index}
                      className="input"
                      value={fact.key}
                      onChange={(e) => updateFact(index, { key: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor={'fw-12-' + index}>
                      标签
                    </label>
                    <input
                      id={'fw-12-' + index}
                      className="input"
                      value={fact.label}
                      onChange={(e) => updateFact(index, { label: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor={'fw-13-' + index}>
                      占位提示
                    </label>
                    <input
                      id={'fw-13-' + index}
                      className="input"
                      value={fact.placeholder}
                      onChange={(e) => updateFact(index, { placeholder: e.target.value })}
                    />
                  </div>
                  <label className="text-sm">
                    <input
                      type="checkbox"
                      checked={fact.required}
                      onChange={(e) => updateFact(index, { required: e.target.checked })}
                    />{' '}
                    必填
                  </label>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={draft.requiredFacts.length <= 2}
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      requiredFacts: prev.requiredFacts.filter((_, i) => i !== index),
                    }))
                  }
                >
                  删除
                </Button>
              </div>
            ))}
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                setDraft((prev) => ({
                  ...prev,
                  requiredFacts: [
                    ...prev.requiredFacts,
                    {
                      key: Array.from(
                        { length: prev.requiredFacts.length + 1 },
                        (_, i) => 'fact_' + (i + 1),
                      ).find((k) => !prev.requiredFacts.some((f) => f.key === k))!,
                      label: '',
                      placeholder: '',
                      required: false,
                    },
                  ],
                }))
              }
            >
              + 加事实项
            </Button>
            <div className="field" style={{ marginTop: 12 }}>
              <label className="field-label" htmlFor="fw-14">
                硬约束（每行一条）
              </label>
              <textarea
                id="fw-14"
                className="input"
                rows={3}
                value={constraintsText}
                onChange={(e) => setConstraintsText(e.target.value)}
              />
            </div>
          </fieldset>
        </Modal>
  );
}
