import { Button } from '../../components/ui/Button';

interface PublicationPreflightCardModel {
  preflight: { key: string; label: string; status: "ok" | "warn" | "none"; hint: string; }[];
  scanBusy: boolean;
  rendering: boolean;
  busy: string | null;
  hasDraft: boolean;
  runPreflightScan: () => Promise<void>;
  previewReady: boolean;
  preflightChecks: Record<string, boolean>;
  setPreflightChecks: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
}

export function PublicationPreflightCard({ model }: { model: PublicationPreflightCardModel }) {
  const { preflight, scanBusy, rendering, busy, hasDraft, runPreflightScan, previewReady, preflightChecks, setPreflightChecks } = model;
  return (
    <section className="card" style={{ margin: '0 24px 12px' }} data-testid="publish-preflight">
          <details className="card-body">
            <summary className="card-title">发布前检查 · 已完成 {preflight.filter((item) => item.status === 'ok').length}/{preflight.length}</summary>
            <div className="row-between">
              <span className="text-xs muted">检查标题、摘要和已保存文案。扫描仅提示部分风险，不替代人工审核。</span>
              <Button variant="secondary" size="sm" disabled={scanBusy || rendering || busy !== null || hasDraft} onClick={() => void runPreflightScan()}>
                {scanBusy ? '扫描中…' : '一键合规扫描'}
              </Button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 8 }}>
              {preflight.map((item) => (
                <div key={item.key} className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="text-sm">
                    <span
                      className={item.status === 'ok' ? 'is-success' : item.status === 'warn' ? '' : 'muted'}
                      style={
                        item.status === 'ok'
                          ? { color: 'var(--md-ok)', fontWeight: 600 }
                          : item.status === 'warn'
                            ? { color: 'var(--md-warn)', fontWeight: 600 }
                            : { color: 'var(--md-muted)' }
                      }
                    >
                      {item.status === 'ok' ? '✓ ' : item.status === 'warn' ? '! ' : '○ '}
                    </span>
                    {item.label}
                    <span className="text-xs muted" style={{ marginLeft: 8 }}>
                      {item.hint}
                    </span>
                  </span>
                  {item.key === 'ai-label' || item.key === 'preview' ? (
                    <label className="text-xs">
                      <input
                        type="checkbox"
                        data-testid={`preflight-${item.key}`} aria-label={`确认${item.label}`}
                        disabled={item.key === 'preview' && !previewReady}
                        checked={preflightChecks[item.key] === true && (item.key !== 'preview' || previewReady)}
                        onChange={(event) => {
                          setPreflightChecks((current) => ({ ...current, [item.key]: event.target.checked }));
                        }}
                      />{' '}
                      已确认
                    </label>
                  ) : null}
                </div>
              ))}
            </div>
          </details>
        </section>
  );
}
