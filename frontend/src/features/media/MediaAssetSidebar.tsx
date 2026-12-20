import { Icon, type IconName } from '../../components/Icons';
import { Button } from '../../components/ui/Button';
import type { MediaAssetDto } from '../../shared/types';
import type { OriginalDraft } from './mediaLocalDrafts';

interface MediaAssetSidebarModel {
  assets: MediaAssetDto[];
  preoccupied: boolean;
  refreshAssets: () => Promise<void>;
  selectedId: string | null;
  setSelectedId: React.Dispatch<React.SetStateAction<string | null>>;
  KIND_ICONS: Record<string, IconName>;
  KIND_LABELS: Record<string, string>;
  formatClockTime: (ms: number | null) => string;
  originalDrafts: Map<string, OriginalDraft>;
  activeProjectId: string | null;
}

export function MediaAssetSidebar({ model }: { model: MediaAssetSidebarModel }) {
  const { assets, preoccupied, refreshAssets, selectedId, setSelectedId, KIND_ICONS, KIND_LABELS, formatClockTime, originalDrafts, activeProjectId } = model;
  return (
    <div className="media-side">
              <div className="media-side-head">
                <span className="text-xs secondary">素材 {assets.length}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={preoccupied}
                  onClick={() => void refreshAssets()}
                >
                  刷新
                </Button>
              </div>
              <div className="media-list" data-testid="media-list">
                {assets.length === 0 ? (
                  <div className="text-xs muted" style={{ padding: 12 }}>
                    还没有素材，点击右上角「导入媒体」。
                  </div>
                ) : (
                  assets.map((asset) => (
                    <button
                      key={asset.id}
                      type="button"
                      className={`media-item${asset.id === selectedId ? ' is-active' : ''}`}
                      data-testid={`media-item-${asset.id}`}
                      disabled={preoccupied}
                      aria-pressed={asset.id === selectedId}
                      title={asset.filename}
                      onClick={() => setSelectedId(asset.id)}
                    >
                      <span className="media-item-icon">
                        <Icon name={KIND_ICONS[asset.kind] ?? 'file'} size={15} />
                      </span>
                      <span className="media-item-main">
                        <span className="media-item-name">{asset.filename}</span>
                        <span className="media-item-meta">
                          {asset.kind === 'image' || asset.kind === 'cover'
                            ? `图片 · ${asset.width ?? '?'}×${asset.height ?? '?'}`
                            : `${KIND_LABELS[asset.kind] ?? asset.kind} · ${formatClockTime(asset.durationMs)}`}
                          {originalDrafts.has(activeProjectId + ':' + asset.id) ? ' · 有草稿' : ''}
                          {asset.kind === 'image' && asset.meta['isCover'] === true
                            ? ' · 封面'
                            : ''}
                        </span>
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
  );
}
