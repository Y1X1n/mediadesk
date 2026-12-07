import { useCallback, useEffect, useState } from 'react';
import type {
  AccountDto,
  AngleDto,
  DecisionDto,
  DecisionOutcomeDto,
  DiscussionProposalDto,
  DiscussionRoundDto,
  ProposalSummaryDto,
  UiError,
} from '../../../shared/ipc';

interface Props {
  accountId: string | null;
  accounts: AccountDto[];
}

const OUTCOME_LABELS: Record<DecisionOutcomeDto, string> = {
  approve: '立项',
  needs_evidence: '待补素材',
  reject: '淘汰',
};

function formatMs(ms: number): string {
  const total = Math.round(ms / 1000);
  return `${String(Math.floor(total / 60))}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * 编导讨论页（F03/F04）：三栏——候选题 / 意见与争议事实 / 来源片段与待补镜头。
 * 底部「人工裁决」由主编对提案立项/待补/淘汰；保留异议与理由；待补可重新送审。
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

  // F04 裁决面板状态。
  const [proposals, setProposals] = useState<ProposalSummaryDto[]>([]);
  const [decisionTarget, setDecisionTarget] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<DecisionOutcomeDto>('approve');
  const [decidedBy, setDecidedBy] = useState('chief');
  const [reason, setReason] = useState('');
  const [factsText, setFactsText] = useState('');
  const [reshootText, setReshootText] = useState('');
  const [decisions, setDecisions] = useState<DecisionDto[]>([]);
  const [deciding, setDeciding] = useState(false);
  const [decisionMessage, setDecisionMessage] = useState<string | null>(null);
  const [decisionError, setDecisionError] = useState<UiError | null>(null);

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

  const loadProposals = useCallback(async () => {
    if (accountId === null) {
      setProposals([]);
      setDecisionTarget(null);
      return;
    }
    const response = await window.mdesk.director.listProposals({ accountId });
    if (response.ok) {
      setProposals(response.data.proposals);
      setDecisionTarget((previous) => previous ?? response.data.proposals[0]?.proposalId ?? null);
    }
  }, [accountId]);

  useEffect(() => {
    void loadAngles();
  }, [loadAngles]);

  useEffect(() => {
    void loadProposals();
  }, [loadProposals]);

  const target = proposals.find((proposal) => proposal.proposalId === decisionTarget) ?? null;

  const loadHistory = useCallback(async () => {
    if (accountId === null || decisionTarget === null) {
      setDecisions([]);
      return;
    }
    const response = await window.mdesk.director.decisionHistory({ accountId, proposalId: decisionTarget });
    if (response.ok) {
      setDecisions(response.data.decisions);
    }
  }, [accountId, decisionTarget]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const submitDecision = async (): Promise<void> => {
    if (accountId === null || decisionTarget === null) {
      setDecisionError({ code: 'MD_DIRECTOR_INVALID', message: '请先选择账号与提案' });
      return;
    }
    if (reason.trim().length === 0) {
      setDecisionError({ code: 'MD_DIRECTOR_INVALID', message: '请填写最终理由' });
      return;
    }
    const confirmedFacts = factsText
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const reshootList = reshootText
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((line) => ({ kind: 'missing_shot' as const, note: line }));
    setDeciding(true);
    setDecisionError(null);
    setDecisionMessage(null);
    try {
      const response = await window.mdesk.director.decide({
        accountId,
        proposalId: decisionTarget,
        decidedBy: decidedBy.trim(),
        outcome,
        reason: reason.trim(),
        ...(outcome === 'approve' ? { confirmedFacts } : {}),
        ...(outcome === 'needs_evidence' ? { reshootList } : {}),
      });
      if (!response.ok) {
        setDecisionError(response.error);
        return;
      }
      setDecisions(response.data.decisions);
      setDecisionMessage(`已裁决：${OUTCOME_LABELS[outcome]}`);
      setReason('');
      await loadProposals();
    } finally {
      setDeciding(false);
    }
  };

  const resubmit = async (): Promise<void> => {
    if (accountId === null || decisionTarget === null) {
      return;
    }
    setDeciding(true);
    setDecisionError(null);
    try {
      const response = await window.mdesk.director.resubmit({ accountId, proposalId: decisionTarget });
      if (!response.ok) {
        setDecisionError(response.error);
        return;
      }
      setDecisionMessage('已重新送审（reviewing），可再次裁决');
      await loadProposals();
    } finally {
      setDeciding(false);
    }
  };

  const adopt = async (): Promise<void> => {
    if (accountId === null || decisionTarget === null) {
      return;
    }
    setDeciding(true);
    setDecisionError(null);
    try {
      const response = await window.mdesk.director.adopt({ accountId, proposalId: decisionTarget });
      if (!response.ok) {
        setDecisionError(response.error);
        return;
      }
      setDecisionMessage(
        response.data.created
          ? `已立项：新建制片单 ${response.data.sheetId}（1_brief）`
          : `提案已立项，返回既有制片单 ${response.data.sheetId}（幂等，不重复建单）`,
      );
      await loadProposals();
    } finally {
      setDeciding(false);
    }
  };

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

      <section className="decision-panel" data-testid="decision-panel" aria-label="人工裁决">
        <div className="panel-heading">
          <h3>人工裁决（主编）</h3>
          <span className="panel-hint">
            {accountId === null ? '未选择账号' : `${proposals.length} 个提案`}
          </span>
        </div>
        {decisionError !== null && (
          <div className="error-panel" data-testid="decision-error" role="alert">
            <code className="error-code">{decisionError.code}</code>
            <p className="error-message">{decisionError.message}</p>
          </div>
        )}
        {decisionMessage !== null && (
          <p className="form-hint" data-testid="decision-message">{decisionMessage}</p>
        )}
        {proposals.length === 0 ? (
          <p className="muted" data-testid="decision-empty">暂无待裁决提案；先在上方发起讨论产出候选题。</p>
        ) : (
          <div className="decision-grid">
            <div className="decision-col">
              <ul className="decision-proposal-list" data-testid="decision-proposals">
                {proposals.map((proposal) => (
                  <li key={proposal.proposalId}>
                    <button
                      type="button"
                      className={`discussion-proposal${proposal.proposalId === decisionTarget ? ' active' : ''}`}
                      data-testid="decision-proposal"
                      onClick={() => setDecisionTarget(proposal.proposalId)}
                    >
                      <strong>{proposal.title}</strong>
                      <span className={`status-badge status-${proposal.status}`}>{proposal.status}</span>
                      <span className="muted">{proposal.audienceReason}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            <div className="decision-col">
              <h4>反对理由与证据</h4>
              {target === null ? null : (
                <ul>
                  {target.objections.map((objection, index) => (
                    <li key={`obj-${String(index)}`} data-testid="decision-objection" className="finding finding-mismatch">
                      异议（{objection.by}）：{objection.reason}
                    </li>
                  ))}
                  {target.gaps.map((gap, index) => (
                    <li key={`gap-${String(index)}`} data-testid="decision-gap">
                      缺口 {gap.kind}：{gap.note}
                    </li>
                  ))}
                  {target.evidenceIds.map((evidenceId) => (
                    <li key={evidenceId} data-testid="decision-evidence" className="muted">
                      证据：{evidenceId}
                    </li>
                  ))}
                </ul>
              )}
              {decisions.length > 0 && (
                <div data-testid="decision-history">
                  <h4>裁决历史</h4>
                  <ul>
                    {decisions.map((decision) => (
                      <li key={decision.decisionId}>
                        {decision.decidedAt} {OUTCOME_LABELS[decision.outcome]}：{decision.reason}
                        {decision.objectionsKept.length > 0
                          ? `（保留异议 ${String(decision.objectionsKept.length)} 条）`
                          : ''}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
            <div className="decision-col">
              <label>
                裁决人（主编）
                <input
                  data-testid="decision-by"
                  value={decidedBy}
                  maxLength={80}
                  onChange={(event) => setDecidedBy(event.target.value)}
                />
              </label>
              <label>
                裁决结果
                <select
                  data-testid="decision-outcome"
                  value={outcome}
                  onChange={(event) => setOutcome(event.target.value as DecisionOutcomeDto)}
                >
                  <option value="approve">立项</option>
                  <option value="needs_evidence">待补素材</option>
                  <option value="reject">淘汰</option>
                </select>
              </label>
              <label>
                最终理由（必填）
                <textarea
                  data-testid="decision-reason"
                  value={reason}
                  rows={2}
                  maxLength={1000}
                  onChange={(event) => setReason(event.target.value)}
                />
              </label>
              {outcome === 'approve' && (
                <label>
                  主编确认的核心事实（一行一条，必填）
                  <textarea
                    data-testid="decision-facts"
                    value={factsText}
                    rows={2}
                    onChange={(event) => setFactsText(event.target.value)}
                  />
                </label>
              )}
              {outcome === 'needs_evidence' && (
                <label>
                  补拍清单（一行一条）
                  <textarea
                    data-testid="decision-reshoot"
                    value={reshootText}
                    rows={2}
                    onChange={(event) => setReshootText(event.target.value)}
                  />
                </label>
              )}
              <div className="decision-actions">
                <button
                  type="button"
                  className="primary-button"
                  data-testid="decision-submit"
                  disabled={deciding || target === null}
                  onClick={() => void submitDecision()}
                >
                  {deciding ? '提交中…' : `提交裁决（${OUTCOME_LABELS[outcome]}）`}
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  data-testid="decision-resubmit"
                  disabled={deciding || target?.status !== 'needs_evidence'}
                  onClick={() => void resubmit()}
                >
                  补证后重新送审
                </button>
                <button
                  type="button"
                  className="primary-button"
                  data-testid="decision-adopt"
                  disabled={deciding || target?.status !== 'approved' || target?.sheetId !== null}
                  onClick={() => void adopt()}
                >
                  进入制片单（立项）
                </button>
              </div>
            </div>
          </div>
        )}
      </section>
    </section>
  );
}
