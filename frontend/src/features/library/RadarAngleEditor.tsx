import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import type { ReferenceDto } from '../../shared/types';
import type { AngleDraft } from '../../pages/RadarPage';

interface RadarAngleEditorModel {
  angleDraft: AngleDraft;
  busy: string | null;
  setAngleDraft: React.Dispatch<React.SetStateAction<AngleDraft | null>>;
  actionBlocked: boolean;
  saveAngle: () => Promise<void>;
  changedNotice: React.JSX.Element | null;
  selected: ReferenceDto | null;
}

export function RadarAngleEditor({ model }: { model: RadarAngleEditorModel }) {
  const { angleDraft, busy, setAngleDraft, actionBlocked, saveAngle, changedNotice, selected } = model;
  return (
    <Modal
          title={angleDraft.id === null ? '手动添加角度' : '编辑角度'}
          onClose={() => { if (!busy) setAngleDraft(null); }}
          footer={
            <>
              <Button variant="ghost" disabled={Boolean(busy)} onClick={() => setAngleDraft(null)}>
                取消
              </Button>
              <Button
                variant="primary"
                disabled={actionBlocked || !angleDraft.statement.trim()}
                onClick={() => void saveAngle()}
              >
                {busy === 'save-angle' ? '正在保存…' : '保存角度'}
              </Button>
            </>
          }
        >
          {changedNotice}
          <div className="radar-context text-xs muted">来源 · {selected?.title}。个人备注不会带入项目。</div>
          <div className="field">
            <label className="field-label">表达角度 / 切入点</label>
            <textarea
              className="textarea"
              rows={3}
              aria-label="角度主张" disabled={Boolean(busy)} value={angleDraft.statement}
              onChange={(event) => setAngleDraft({ ...angleDraft, statement: event.target.value })}
            />
          </div>
          <div className="form-grid">
            <div className="field">
              <label className="field-label">适用受众</label>
              <input
                className="input"
                aria-label="目标受众" disabled={Boolean(busy)} value={angleDraft.audience}
                onChange={(event) => setAngleDraft({ ...angleDraft, audience: event.target.value })}
              />
            </div>
            <div className="field">
              <label className="field-label">来源定位</label>
              <input
                className="input"
                aria-label="原文定位" disabled={Boolean(busy)} value={angleDraft.locatorText}
                placeholder="原句或时间码"
                onChange={(event) =>
                  setAngleDraft({ ...angleDraft, locatorText: event.target.value })
                }
              />
            </div>
          </div>
          <div className="field">
            <label className="field-label">适用边界</label>
            <textarea
              className="textarea"
              rows={3}
              aria-label="适用边界" disabled={Boolean(busy)} value={angleDraft.limitations}
              onChange={(event) =>
                setAngleDraft({ ...angleDraft, limitations: event.target.value })
              }
            />
          </div>
          <div className="field">
            <label className="field-label">个人备注</label>
            <input
              className="input"
              aria-label="备注" disabled={Boolean(busy)} value={angleDraft.notes}
              onChange={(event) => setAngleDraft({ ...angleDraft, notes: event.target.value })}
            />
          </div>
        </Modal>
  );
}
