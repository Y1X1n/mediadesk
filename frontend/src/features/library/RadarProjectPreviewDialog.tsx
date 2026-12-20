import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import type { ReferenceDto } from '../../shared/types';
import type { ProjectPreview } from '../../pages/RadarPage';

interface RadarProjectPreviewDialogModel {
  busy: string | null;
  setPreview: React.Dispatch<React.SetStateAction<ProjectPreview | null>>;
  actionBlocked: boolean;
  preview: ProjectPreview;
  createProjectFromAngle: () => Promise<void>;
  changedNotice: React.JSX.Element | null;
  selected: ReferenceDto;
}

export function RadarProjectPreviewDialog({ model }: { model: RadarProjectPreviewDialogModel }) {
  const { busy, setPreview, actionBlocked, preview, createProjectFromAngle, changedNotice, selected } = model;
  return (
    <Modal title="基于角度创建项目" testId="angle-preview"
          onClose={() => { if (!busy) setPreview(null); }}
          footer={<>
            <Button variant="ghost" disabled={Boolean(busy)} onClick={() => setPreview(null)}>取消</Button>
            <Button variant="primary" data-testid="angle-confirm-create"
              disabled={actionBlocked || !preview.title.trim() || (preview.includeOpening && !preview.opening.trim())}
              onClick={() => void createProjectFromAngle()}>
              {busy === 'project' ? '正在创建…' : '创建并进入创作室'}
            </Button>
          </>}>
          {changedNotice}
          <div className="radar-context">
            <div className="text-xs muted">来源 · {selected.title}</div>
            <div className="text-sm">项目目标：{preview.angle.statement}</div>
          </div>
          <label className="field">
            <span className="field-label">项目名称</span>
            <input className="input" value={preview.title} disabled={Boolean(busy)}
              onChange={(event) => setPreview({ ...preview, title: event.target.value })} />
          </label>
          <label className="radar-check">
            <input type="checkbox" checked={preview.includeOpening} disabled={Boolean(busy)}
              onChange={(event) => setPreview({ ...preview, includeOpening: event.target.checked })} />
            用角度主张作为主稿开头
          </label>
          {preview.includeOpening ? (
            <label className="field">
              <span className="field-label">主稿开头（可编辑）</span>
              <textarea className="textarea" rows={4} value={preview.opening} disabled={Boolean(busy)}
                onChange={(event) => setPreview({ ...preview, opening: event.target.value })} />
            </label>
          ) : <div className="text-sm">主稿留空，角度主张仅作为项目目标。</div>}
          <p className="text-xs muted">仅创建本地项目，不调用模型。不会复制参考原文、个人备注或其他角度字段。</p>
        </Modal>
  );
}
