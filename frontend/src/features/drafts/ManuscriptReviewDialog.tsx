import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import type { ToastApi } from '../../components/ui/Toast';
import { errorMessage, unwrap } from '../../lib/api';
import type { DeaiScanDto, ProjectDto, ScriptVersionDto } from '../../shared/types';

interface ManuscriptReviewDialogModel {
  setDeaiOpen: React.Dispatch<React.SetStateAction<boolean>>;
  deaiBusy: boolean;
  setDeaiBusy: React.Dispatch<React.SetStateAction<boolean>>;
  activeProject: ProjectDto;
  contentRef: React.RefObject<string>;
  setDeaiScan: React.Dispatch<React.SetStateAction<DeaiScanDto | null>>;
  toast: ToastApi;
  runDeaiRewrite: () => Promise<void>;
  deaiResult: { version: ScriptVersionDto; text: string; scan: DeaiScanDto; } | null;
  applyVersionRelPath: (relPath: string, label: string, target: string) => Promise<boolean>;
  deaiScan: DeaiScanDto | null;
}

export function ManuscriptReviewDialog({ model }: { model: ManuscriptReviewDialogModel }) {
  const { setDeaiOpen, deaiBusy, setDeaiBusy, activeProject, contentRef, setDeaiScan, toast, runDeaiRewrite, deaiResult, applyVersionRelPath, deaiScan } = model;
  return (
    <Modal
          title="去 AI 味扫描与重写"
          testId="deai-modal"
          onClose={() => {
            setDeaiOpen(false);
          }}
          footer={
            <>
              <Button
                variant="secondary"
                size="sm"
                disabled={deaiBusy}
                onClick={() => {
                  void (async () => {
                    setDeaiBusy(true);
                    try {
                      const scan = await unwrap(
                        window.mediadesk.writing.deaiScan(activeProject.id, contentRef.current),
                      );
                      setDeaiScan(scan);
                    } catch (error) {
                      toast.notify(errorMessage(error), 'error');
                    } finally {
                      setDeaiBusy(false);
                    }
                  })();
                }}
              >
                重新扫描
              </Button>
              <Button
                variant="primary"
                size="sm"
                data-testid="deai-rewrite"
                disabled={deaiBusy}
                onClick={() => void runDeaiRewrite()}
              >
                {deaiBusy ? '处理中…' : '去 AI 味重写'}
              </Button>
              {deaiResult === null ? null : (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    void (async () => {
                      const applied = await applyVersionRelPath(
                        deaiResult.version.relPath,
                        deaiResult.version.label,
                        deaiResult.text,
                      );
                      if (applied) {
                        setDeaiOpen(false);
                      }
                    })();
                  }}
                >
                  应用到主稿
                </Button>
              )}
              <Button variant="ghost" size="sm" onClick={() => setDeaiOpen(false)}>
                关闭
              </Button>
            </>
          }
        >
          <div className="row-between">
            <span className="text-sm">扫描当前编辑内容</span>
            {deaiScan === null ? null : (
              <span
                className={`badge${
                  deaiScan.risk === 'clean'
                    ? ' is-success'
                    : deaiScan.risk === 'high'
                      ? ' is-danger'
                      : ' is-warning'
                }`}
              >
                {deaiScan.risk === 'clean'
                  ? '未命中套话'
                  : `命中 ${deaiScan.termCount + deaiScan.patternCount} 处 · ${
                      deaiScan.risk === 'high'
                        ? '风险高'
                        : deaiScan.risk === 'medium'
                          ? '风险中'
                          : '风险低'
                    }`}
              </span>
            )}
          </div>
          {deaiScan === null ? (
            <div className="text-xs muted">扫描中…</div>
          ) : deaiScan.hits.length === 0 ? (
            <div className="text-xs muted">没有命中黑名单套话，保持当前写法即可。</div>
          ) : (
            <div className="deai-hits">
              {deaiScan.hits.map((hit, index) => (
                <div key={`${hit.text}-${index}`} className="deai-hit">
                  <span className="badge is-warning">
                    {hit.kind === 'term' ? '套话词' : '机械句式'}
                  </span>
                  <span className="text-sm">{hit.text}</span>
                  <span className="text-xs muted">{hit.excerpt}</span>
                </div>
              ))}
            </div>
          )}
          {deaiResult === null ? null : (
            <div className="deai-compare">
              <div className="card-title">改写后（仍命中 {deaiResult.scan.hits.length} 处）</div>
              <pre className="deai-pre">{deaiResult.text}</pre>
            </div>
          )}
        </Modal>
  );
}
