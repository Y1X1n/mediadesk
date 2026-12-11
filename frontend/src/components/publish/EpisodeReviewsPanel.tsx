import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import type { EpisodeReviewDto } from '../../shared/types';
import { useApp } from '../../state/AppContext';
import { Button } from '../ui/Button';
import { useToast } from '../ui/Toast';
import { errorMessage, unwrap } from '../../lib/api';

export function EpisodeReviewsPanel(): ReactNode {
  const { activeProjectId } = useApp();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [reviewMilestone, setReviewMilestone] = useState('1');
  const [notifyReview, setNotifyReview] = useState(false);
  const [reviewsAuto, setReviewsAuto] = useState(false);
  const [episodeReviews, setEpisodeReviews] = useState<EpisodeReviewDto[]>([]);
  const [drafts, setDrafts] = useState<Record<string, { rootCause: string; nextAction: string }>>({});

  const saveReviewFollowUp = async (review: EpisodeReviewDto, closed?: boolean): Promise<void> => {
    setBusy(`review-${review.id}`);
    try {
      const draft = drafts[review.id];
      await unwrap(
        window.mediadesk.reviews.update({
          id: review.id,
          ...(draft ? { rootCause: draft.rootCause, nextAction: draft.nextAction } : {}),
          ...(closed === undefined ? {} : { closed }),
        }),
      );
      await loadEpisodeReviews();
      toast.notify(closed === undefined ? '复盘跟进已保存。' : closed ? '整改已关闭。' : '整改已重新打开。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const loadEpisodeReviews = useCallback(async (): Promise<void> => {
    try {
      setEpisodeReviews(await unwrap(window.mediadesk.reviews.list()));
    } catch {
      setEpisodeReviews([]);
    }
  }, []);

  useEffect(() => {
    void loadEpisodeReviews();
  }, [loadEpisodeReviews]);

  useEffect(() => {
    void (async () => {
      try {
        const info = await unwrap(window.mediadesk.reviews.autoInfo());
        setReviewsAuto(info.enabled);
      } catch {
        // 自动复盘开关仅作提示
      }
    })();
  }, []);

  const toggleReviewsAuto = async (enabled: boolean): Promise<void> => {
    setReviewsAuto(enabled);
    try {
      await unwrap(window.mediadesk.settings.saveReviewsAuto({ enabled }));
    } catch (error) {
      setReviewsAuto(!enabled);
      toast.notify(errorMessage(error), 'error');
    }
  };

  const generateEpisodeReview = async (): Promise<void> => {
    setBusy('episode-review');
    try {
      const review = await unwrap(
        window.mediadesk.reviews.generate({
          milestoneDay: Number(reviewMilestone),
          ...(activeProjectId ? { projectId: activeProjectId } : {}),
          notify: notifyReview,
        }),
      );
      await loadEpisodeReviews();
      toast.notify(
        `第 ${review.milestoneDay === 0 ? '7(周报)' : review.milestoneDay} 天复盘已生成：${review.summary.workCount} 个作品，总播放 ${review.summary.totalViews}${
          review.aiInsight === null ? '（AI 洞察未生成，仅确定性数据）' : ''
        }`,
        'success',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
              <div style={{ padding: '0 12px 10px', borderBottom: '1px solid var(--border, #e5e7eb)' }}>
                <div className="text-xs secondary" style={{ marginBottom: 6 }}>
                  同龄复盘（按作品快照天数汇总，与上一期同天对比）
                </div>
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  <select
                    className="select"
                    value={reviewMilestone}
                    onChange={(event) => setReviewMilestone(event.target.value)}
                  >
                    <option value="1">发布后第 1 天</option>
                    <option value="3">发布后第 3 天</option>
                    <option value="7">发布后第 7 天</option>
                    <option value="0">近 7 天周报</option>
                  </select>
                  <label className="text-xs">
                    <input
                      type="checkbox"
                      checked={notifyReview}
                      onChange={(event) => setNotifyReview(event.target.checked)}
                    />{' '}
                    飞书通知
                  </label>
                  <label className="text-xs">
                    <input
                      type="checkbox"
                      data-testid="reviews-auto"
                      checked={reviewsAuto}
                      onChange={(event) => void toggleReviewsAuto(event.target.checked)}
                    />{' '}
                    每日自动复盘
                  </label>
                  <Button
                    variant="secondary"
                    size="sm"
                    data-testid="publish-episode-review"
                    disabled={busy === 'episode-review'}
                    onClick={() => void generateEpisodeReview()}
                  >
                    {busy === 'episode-review' ? '生成中…' : '生成复盘'}
                  </Button>
                </div>
                {episodeReviews.length === 0 ? (
                  <div className="text-xs muted">暂无复盘记录。每日采集形成快照后即可按 1/3/7 天生成。</div>
                ) : (
                  episodeReviews.slice(0, 5).map((review) => (
                    <div key={review.id} className="text-xs" style={{ marginTop: 6 }}>
                      第 {review.milestoneDay === 0 ? '7(周报)' : review.milestoneDay} 天 ·{' '}
                      {review.summary.workCount} 作品 · 总播放 {review.summary.totalViews}
                      {review.summary.deltaPct !== null ? ` · 同比上一期 ${review.summary.deltaPct}%` : ''}
                      {review.aiInsight ? ` · ${review.aiInsight.conclusion}` : ''}
                      <div className="muted">
                        {review.summary.platforms
                          .map((slice) => `${slice.label} ${slice.views} 播放（${slice.sharePct}%）`)
                          .join('；')}
                      </div>
                      {review.summary.diagnosis ? (
                        <div style={{ marginTop: 4 }} data-testid={`review-diagnosis-${review.id}`}>
                          <span className="badge">{review.summary.diagnosis.stageLabel}</span>{' '}
                          {review.summary.diagnosis.bottlenecks.map((b) => (
                            <span key={b} className="badge" style={{ marginRight: 4 }}>
                              {b}
                            </span>
                          ))}
                          {review.summary.diagnosis.advice.map((a) => (
                            <div key={a} className="muted">
                              {a}
                            </div>
                          ))}
                        </div>
                      ) : null}
                      <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <div className="row" style={{ flexWrap: 'wrap' }}>
                          <span className={`badge${review.closedAt ? ' is-success' : ''}`}>
                            {review.closedAt ? '整改已关闭' : '待跟进'}
                          </span>
                          <span className="muted">建议根因（按数据预填，可改）：</span>
                        </div>
                        <input
                          className="input"
                          data-testid={`review-root-cause-${review.id}`}
                          value={drafts[review.id]?.rootCause ?? review.rootCause}
                          placeholder="如：封面标题点击低 / 开头钩子弱 / 发布时间不对"
                          onChange={(event) =>
                            setDrafts((current) => ({
                              ...current,
                              [review.id]: {
                                rootCause: event.target.value,
                                nextAction: current[review.id]?.nextAction ?? review.nextAction,
                              },
                            }))
                          }
                        />
                        <div className="row" style={{ flexWrap: 'wrap' }}>
                          <input
                            className="input"
                            style={{ flex: 1, minWidth: 180 }}
                            data-testid={`review-next-action-${review.id}`}
                            value={drafts[review.id]?.nextAction ?? review.nextAction}
                            placeholder="下一步动作（负责人+验证方式，如：改封面重发，7天后看点击率）"
                            onChange={(event) =>
                              setDrafts((current) => ({
                                ...current,
                                [review.id]: {
                                  rootCause: current[review.id]?.rootCause ?? review.rootCause,
                                  nextAction: event.target.value,
                                },
                              }))
                            }
                          />
                          <Button
                            variant="ghost"
                            size="sm"
                            data-testid={`review-save-${review.id}`}
                            disabled={busy === `review-${review.id}`}
                            onClick={() => void saveReviewFollowUp(review)}
                          >
                            保存跟进
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            data-testid={`review-close-${review.id}`}
                            disabled={busy === `review-${review.id}`}
                            onClick={() => void saveReviewFollowUp(review, review.closedAt === null)}
                          >
                            {review.closedAt ? '重新打开' : '关闭整改'}
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
    </>
  );
}
