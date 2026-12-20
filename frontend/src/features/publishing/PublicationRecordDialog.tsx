import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import type { PlatformDto } from '../../shared/types';

interface PublicationRecordDialogModel {
  busy: string | null;
  setShowCreateRecord: React.Dispatch<React.SetStateAction<boolean>>;
  createRecord: () => Promise<void>;
  newRecordPlatform: string;
  setNewRecordPlatform: React.Dispatch<React.SetStateAction<string>>;
  platforms: PlatformDto[];
  reviewBusy: boolean;
  newRecordAt: string;
  setNewRecordAt: React.Dispatch<React.SetStateAction<string>>;
  newRecordUrl: string;
  setNewRecordUrl: React.Dispatch<React.SetStateAction<string>>;
}

export function PublicationRecordDialog({ model }: { model: PublicationRecordDialogModel }) {
  const { busy, setShowCreateRecord, createRecord, newRecordPlatform, setNewRecordPlatform, platforms, reviewBusy, newRecordAt, setNewRecordAt, newRecordUrl, setNewRecordUrl } = model;
  return (
    <Modal
          title="添加发布记录"
          onClose={() => { if (!busy) setShowCreateRecord(false); }}
          footer={
            <>
              <Button variant="ghost" disabled={busy !== null} onClick={() => setShowCreateRecord(false)}>
                取消
              </Button>
              <Button variant="primary" disabled={busy !== null} onClick={() => void createRecord()}>
                {busy ? '添加中…' : '添加'}
              </Button>
            </>
          }
        >
          <div className="field">
            <label className="field-label">平台</label>
            <select
              className="select"
              disabled={busy !== null} aria-label="发布平台" value={newRecordPlatform}
              onChange={(event) => setNewRecordPlatform(event.target.value)}
            >
              {platforms.map((platform) => (
                <option key={platform.id} value={platform.id}>
                  {platform.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="field-label">实际发布时间</label>
            <input className="input" type="datetime-local" aria-label="实际发布时间" disabled={reviewBusy}
              value={newRecordAt} onChange={(event) => setNewRecordAt(event.target.value)} />
            <span className="field-hint">仅登记已经发布的作品，不会向平台发送内容。</span>
          </div>
          <div className="field">
            <label className="field-label">发布链接（可选）</label>
            <input
              className="input"
              disabled={busy !== null} aria-label="添加发布链接" value={newRecordUrl}
              onChange={(event) => setNewRecordUrl(event.target.value)}
            />
          </div>
        </Modal>
  );
}
