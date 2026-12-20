import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';

interface RadarLinkImportDialogModel {
  setShowUrl: React.Dispatch<React.SetStateAction<boolean>>;
  busy: string | null;
  importUrl: () => Promise<void>;
  urlInput: string;
  setUrlInput: React.Dispatch<React.SetStateAction<string>>;
}

export function RadarLinkImportDialog({ model }: { model: RadarLinkImportDialogModel }) {
  const { setShowUrl, busy, importUrl, urlInput, setUrlInput } = model;
  return (
    <Modal
          title="抓取网页参考"
          onClose={() => setShowUrl(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setShowUrl(false)}>
                取消
              </Button>
              <Button variant="primary" disabled={busy === 'url'} onClick={() => void importUrl()}>
                {busy === 'url' ? '抓取中…' : '抓取并入库'}
              </Button>
            </>
          }
        >
          <div className="field">
            <label className="field-label">网页地址</label>
            <input
              className="input"
              aria-label="参考网页地址" value={urlInput}
              placeholder="https://..."
              onChange={(event) => setUrlInput(event.target.value)}
            />
            <div className="field-hint">
              仅支持 http/https 公网地址；会拦截本机、私网与 IPv4-mapped IPv6 地址。
            </div>
          </div>
        </Modal>
  );
}
