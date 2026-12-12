import { useEffect, useRef, useState } from 'react';
import { CHANNEL_PLATFORM_LABELS, formatDateTime } from '../shared/types';
import type {
  BenchmarkComparisonDto,
  ComparisonMatrixDto,
  ComparisonReportDto,
} from '../shared/types';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import { errorMessage, unwrap } from '../lib/api';

function readableReport(report: ComparisonReportDto | undefined) {
  const text = (v: unknown) => typeof v === 'string';
  const lines = (v: unknown) => Array.isArray(v) && v.every(text);
  return (
    report &&
    lines(report.commonPatterns) &&
    Array.isArray(report.eachCreatorEdge) &&
    report.eachCreatorEdge.every(
      (item) =>
        item &&
        text(item.name) &&
        text(item.moat) &&
        lines(item.copyable) &&
        lines(item.notCopyable),
    ) &&
    Array.isArray(report.blueOceanGaps) &&
    report.blueOceanGaps.every(
      (item) => item && text(item.gap) && text(item.evidence) && text(item.angle),
    ) &&
    Array.isArray(report.actionableTopics) &&
    report.actionableTopics.every(
      (item) =>
        item &&
        text(item.title) &&
        text(item.angle) &&
        text(item.whyItWorks) &&
        text(item.frameworkId) &&
        lines(item.factHints),
    )
  );
}

function Matrix({ matrix }: { matrix: ComparisonMatrixDto }) {
  const n = (value: number | null) =>
    typeof value === 'number' ? value.toLocaleString('zh-CN') : '—';
  const pct = (value: number | null) => (typeof value === 'number' ? value + '%' : '—');
  if (
    !Array.isArray(matrix.rows) ||
    matrix.rows.length < 2 ||
    matrix.rows.some((row) => !row || typeof row.name !== 'string')
  )
    return <p role="alert">这份历史报告没有有效矩阵。</p>;
  return (
    <div className="creator-comparison-grid">
      {matrix.rows.map((row, index) => (
        <section className="creator-summary" key={index}>
          <div className="text-xs muted">
            {CHANNEL_PLATFORM_LABELS[row.platform] ?? String(row.platform)} · 粉丝{' '}
            {n(row.followers)}
          </div>
          <h3>{row.name}</h3>
          <dl>
            <dt>作品样本</dt>
            <dd>{n(row.sampleSize)}</dd>
            <dt>近 30 天</dt>
            <dd>{n(row.monthlyCount)}</dd>
            <dt>中位点赞</dt>
            <dd>{n(row.medianLikes)}</dd>
            <dt>爆款数 / 占比</dt>
            <dd>{row.hitRate == null ? '—' : n(row.hitCount) + ' / ' + pct(row.hitRate)}</dd>
            <dt>评赞比</dt>
            <dd>{pct(row.commentLikeRatio)}</dd>
          </dl>
          <div className="text-xs muted">最高赞作品</div>
          <div>{typeof row.topHitTitle === 'string' ? row.topHitTitle : '暂无点赞数据'}</div>
        </section>
      ))}
    </div>
  );
}

function Report({ report }: { report: ComparisonReportDto }) {
  if (!readableReport(report))
    return <p role="alert">这份历史报告格式不完整，其他记录仍可查看。</p>;
  return (
    <section className="creator-report">
      <h3>共性规律</h3>
      <ul>
        {report.commonPatterns.map((text, i) => (
          <li key={i}>{text}</li>
        ))}
      </ul>
      <h3>各自优势</h3>
      {report.eachCreatorEdge.map((edge, i) => (
        <p key={i}>
          <b>{edge.name}</b> · {edge.moat}
          <br />
          可借鉴：{edge.copyable.join('；') || '—'}
          <br />
          不宜照搬：{edge.notCopyable.join('；') || '—'}
        </p>
      ))}
      <h3>内容缺口</h3>
      {report.blueOceanGaps.map((gap, i) => (
        <p key={i}>
          <b>{gap.gap}</b> · {gap.evidence}
          <br />
          切口：{gap.angle}
        </p>
      ))}
      <h3>可拍选题</h3>
      {report.actionableTopics.map((topic, i) => (
        <p key={i}>
          <b>
            {i + 1}. {topic.title}
          </b>{' '}
          · {topic.angle}
          <br />
          {topic.whyItWorks}
          <br />
          待补事实：{topic.factHints.join('、')}
          <br />
          <span className="text-xs muted">框架：{topic.frameworkId}</span>
        </p>
      ))}
    </section>
  );
}

export function CreatorComparison({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const historyMode = ids.length === 0;
  const [revision, reload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState('');
  const [generationNote, setNote] = useState('');
  const [matrix, setMatrix] = useState<ComparisonMatrixDto | null>(null);
  const [report, setReport] = useState<ComparisonReportDto | null>(null);
  const [selection, setSelection] = useState('');
  const [history, setHistory] = useState<BenchmarkComparisonDto[]>([]);
  const [generating, setGenerating] = useState(false);
  const [stopping, setStopping] = useState(false);
  const request = useRef<string | null>(null);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setReadError('');
    setMatrix(null);
    setReport(null);
    setNote('');
    const read = async () => {
      try {
        if (historyMode) {
          const rows = await unwrap(window.mediadesk.benchmark.comparisons());
          if (current) {
            setHistory(rows);
            setSelection(rows[0]?.id ?? '');
          }
        } else {
          const next = await unwrap(window.mediadesk.benchmark.matrix({ creatorIds: ids }));
          if (current) setMatrix(next);
        }
      } catch (e) {
        if (current) setReadError(errorMessage(e));
      } finally {
        if (current) setLoading(false);
      }
    };
    void read();
    return () => {
      current = false;
    };
  }, [ids, revision, historyMode]);

  const missing =
    matrix?.rows.filter((row) => row.medianLikes == null).map((row) => row.name) ?? [];
  const generate = async () => {
    if (request.current || historyMode || !matrix || missing.length) return;
    const requestId = crypto.randomUUID();
    request.current = requestId;
    setGenerating(true);
    setStopping(false);
    setNote('');
    try {
      const result = await unwrap(
        window.mediadesk.benchmark.compare({ creatorIds: ids, requestId }),
      );
      setMatrix(result.matrix);
      setReport(result.report);
      setNote('报告已保存，可在「历史报告」中重开。');
    } catch (e) {
      setNote(errorMessage(e));
    } finally {
      request.current = null;
      setGenerating(false);
      setStopping(false);
    }
  };
  const stop = async () => {
    const requestId = request.current;
    if (!requestId || stopping) return;
    setStopping(true);
    try {
      const result = await unwrap(window.mediadesk.benchmark.cancel({ requestId }));
      if (request.current === requestId && !result.cancelled) {
        setNote('请求尚未登记或正在完成，请查看最终结果。');
        setStopping(false);
      }
    } catch (e) {
      if (request.current === requestId) {
        setNote(errorMessage(e));
        setStopping(false);
      }
    }
  };
  const close = () => {
    if (request.current) void stop();
    else onClose();
  };
  const snapshot = history.find((item) => item.id === selection);
  return (
    <Modal
      title={historyMode ? '历史对比报告' : '对标横向对比'}
      onClose={close}
      testId="creator-comparison"
      footer={
        <>
          {generating ? (
            <Button variant="secondary" disabled={stopping} onClick={() => void stop()}>
              {stopping ? '正在取消…' : '取消生成'}
            </Button>
          ) : (
            <Button variant="ghost" onClick={onClose}>
              完成
            </Button>
          )}
          {!historyMode && !generating && !report && matrix && (
            <>
              <Button onClick={() => reload((x) => x + 1)}>刷新对比</Button>
              <Button variant="primary" disabled={!!missing.length} onClick={() => void generate()}>
                生成 AI 对比报告
              </Button>
            </>
          )}
        </>
      }
    >
      {loading ? (
        <p role="status">正在读取{historyMode ? '历史报告' : '本地矩阵'}…</p>
      ) : readError ? (
        <div role="alert">
          {readError} <Button onClick={() => reload((x) => x + 1)}>重试读取</Button>
        </div>
      ) : historyMode ? (
        history.length === 0 ? (
          <p>还没有历史报告。勾选 2–5 位博主，再生成报告。</p>
        ) : (
          <>
            <label>
              选择历史报告
              <select
                className="select"
                value={selection}
                onChange={(e) => setSelection(e.target.value)}
              >
                {history.map((item) => (
                  <option value={item.id} key={item.id}>
                    {item.title} · {formatDateTime(item.createdAt)}
                  </option>
                ))}
              </select>
            </label>
            <p className="text-xs muted">这是生成时的快照。之后的隐藏、同步或删除不会改写报告。</p>
            {snapshot?.matrix && <Matrix matrix={snapshot.matrix} />}
            {snapshot?.report ? (
              <Report report={snapshot.report} />
            ) : (
              <p role="alert">报告内容无法读取，原记录未更改。</p>
            )}
          </>
        )
      ) : (
        matrix && (
          <>
            <p className="text-xs muted">
              以未隐藏作品计算。爆款为点赞不低于正中位数的 2
              倍，评赞比只计算同时有评论和点赞的样本。缺失值显示 —。
            </p>
            <Matrix matrix={matrix} />
            {missing.length > 0 ? (
              <p role="status">请先为「{missing.join('、')}」导入含点赞数的作品，再生成报告。</p>
            ) : (
              !report && (
                <p className="text-xs muted">
                  查看矩阵不调用模型。生成报告会把对标博主资料、指标、高赞标题和框架摘要发给已配置的模型，成功后自动保存。
                </p>
              )
            )}
            {generating && <p role="status">模型分析中… 可取消，不保存未完成的报告。</p>}
            {generationNote && (
              <p role="status" className="workflow-note">
                {generationNote}
              </p>
            )}
            {report && <Report report={report} />}
          </>
        )
      )}
    </Modal>
  );
}
