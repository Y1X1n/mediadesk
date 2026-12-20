import { EpisodeReviewsPanel } from '../../components/publish/EpisodeReviewsPanel';
import { useState } from 'react';
import { CompositionDialog } from '../drafts/CompositionDialog';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import type { PlatformDto, ProjectDto, PublishRecordDto, ReviewAnalysisDto } from '../../shared/types';
import { formatDateTime } from '../../shared/types';
import type { MetricsForm } from '../publishing/publicationPolicy';

interface PublicationReviewPanelModel {
  records: PublishRecordDto[];
  reviewBusy: boolean;
  reviewDirty: boolean;
  platforms: PlatformDto[];
  startRegistration: () => void;
  selectedRecordId: string | null;
  setSelectedRecordId: React.Dispatch<React.SetStateAction<string | null>>;
  recordLabel: (record: PublishRecordDto) => string;
  selectedRecord: PublishRecordDto | null;
  recordError: string;
  analyzeRecord: () => Promise<void>;
  busy: string | null;
  metricsForm: MetricsForm;
  setMetricsForm: React.Dispatch<React.SetStateAction<MetricsForm>>;
  recordNotes: string;
  setRecordNotes: React.Dispatch<React.SetStateAction<string>>;
  saveMetrics: () => Promise<void>;
  setPublishModal: React.Dispatch<React.SetStateAction<{ recordId: string; url: string; at: string; } | null>>;
  publicationTime: (input?: string | null | undefined) => string;
  analysis: ReviewAnalysisDto | null;
  activeProject: ProjectDto;
  confirmReview: () => Promise<void>;
}

export function PublicationReviewPanel({ model }: { model: PublicationReviewPanelModel }) {
  const [sequelVersion, setSequelVersion] = useState<string | null>(null);
  const { records, reviewBusy, reviewDirty, platforms, startRegistration, selectedRecordId, setSelectedRecordId, recordLabel, selectedRecord, recordError, analyzeRecord, busy, metricsForm, setMetricsForm, recordNotes, setRecordNotes, saveMetrics, setPublishModal, publicationTime, analysis, activeProject, confirmReview } = model;
  return (
    <div className="review-layout" data-testid="publish-review">
            <div className="review-list">
              <div className="media-side-head">
                <span className="text-xs secondary">发布记录 {records.length}</span>
                <Button variant="ghost" size="sm" disabled={reviewBusy || reviewDirty || !platforms.length} onClick={startRegistration}>
                  添加记录
                </Button>
              </div>
              <EpisodeReviewsPanel />
              <div className="review-list-body">
                {records.length === 0 ? (
                  <div className="text-xs muted" style={{ padding: 12 }}>
                    暂无发布记录。多平台导出或手动添加后会出现在这里。
                  </div>
                ) : (
                  records.map((record) => (
                    <button
                      key={record.id}
                      type="button"
                      className={`review-item${record.id === selectedRecordId ? ' is-active' : ''}`}
                      aria-pressed={record.id === selectedRecordId}
                      disabled={reviewBusy}
                      onClick={() => {
                        if (record.id === selectedRecordId) return;
                        if (!reviewDirty || window.confirm('复盘数据还未保存，确定切换记录吗？')) setSelectedRecordId(record.id);
                      }}
                    >
                      <span className="review-item-title">
                        {record.projectTitle || '未命名项目'}
                      </span>
                      <span className="review-item-meta">
                        {recordLabel(record)} · {formatDateTime(record.updatedAt)}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
            <div className="review-detail">
              {selectedRecord === null ? (
                <EmptyState
                  icon="grid"
                  title="选择一条发布记录"
                  description="录入 24h/72h 真实表现数据后，可让 AI 复盘并沉淀到账号手册。"
                />
              ) : (
                <>
                  <div className="row-between">
                    <div>
                      <div className="page-title" style={{ fontSize: 16 }}>
                        {selectedRecord.projectTitle || '未命名项目'}
                      </div>
                      <div className="text-xs muted">
                        {recordLabel(selectedRecord)}
                        {selectedRecord.publishedUrl === null
                          ? ''
                          : ` · ${selectedRecord.publishedUrl}`}
                      </div>
                    </div>
                    <Button
                      variant="primary"
                      size="sm"
                      data-testid="review-analyze"
                      disabled={reviewBusy || reviewDirty || !!recordError}
                      onClick={() => void analyzeRecord()}
                    >
                      {busy === 'analyze' ? '分析中…' : 'AI 复盘分析'}
                    </Button>
                  </div>
                  {selectedRecord.status === 'published' && <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
                    <Button size="sm" data-testid="review-sequel" disabled={reviewBusy || reviewDirty || !!recordError}
                      onClick={() => setSequelVersion(selectedRecord.reviewVersion)}>从表现找下期选题</Button>
                    <small className="muted">根据已保存的播放和互动数据，挑选值得继续做的方向。</small>
                  </div>}
                  {sequelVersion && sequelVersion === selectedRecord.reviewVersion &&
                    <CompositionDialog initial="sequel" record={selectedRecord} project={activeProject}
                      onClose={() => setSequelVersion(null)} />}
                  {selectedRecord.status !== 'published' && <p className="workflow-note" role="status">
                    这条记录尚未标记发布。保存指标、复盘或追加笔记都不会改变发布状态。
                  </p>}
                  <div className="metrics-grid">
                    {(
                      [
                        ['views', '播放/阅读'],
                        ['likes', '点赞'],
                        ['favorites', '收藏'],
                        ['comments', '评论'],
                        ['shares', '转发'],
                        ['followersGained', '涨粉'],
                      ] as const
                    ).map(([field, label]) => (
                      <div key={field} className="field">
                        <label className="field-label">{label}</label>
                        <input
                          className="input"
                          inputMode="numeric"
                          aria-label={label} disabled={reviewBusy} value={metricsForm[field]}
                          onChange={(event) => {
                            setMetricsForm({ ...metricsForm, [field]: event.target.value });
                          }}
                        />
                      </div>
                    ))}
                  </div>
                  <div className="field">
                    <label className="field-label">个人备注</label>
                    <textarea
                      className="textarea"
                      rows={3}
                      disabled={reviewBusy} aria-label="复盘备注" value={recordNotes}
                      onChange={(event) => setRecordNotes(event.target.value)}
                    />
                  </div>
                  <div className="row">
                    <Button variant="secondary" size="sm" disabled={reviewBusy} onClick={() => void saveMetrics()}>
                      {busy === 'metrics' ? '保存中…' : '保存数据'}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={reviewBusy || reviewDirty}
                      onClick={() => {
                        setPublishModal({
                          recordId: selectedRecord.id,
                          url: selectedRecord.publishedUrl ?? '',
                          at: publicationTime(selectedRecord.publishedAt),
                        });
                      }}
                    >
                      填写发布链接
                    </Button>
                  </div>
                  {reviewDirty && <p role="status" className="workflow-note">数据还未保存，保存后可按最新记录复盘。</p>}
                  {analysis === null || reviewDirty ? null : (
                    <div className="analysis-panel" data-testid="review-analysis">
                      <div className="text-sm">{analysis.summary}</div>
                      <div>
                        <div className="card-title">洞察</div>
                        {analysis.insights.map((insight) => (
                          <div key={insight} className="text-xs">
                            - {insight}
                          </div>
                        ))}
                      </div>
                      <div>
                        <div className="card-title">可沉淀规律</div>
                        {analysis.rules.map((rule) => (
                          <div key={rule} className="text-xs">
                            - {rule}
                          </div>
                        ))}
                      </div>
                      <Button
                        variant="primary"
                        size="sm"
                        data-testid="review-confirm"
                        disabled={reviewBusy || !!recordError || !activeProject.accountId || !analysis.rules.length}
                        onClick={() => void confirmReview()}
                      >
                        {busy === 'confirm' ? '写入中…' : activeProject.accountId ? '写入账号人设笔记' : '此项目未关联账号'}
                      </Button>
                    </div>
                  )}
                  {selectedRecord.reviewNotes.length === 0 ? null : (
                    <div className="field-hint" style={{ whiteSpace: 'pre-wrap' }}>
                      {selectedRecord.reviewNotes}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
  );
}
