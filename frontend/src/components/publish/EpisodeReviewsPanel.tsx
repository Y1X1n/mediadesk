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
  const [episodeReviews, setEpisodeReviews] = useState<EpisodeReviewDto[]>([]);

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
                    </div>
                  ))
                )}
              </div>
    </>
  );
}
