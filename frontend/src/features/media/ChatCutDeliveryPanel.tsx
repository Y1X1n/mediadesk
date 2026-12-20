import type { EditTimelineDto, MediaAssetDto, RenderJobDto, RenderSettingsDto, TimelineViewDto } from '../../shared/types';
import { Button } from '../../components/ui/Button';
import { DeliveryShelf } from '../../components/media/DeliveryShelf';

interface ChatCutDeliveryPanelModel {
  job: RenderJobDto | null;
  JOB_LABELS: { queued: string; running: string; cancelling: string; succeeded: string; failed: string; cancelled: string; };
  activeRender: boolean;
  progress: number;
  op: { view: TimelineViewDto | null; timeline: EditTimelineDto | undefined; change: (patch: Partial<EditTimelineDto>) => void; apply: (title: string, action: (current: EditTimelineDto) => Promise<TimelineViewDto>) => void; reload: () => void; undo: () => void; redo: () => void; saveDraft: () => void; exportSrt: () => void; render: (outputName: string) => void; cancel: () => Promise<void>; job: RenderJobDto | null; srt: { relPath: string; fileName: string; } | null; busy: string; locked: boolean; error: string; feedback: string; pollError: boolean; conflict: boolean; dirty: boolean; canUndo: boolean; canRedo: boolean; };
  busy: string;
  projectId: string;
  t: EditTimelineDto;
  conflict: boolean;
  renderReady: boolean;
  source: MediaAssetDto;
  canRender: boolean | null;
  disabled: boolean;
  resolution: string;
  setRender: (changes: Partial<RenderSettingsDto>) => void;
  RESOLUTIONS: string[];
  render: RenderSettingsDto;
  SPEEDS: string[];
  outputName: string;
  setName: React.Dispatch<React.SetStateAction<string>>;
  hasSrt: boolean;
}

export function ChatCutDeliveryPanel({ model }: { model: ChatCutDeliveryPanelModel }) {
  const { job, JOB_LABELS, activeRender, progress, op, busy, projectId, t, conflict, renderReady, source, canRender, disabled, resolution, setRender, RESOLUTIONS, render, SPEEDS, outputName, setName, hasSrt } = model;
  return (
    <div className="cc-fields">
                <h3>
                  成片导出 <small>MP4 · H.264 / AAC</small>
                </h3>
                {job && (
                  <div className="cc-job">
                    <div role="status">
                      {JOB_LABELS[job.status]}
                      {activeRender ? ' · ' + progress + '%' : ''}
                      {op.pollError ? '，正在重连…' : ''}
                    </div>
                    {activeRender && <progress max={100} value={progress} aria-label="渲染进度" />}
                    {activeRender && (
                      <Button
                        size="sm"
                        disabled={!!busy || job.status === 'cancelling'}
                        onClick={() => void op.cancel()}
                      >
                        取消渲染
                      </Button>
                    )}
                    {job.status === 'failed' && job.error && <p role="alert">{job.error}</p>}
                  </div>
                )}
                <DeliveryShelf
                  key={projectId}
                  projectId={projectId}
                  refreshKey={JSON.stringify([t.revision, job?.id, job?.status, op.srt?.relPath])}
                  unsaved={op.dirty || conflict}
                />
                {!renderReady && (
                  <p role="status">
                    {source.kind !== 'video'
                      ? '纯音频暂不支持 MP4 合成，可导出字幕。'
                      : canRender === false
                        ? '未检测到 FFmpeg，请重新检测工具或先导出字幕。'
                        : '还没有可渲染的有效片段。'}
                  </p>
                )}
                <fieldset disabled={disabled}>
                  <div className="cc-pair">
                    <label>
                      画面尺寸
                      <select
                        className="select"
                        aria-label="画面尺寸"
                        value={resolution}
                        onChange={(e) => {
                          const [width, height] = e.target.value.split('x').map(Number);
                          setRender({ width, height });
                        }}
                      >
                        {!RESOLUTIONS.includes(resolution) && (
                          <option value={resolution}>{resolution}</option>
                        )}
                        {RESOLUTIONS.map((x) => (
                          <option key={x} value={x}>
                            {x.replace('x', ' × ')}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      编码速度
                      <select
                        aria-label="编码速度"
                        className="select"
                        value={render.preset}
                        onChange={(e) => setRender({ preset: e.target.value })}
                      >
                        {[...new Set([...SPEEDS, render.preset])].map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label>
                    文件名
                    <input
                      className="input"
                      placeholder="chatcut"
                      value={outputName}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </label>
                  <label className="cc-check">
                    <input
                      type="checkbox"
                      disabled={!hasSrt}
                      checked={render.burnSubtitles && hasSrt}
                      onChange={(e) => setRender({ burnSubtitles: e.target.checked })}
                    />
                    烧录字幕{!hasSrt ? '（暂无可用字幕）' : ''}
                  </label>
                  <Button
                    variant="primary"
                    data-testid="chatcut-render"
                    disabled={!renderReady}
                    onClick={() => op.render(outputName)}
                  >
                    {job?.status === 'failed' ? '重试渲染' : '开始渲染'}
                  </Button>
                  <Button
                    variant="secondary"
                    data-testid="chatcut-srt"
                    disabled={!hasSrt}
                    onClick={op.exportSrt}
                  >
                    导出剪后 SRT
                  </Button>
                  <p>
                    导出前自动保存。每次生成独立文件，保留最近 20 条记录。更早的文件仍在项目的 exports 目录。
                  </p>
                </fieldset>
              </div>
  );
}
