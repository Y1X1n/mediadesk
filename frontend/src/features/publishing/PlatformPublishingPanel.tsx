import { MaitianExportPanel } from '../../components/publish/MaitianExportPanel';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import type { PlatformDto, PlatformExportResultDto, PublishVideoInventoryDto, PublishVideoPrepareDto } from '../../shared/types';

interface PlatformPublishingPanelModel {
  busy: string | null;
  prepareVideo: () => Promise<void>;
  videoInventory: PublishVideoInventoryDto | null;
  publishVideo: PublishVideoPrepareDto | null;
  videoCovers: { vertical: string; horizontal: string; };
  platformId: string;
  setPlatformResult: React.Dispatch<React.SetStateAction<(PlatformExportResultDto & { source: string; }) | null>>;
  setPlatformId: React.Dispatch<React.SetStateAction<string>>;
  platforms: PlatformDto[];
  hasDraft: boolean;
  exportPlatform: () => Promise<void>;
  platformResult: (PlatformExportResultDto & { source: string; }) | null;
  previewReady: boolean;
  copyPlatformText: () => Promise<void>;
  activeProjectId: string | null;
  setPublishModal: React.Dispatch<React.SetStateAction<{ recordId: string; url: string; at: string; } | null>>;
  publicationTime: (input?: string | null | undefined) => string;
}

export function PlatformPublishingPanel({ model }: { model: PlatformPublishingPanelModel }) {
  const { busy, prepareVideo, videoInventory, publishVideo, videoCovers, platformId, setPlatformResult, setPlatformId, platforms, hasDraft, exportPlatform, platformResult, previewReady, copyPlatformText, activeProjectId, setPublishModal, publicationTime } = model;
  return (
    <div className="publish-layout" data-testid="publish-platform">
            <div className="publish-config">
              <div className="field">
                <label className="field-label">项目视频检查</label>
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="publish-prepare-video"
                  disabled={busy !== null}
                  onClick={() => void prepareVideo()}
                >
                  {busy === 'prepare-video' ? '检查中…' : '检查已导入视频'}
                </Button>
                <div className="field-hint">
                  读取当前项目已导入的视频和已知时长，不会导入文件或自动抽取封面。
                </div>
                {videoInventory && (
                  <div className="platform-result" data-testid="publish-video-status" role="status">
                    {!videoInventory.videos.length && '当前项目还没有视频，请先在剪辑与素材中导入。'}
                    {videoInventory.videos.map((video) => (
                      <div key={video.assetId}>
                        {video.filename} · {typeof video.durationMs === 'number' ? `${(video.durationMs / 1000).toFixed(1)} 秒` : '时长未知'}
                      </div>
                    ))}
                  </div>
                )}
                {publishVideo === null ? null : (
                  <div className="platform-result" data-testid="publish-video-status">
                    <div className="card-title">{publishVideo.asset.filename}</div>
                    <div className="text-xs muted">
                      {publishVideo.asset.durationMs === null
                        ? '时长未探测'
                        : `${(publishVideo.asset.durationMs / 1000).toFixed(1)}s`}{' '}
                      · {publishVideo.asset.width ?? '?'}×{publishVideo.asset.height ?? '?'} ·{' '}
                      {String(
                        publishVideo.asset.meta['probed'] === true ? 'ffprobe 已探测' : '未探测',
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                      <figure style={{ margin: 0, flex: 1 }}>
                        {videoCovers.vertical.length > 0 ? (
                          <img
                            src={videoCovers.vertical}
                            alt="竖版首帧封面"
                            style={{ width: '100%', borderRadius: 8, display: 'block' }}
                          />
                        ) : null}
                        <figcaption className="text-xs muted">竖版 1080×1920</figcaption>
                      </figure>
                      <figure style={{ margin: 0, flex: 1 }}>
                        {videoCovers.horizontal.length > 0 ? (
                          <img
                            src={videoCovers.horizontal}
                            alt="横版首帧封面"
                            style={{ width: '100%', borderRadius: 8, display: 'block' }}
                          />
                        ) : null}
                        <figcaption className="text-xs muted">横版 1280×720</figcaption>
                      </figure>
                    </div>
                  </div>
                )}
              </div>
              <div className="field">
                <label className="field-label">目标平台</label>
                <select
                  className="select"
                  aria-label="目标平台" value={platformId}
                  disabled={busy !== null} onChange={(event) => { setPlatformResult(null); setPlatformId(event.target.value); }}
                >
                  {platforms.map((platform) => (
                    <option key={platform.id} value={platform.id}>
                      {platform.label}
                    </option>
                  ))}
                </select>
                <div className="field-hint">
                  按平台字数上限在本地截取项目标题和已保存正文，附项目标签与已有封面，不调用模型，也不自动发布。
                </div>
              </div>
              <Button
                variant="primary"
                size="sm"
                data-testid="platform-generate"
                disabled={busy !== null || hasDraft || !platforms.length}
                onClick={() => void exportPlatform()}
              >
                {busy === 'platform' ? '生成中…' : '生成适配导出包'}
              </Button>
              {platformResult === null ? (
                <div className="text-xs muted">还没有生成导出包。</div>
              ) : (
                <div className="platform-result" data-testid="platform-result">
                  <div className="card-title">{platformResult.adaptation.title}</div>
                  <div className="text-sm">{platformResult.adaptation.summary}</div>
                  <div className="text-xs muted">
                    {platformResult.adaptation.tags.map((tag) => `#${tag}`).join(' ')}
                  </div>
                  <div className="text-xs muted">
                    {platformResult.exportRelPath} · 校验和{' '}
                    {platformResult.manifest.checksum.slice(0, 12)}…
                  </div>
                  <div className="row" style={{ flexWrap: 'wrap' }}>
                    <Button variant="secondary" size="sm" disabled={busy !== null || !previewReady} onClick={() => void copyPlatformText()}>
                      复制文案
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        if (activeProjectId !== null) {
                          void window.mediadesk.media.openPath(
                            activeProjectId,
                            platformResult.exportRelPath,
                          );
                        }
                      }}
                    >
                      打开导出目录
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        setPublishModal({
                          recordId: platformResult.recordId,
                          url: '',
                          at: publicationTime(),
                        });
                      }}
                    >
                      标记为已发布
                    </Button>
                  </div>
                </div>
              )}
              <MaitianExportPanel />
            </div>
            <div className="wechat-preview-wrap">
              <EmptyState
                icon="share"
                title="合规导出说明"
                description="生成后请逐项核对截取的标题、简介和标签。普通导出包仅包含文案、清单和可用封面，不含视频；请在官方客户端自行上传发布。"
              />
            </div>
          </div>
  );
}
