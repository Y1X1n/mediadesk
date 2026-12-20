import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';

interface MarkPublishedDialogModel {
  busy: string | null;
  setPublishModal: React.Dispatch<React.SetStateAction<{ recordId: string; url: string; at: string; } | null>>;
  confirmPublished: () => Promise<void>;
  publishModal: { recordId: string; url: string; at: string; };
}

export function MarkPublishedDialog({ model }: { model: MarkPublishedDialogModel }) {
  const { busy, setPublishModal, confirmPublished, publishModal } = model;
  return (
    <Modal
          title="标记为已发布"
          onClose={() => { if (!busy) setPublishModal(null); }}
          footer={
            <>
              <Button variant="ghost" disabled={busy !== null} onClick={() => setPublishModal(null)}>
                取消
              </Button>
              <Button variant="primary" disabled={busy !== null} onClick={() => void confirmPublished()}>
                {busy ? '保存中…' : '保存'}
              </Button>
            </>
          }
        >
          <div className="field">
            <label className="field-label">发布链接</label>
            <input
              className="input"
              disabled={busy !== null} aria-label="发布链接" value={publishModal.url}
              placeholder="https://..."
              onChange={(event) => setPublishModal({ ...publishModal, url: event.target.value })}
            />
          </div>
          <div className="field">
            <label className="field-label">发布日期</label>
            <input
              className="input"
              type="datetime-local" disabled={busy !== null} aria-label="发布日期" value={publishModal.at}
              onChange={(event) => setPublishModal({ ...publishModal, at: event.target.value })}
            />
          </div>
        </Modal>
  );
}
