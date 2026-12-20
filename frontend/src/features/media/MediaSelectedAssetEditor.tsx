import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import type { EditPlanDto, MediaAssetDto, SubtitleCueDto } from '../../shared/types';
import { formatDateTime } from '../../shared/types';
import type { CueDraft, MediaTab, OriginalSrt, PlanClipDraft } from './mediaContracts';
import { MediaCoverEditor } from './MediaCoverEditor';
import { MediaEditPlanEditor } from './MediaEditPlanEditor';
import type { OriginalDraft } from './mediaLocalDrafts';
import { OriginalSubtitleEditor } from './OriginalSubtitleEditor';

interface MediaSelectedAssetEditorModel {
  selected: MediaAssetDto;
  KIND_LABELS: Record<string, string>;
  formatClockTime: (ms: number | null) => string;
  transcribing: string | null;
  saving: boolean;
  busy: string | null;
  conflict: boolean;
  transcribe: () => Promise<void>;
  stopTranscribe: (assetId: string, requestId: string) => void;
  setCover: (asset: MediaAssetDto) => Promise<void>;
  tab: "cover" | "subtitle" | "edit";
  subtitleIssue: string;
  originalFile: OriginalSrt | null;
  dirty: boolean;
  OriginalDownload: ({ result }: { result: OriginalSrt; }) => React.JSX.Element;
  draft: OriginalDraft | undefined;
  formatCueTime: (ms: number) => string;
  updateDraft: (key: string, value?: OriginalDraft | undefined) => void;
  key: string;
  toDrafts: (cues: SubtitleCueDto[]) => CueDraft[];
  versionOf: (asset: MediaAssetDto) => string | undefined;
  setCueState: React.Dispatch<React.SetStateAction<CueDraft[]>>;
  cues: CueDraft[];
  setSubtitleIssue: React.Dispatch<React.SetStateAction<string>>;
  savedNotice: string;
  setTab: React.Dispatch<React.SetStateAction<MediaTab>>;
  refreshAssets: () => Promise<void>;
  addCue: () => void;
  saveSubtitles: () => Promise<void>;
  exportSrt: () => Promise<void>;
  setCues: (items: CueDraft[]) => void;
  mergeCue: (index: number) => void;
  splitCue: (index: number) => void;
  coverPrompt: string;
  setCoverPrompt: React.Dispatch<React.SetStateAction<string>>;
  coverRatio: string;
  setCoverRatio: React.Dispatch<React.SetStateAction<string>>;
  suggestCoverPrompt: () => Promise<void>;
  generateCover: () => Promise<void>;
  coverAsset: MediaAssetDto;
  imageUrls: Record<string, string>;
  imageAssets: MediaAssetDto[];
  planReadError: string;
  setPlanFetch: React.Dispatch<React.SetStateAction<number>>;
  planDirty: boolean;
  resetPlan: () => void;
  runPlan: () => void;
  plan: PlanClipDraft[] | null;
  planSynopsis: string;
  assets: MediaAssetDto[];
  revisePlan: (next: PlanClipDraft[], synopsis?: string) => void;
  moveClip: (index: number, direction: 1 | -1) => void;
  savePlanAdjustments: () => Promise<EditPlanDto | null>;
}

export function MediaSelectedAssetEditor({ model }: { model: MediaSelectedAssetEditorModel }) {
  const { selected, KIND_LABELS, formatClockTime, transcribing, saving, busy, conflict, transcribe, stopTranscribe, setCover, tab, subtitleIssue, originalFile, dirty, OriginalDownload, draft, formatCueTime, updateDraft, key, toDrafts, versionOf, setCueState, cues, setSubtitleIssue, savedNotice, setTab, refreshAssets, addCue, saveSubtitles, exportSrt, setCues, mergeCue, splitCue, coverPrompt, setCoverPrompt, coverRatio, setCoverRatio, suggestCoverPrompt, generateCover, coverAsset, imageUrls, imageAssets, planReadError, setPlanFetch, planDirty, resetPlan, runPlan, plan, planSynopsis, assets, revisePlan, moveClip, savePlanAdjustments } = model;
  return (
    <>
              <div className="media-detail-head">
                <div>
                  <div className="media-detail-title">{selected.filename}</div>
                  <div className="text-xs muted">
                    {KIND_LABELS[selected.kind]} ·
                    {selected.kind === 'image' || selected.kind === 'cover'
                      ? `${selected.width ?? '?'}×${selected.height ?? '?'}`
                      : formatClockTime(selected.durationMs)}
                    {selected.width !== null ? ` · ${selected.width}×${selected.height}` : ''} ·
                    导入 {formatDateTime(selected.createdAt)}
                  </div>
                </div>
                <div className="row">
                  {selected.kind === 'video' || selected.kind === 'audio' ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="media-transcribe"
                      disabled={transcribing !== null || saving || !!busy || conflict}
                      onClick={() => void transcribe()}
                    >
                      {transcribing !== null ? '转写中…' : '语音转写'}
                    </Button>
                  ) : null}
                  {transcribing !== null ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => stopTranscribe(selected.id, transcribing)}
                    >
                      停止
                    </Button>
                  ) : null}
                  {(selected.kind === 'image' || selected.kind === 'cover') && (
                    <Button variant="secondary" size="sm" onClick={() => void setCover(selected)}>
                      设为封面
                    </Button>
                  )}
                </div>
              </div>

              <div className="media-tab-body">
                {tab === 'subtitle' && (selected.kind === 'video' || selected.kind === 'audio') ? (
                  <OriginalSubtitleEditor model={{ transcribing, saving, subtitleIssue, conflict, originalFile, selected, dirty, OriginalDownload, draft, formatCueTime, updateDraft, key, toDrafts, versionOf, setCueState, cues, setSubtitleIssue, savedNotice, setTab, refreshAssets, addCue, saveSubtitles, exportSrt, setCues, mergeCue, splitCue }} />
                ) : tab === 'subtitle' ? (
                  <EmptyState
                    icon="film"
                    title="请选择可转写的视频或音频"
                    description={
                      selected.kind === 'subtitle'
                        ? '导入的字幕文件仅作为素材保留，不会自动替换音视频原稿。'
                        : '图片可切换到「封面与配图」查看。'
                    }
                  />
                ) : null}

                {tab === 'cover' ? (
                  <MediaCoverEditor model={{ coverPrompt, setCoverPrompt, coverRatio, setCoverRatio, busy, suggestCoverPrompt, generateCover, coverAsset, imageUrls, imageAssets, setCover }} />
                ) : null}

                {tab === 'edit' ? (
                  <MediaEditPlanEditor model={{ busy, transcribing, planReadError, setPlanFetch, planDirty, resetPlan, selected, dirty, runPlan, setTab, plan, planSynopsis, assets, revisePlan, formatCueTime, moveClip, savePlanAdjustments }} />
                ) : null}
              </div>
            </>
  );
}
