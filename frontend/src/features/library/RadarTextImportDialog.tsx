import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';

interface RadarTextImportDialogModel {
  setShowText: React.Dispatch<React.SetStateAction<boolean>>;
  busy: string | null;
  importText: () => Promise<void>;
  textTitle: string;
  setTextTitle: React.Dispatch<React.SetStateAction<string>>;
  textBody: string;
  setTextBody: React.Dispatch<React.SetStateAction<string>>;
}

export function RadarTextImportDialog({ model }: { model: RadarTextImportDialogModel }) {
  const { setShowText, busy, importText, textTitle, setTextTitle, textBody, setTextBody } = model;
  return (
    <Modal
          title="粘贴参考文案"
          onClose={() => setShowText(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setShowText(false)}>
                取消
              </Button>
              <Button
                variant="primary"
                disabled={busy === 'text'}
                onClick={() => void importText()}
              >
                {busy === 'text' ? '入库中…' : '入库'}
              </Button>
            </>
          }
        >
          <div className="field">
            <label className="field-label">标题（可选）</label>
            <input
              className="input"
              aria-label="参考标题" value={textTitle}
              onChange={(event) => setTextTitle(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="field-label">正文</label>
            <textarea
              className="textarea"
              rows={10}
              aria-label="参考正文" value={textBody}
              placeholder="粘贴口播文案或文章正文…"
              onChange={(event) => setTextBody(event.target.value)}
            />
          </div>
        </Modal>
  );
}
