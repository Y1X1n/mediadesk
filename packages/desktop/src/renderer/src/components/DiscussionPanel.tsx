import { useCallback, useEffect, useState } from 'react';
import type {
  AccountDto,
  AngleDto,
  DiscussionProposalDto,
  DiscussionRoundDto,
  UiError,
} from '../../../shared/ipc';

interface Props {
  accountId: string | null;
  accounts: AccountDto[];
}

function formatMs(ms: number): string {
  const total = Math.round(ms / 1000);
  return `${String(Math.floor(total / 60))}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * 编导讨论页（F03）：三栏布局——候选题 / 意见与争议事实 / 来源片段与待补镜头。
 * 候选题可展开依据；零产出显示缺口说明；核查不符时定位到原片时间。
 */
export function DiscussionPanel({ accountId }: Props) {
  const [angles, setAngles] = useState<AngleDto[]>([]);
  const [round, setRound] = useState<DiscussionRoundDto | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [goal, setGoal] = useState<'traffic' | 'persona' | 'conversion'>('conversion');
  const [angleIds, setAngleIds] = useState<string[]>([]);
  const [ownText, setOwnText] = useState('今天只卖了20份。');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UiError | null>(null);

  const loadAngles = useCallback(async () => {
    if (accountId === null) {
      setAngles([]);
      return;
    }
    const response = await window.mdesk.director.listAngles({ accountId });
    if (response.ok) {
      setAngles(response.data.angles);
    }
  }, [accountId]);

  useEffect(() => {
    void loadAngles();
  }, [loadAngles]);

  const run = async (): Promise<void> => {
    if (accountId === null) {
      setError({ code: 'MD_DIRECTOR_INVALID', message: '请先选择账号' });
      return;
    }
    if (angleIds.length === 0 || angles.length === 0) {
      setError({ code: 'MD_DIRECTOR_INVALID', message: '请先选择至少一个已保存角度' });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const first = angles.find((angle) => angle.angleId === angleIds[0]);
      const response = await window.mdesk.director.runDiscussion({
        accountId,
        goal,
        angleIds,
        referenceIds: first === undefined ? [] : [first.referenceId],
        ownMedia:
          ownText.trim() === ''
            ? []
            : [{ mediaId: 'own_text', startMs: 0, endMs: 2000, text: ownText.trim(), speaker: '本人' }],
      });
      if (!response.ok) {
        setError(response.error);
        return;
      }
      setRound(response.data);
      setSelectedId(response.data.proposals[0]?.proposalId ?? null);
    } finally {
      setBusy(false);
    }
  };

  const selected: DiscussionProposalDto | undefined =
    round?.proposals.find((proposal) => proposal.proposalId === selectedId) ?? round?.proposals[0];

  return (
    <section className="discussion-page" data-testid="discussion-page" aria-label="编导讨论">
      <div className="radar-header">
        <div>
          <h2>编导讨论</h2>
          <p className="muted">提案 → 核查 → 复审；核查只依据已附素材，允许零产出。</p>
        </div>
        <div className="radar-actions">
          <select
            data-testid="discussion-goal"
            value={goal}
            onChange={(event) => setGoal(event.target.value as typeof goal)}
          >
            <option value="traffic">流量</option>
            <option value="persona">人设</option>
            <option value="conversion">转化</option>
          </select>
          <button
            type="button"
            className="primary-button"
            data-testid="discussion-run"
            disabled={busy || accountId === null}
            onClick={() => void run()}
          >
            开始讨论
          </button>
        </div>
      </div>

      {error !== null && (
        <div className="error-panel" data-testid="discussion-error" role="alert">
          <code className="error-code">{error.code}</code>
          <p className="error-message">{error.message}</p>
        </div>
      )}

      <div className="discussion-inputs">
        <div>
          <span className="muted">角度（已保存）</span>
          {angles.length === 0 ? (
            <p className="muted" data-testid="discussion-no-angles">暂无已保存角度；先在雷达页「提取角度」。</p>
          ) : (
            <ul className="discussion-angle-list" data-testid="discussion-angles">
              {angles.map((angle) => (
                <li key={angle.angleId}>
                  <label>
                    <input
                      type="checkbox"
                      data-testid={`discussion-angle-${angle.angleId}`}
                      checked={angleIds.includes(angle.angleId)}
                      onChange={(event) =>
                        setAngleIds((previous) =>
                          event.target.checked
                            ? [...previous, angle.angleId]
                            : previous.filter((id) => id !== angle.angleId),
                        )
                      }
                    />
                    {angle.statement}
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>
        <label>
          本批自有素材（一行一段；留空表示未附素材）
          <textarea
            data-testid="discussion-own-media"
            value={ownText}
            onChange={(event) => setOwnText(event.target.value)}
            rows={3}
          />
        </label>
      </div>

      {round !== null && round.proposals.length === 0 && (
        <div className="radar-note" data-testid="discussion-empty">
          {round.emptyReason ?? '本轮未产出候选题'}
        </div>
      )}

      {round !== null && round.proposals.length > 0 && (
        <div className="discussion-columns" data-testid="discussion-columns">
          <div className="discussion-col" data-testid="discussion-proposals">
            <h3>候选题</h3>
            <ul>
              {round.proposals.map((proposal) => (
                <li key={proposal.proposalId}>
                  <button
                    type="button"
                    className={`discussion-proposal${proposal.proposalId === selected?.proposalId ? ' active' : ''}`}
                    data-testid="discussion-proposal"
                    onClick={() => setSelectedId(proposal.proposalId)}
                  >
                    <strong>{proposal.title}</strong>
                    <span className={`status-badge status-${proposal.status}`}>{proposal.status}</span>
                    <span className="muted">{proposal.audienceReason}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="discussion-col" data-testid="discussion-findings">
            <h3>意见与争议事实</h3>
            {selected === undefined ? null : (
              <ul>
                {selected.verify.map((finding, index) => (
                  <li
                    key={`${finding.kind}-${String(index)}`}
                    data-testid="discussion-finding"
                    className={`finding finding-${finding.verdict ?? 'ok'}`}
                  >
                    <strong>{finding.verdict ?? 'ok'}</strong> {finding.detail}
                    <p className="muted">依据：{finding.basis}</p>
                  </li>
                ))}
                {selected.review.map((finding, index) => (
                  <li key={`review-${String(index)}`} data-testid="discussion-review">
                    复审 {finding.kind}：{finding.detail}
                  </li>
                ))}
                {selected.objections.map((objection, index) => (
                  <li key={`objection-${String(index)}`} data-testid="discussion-objection" className="finding finding-mismatch">
                    异议（{objection.by}）：{objection.reason}
                  </li>
                ))}
                {selected.gaps.map((gap, index) => (
                  <li key={`gap-${String(index)}`} data-testid="discussion-gap">
                    缺口 {gap.kind}：{gap.note}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="discussion-col" data-testid="discussion-sources">
            <h3>来源片段与待补镜头</h3>
            {selected === undefined ? null : (
              <ul>
                {selected.evidence.map((evidence) => (
                  <li key={evidence.evidenceId} data-testid="discussion-evidence">
                    <code>
                      {evidence.sourceKind}:{evidence.sourceId} {formatMs(evidence.startMs)}–{formatMs(evidence.endMs)}
                    </code>
                    <p>{evidence.quote ?? evidence.shotNote}</p>
                    <p className="muted">定位：{evidence.locatorKind}</p>
                  </li>
                ))}
                {selected.basis.map((basis, index) => (
                  <li key={`basis-${String(index)}`} className="muted" data-testid="discussion-basis">
                    {basis}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
