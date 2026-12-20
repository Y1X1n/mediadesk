import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';

interface MediaImportDialogModel {
  importing: boolean;
  setImportOpen: React.Dispatch<React.SetStateAction<boolean>>;
  importMedia: () => Promise<void>;
  importNotice: string;
  importPaths: string;
  setImportPaths: React.Dispatch<React.SetStateAction<string>>;
}

export function MediaImportDialog({ model }: { model: MediaImportDialogModel }) {
  const { importing, setImportOpen, importMedia, importNotice, importPaths, setImportPaths } = model;
  return (
    <Modal
          title="导入媒体"
          testId="media-import-modal"
          onClose={() => {
            if (!importing) {
              setImportOpen(false);
            }
          }}
          footer={
            <>
              <Button
                variant="ghost"
                size="sm"
                disabled={importing}
                onClick={() => setImportOpen(false)}
              >
                取消
              </Button>
              <Button
                variant="primary"
                size="sm"
                data-testid="media-import-confirm"
                disabled={importing}
                onClick={() => void importMedia()}
              >
                {importing ? '导入中…' : '导入'}
              </Button>
            </>
          }
        >
          <div className="field">
            {importNotice && (
              <div role="status" className="cc-notice">
                {importNotice}
              </div>
            )}
            <label className="field-label">素材绝对路径</label>
            <textarea
              className="textarea"
              rows={4}
              aria-label="素材绝对路径"
              data-testid="media-import-paths"
              value={importPaths}
              placeholder={
                'C:\\Users\\you\\Videos\\clip.mp4\n/Users/you/Movies/clip.mov\n多个文件用换行或分号分隔，路径含分号时请用双引号包住'
              }
              onChange={(event) => setImportPaths(event.target.value)}
            />
            <div className="field-hint">
              在资源管理器选择文件，按 Ctrl+Shift+C
              复制路径，再粘贴到这里。每行一个文件，可带引号；单个文件不超过 2 GB。
            </div>
          </div>
        </Modal>
  );
}
