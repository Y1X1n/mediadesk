import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import type { VersionPreview } from './manuscriptModels';

interface ManuscriptVersionPreviewModel {
  preview: VersionPreview;
  applying: boolean;
  setPreview: React.Dispatch<React.SetStateAction<VersionPreview | null>>;
  ready: boolean;
  saving: boolean;
  content: string;
  applyPreview: () => Promise<void>;
}

export function ManuscriptVersionPreview({ model }: { model: ManuscriptVersionPreviewModel }) {
  const { preview, applying, setPreview, ready, saving, content, applyPreview } = model;
  return (
    <Modal
          title={`版本预览：${preview.label}`}
          onClose={() => {
            if (!applying) setPreview(null);
          }}
          footer={
            <>
              <Button
                variant="ghost"
                disabled={applying}
                onClick={() => {
                  setPreview(null);
                }}
              >
                关闭
              </Button>
              <Button
                variant="primary"
                data-testid="apply-version"
                disabled={!ready || saving || preview.content === content}
                onClick={() => void applyPreview()}
              >
                应用到主稿
              </Button>
            </>
          }
        >
          <div className="field-hint mono">{preview.relPath}</div>
          <p className="text-sm muted">
            {preview.content === content ? '这份内容与当前主稿相同。' : '应用前会先备份当前主稿，可在历史版本中找回。'}
          </p>
          <pre
            className="text-sm"
            style={{
              whiteSpace: 'pre-wrap',
              margin: 0,
              lineHeight: 1.8,
              maxHeight: 420,
              overflow: 'auto',
            }}
          >
            {preview.content.length === 0 ? '（空版本）' : preview.content}
          </pre>
        </Modal>
  );
}
