import { useCallback, useEffect, useState } from 'react';
import type { DataCenterSummaryDto, UiError } from '../../../shared/ipc';

interface Props {
  accountId: string | null;
}

function formatNumber(value: number | null): string {
  return value === null ? 'N/A' : new Intl.NumberFormat('zh-CN').format(value);
}

function formatPercent(value: number | null): string {
  return value === null ? 'N/A' : `${(value * 100).toFixed(1)}%`;
}

const SYNC_STATUS_LABELS: Record<DataCenterSummaryDto['platforms'][number]['syncStatus'], string> = {
  synced: '已同步',
  not_connected: '未连接',
  expired: '已过期',
};

/**
 * 数据中心（数据总览）：时间序列 + 渠道汇总 + 作品表现。
 * 缺失指标显示 N/A（null 不填零）；空/未连接/错误态显式提示，不伪造数据。
 */
export function DataCenterPanel({ accountId }: Props) {
  const [summary, setSummary] = useState<DataCenterSummaryDto | null>(null);
  const [windowDays, setWindowDays] = useState<7 | 14>(7);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (accountId === null) {
      setSummary(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const response = await window.mdesk.dataCenter.summary({ accountId, windowDays });
      if (response.ok) {
        setSummary(response.data);
      } else {
        setError(response.error);
      }
    } catch (caught) {
      setError({
        code: 'MD_INTERNAL',
        message: caught instanceof Error ? caught.message : String(caught),
      });
    } finally {
      setLoading(false);
    }
  }, [accountId, windowDays]);

  useEffect(() => {
    void load();
  }, [load]);

  const importCsv = async (): Promise<void> => {
    if (accountId === null) {
      return;
    }
    // 用户显式选择文件后由 main 读取；此处用隐藏 input 触发（渲染进程不直接读盘）。
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.csv,.json,text/csv,application/json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (file === undefined) {
        return;
      }
      setImporting(true);
      setImportMessage(null);
      try {
        const content = await file.text();
        const response = await window.mdesk.dataCenter.importMetrics({ accountId, content });
        if (!response.ok) {
          setImportMessage(`${response.error.code}：${response.error.message}`);
          return;
        }
        const { added, updated, duplicate, keptExisting, failed, total } = response.data;
        setImportMessage(
          `导入完成：新增 ${added} · 更新 ${updated} · 重复 ${duplicate} · 保留高优先级 ${keptExisting} · 失败 ${failed.length}（共 ${total} 行）` +
            (failed.length > 0
              ? `\n${failed.map((entry) => `第 ${entry.line} 行：${entry.reason}`).join('\n')}`
              : ''),
        );
        await load();
      } finally {
        setImporting(false);
      }
    };
    input.click();
  };

  if (accountId === null) {
    return (
      <section className="data-center-panel" data-testid="data-center-panel" aria-label="数据中心">
        <p className="muted" data-testid="data-center-no-account">请先选择账号</p>
      </section>
    );
  }

  return (
    <section className="data-center-panel" data-testid="data-center-panel" aria-label="数据中心">
      <div className="panel-heading">
        <h2>数据中心</h2>
        <div className="radar-actions">
          <select
            data-testid="data-center-window"
            value={windowDays}
            onChange={(event) => setWindowDays(event.target.value === '14' ? 14 : 7)}
          >
            <option value={7}>近 7 天</option>
            <option value={14}>近 14 天</option>
          </select>
          <button type="button" className="secondary-button" data-testid="data-center-import" disabled={importing} onClick={() => void importCsv()}>
            {importing ? '导入中…' : '导入 CSV/JSON'}
          </button>
          <button type="button" className="text-button" data-testid="data-center-refresh" onClick={() => void load()}>
            刷新
          </button>
        </div>
      </div>

      {error !== null && (
        <div className="error-panel" data-testid="data-center-error" role="alert">
          <code className="error-code">{error.code}</code>
          <p className="error-message">{error.message}</p>
        </div>
      )}
      {importMessage !== null && (
        <p className="form-hint" data-testid="data-center-import-result" style={{ whiteSpace: 'pre-wrap' }}>
          {importMessage}
        </p>
      )}

      {loading ? (
        <p className="muted" data-testid="data-center-loading">加载中…</p>
      ) : summary === null ? (
        <p className="muted" data-testid="data-center-empty">暂无数据</p>
      ) : (
        <>
          <div className="data-center-totals" data-testid="data-center-totals">
            <div><span className="muted">总粉丝</span><strong>{formatNumber(summary.totals.followers)}</strong></div>
            <div><span className="muted">阅读</span><strong>{formatNumber(summary.totals.reads)}</strong></div>
            <div><span className="muted">播放</span><strong>{formatNumber(summary.totals.plays)}</strong></div>
            <div><span className="muted">每日新增</span><strong>{formatNumber(summary.totals.dailyNew)}</strong></div>
          </div>

          {summary.platforms.length === 0 ? (
            <p className="muted" data-testid="data-center-no-platforms">
              未连接任何平台账号；在连接器设置连接官方 API，或导入 CSV/JSON 指标。
            </p>
          ) : (
            <table className="data-center-table" data-testid="data-center-platforms">
              <thead>
                <tr>
                  <th>平台账号</th>
                  <th>粉丝</th>
                  <th>阅读</th>
                  <th>播放</th>
                  <th>占比</th>
                  <th>同步状态</th>
                  <th>最近同步</th>
                </tr>
              </thead>
              <tbody>
                {summary.platforms.map((entry) => (
                  <tr key={entry.platformAccountId} data-testid="data-center-platform">
                    <td>{entry.displayName}（{entry.platform}）</td>
                    <td>{formatNumber(entry.followers)}</td>
                    <td>{formatNumber(entry.reads)}</td>
                    <td>{formatNumber(entry.plays)}</td>
                    <td>{formatPercent(entry.followersShare)}</td>
                    <td data-testid="data-center-platform-sync">{SYNC_STATUS_LABELS[entry.syncStatus]}</td>
                    <td>{entry.lastObservedAt === null ? 'N/A' : entry.lastObservedAt.slice(0, 10)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {summary.platforms.length > 0 && summary.platforms.every((entry) => entry.syncStatus !== 'synced') && (
            <p className="muted" data-testid="data-center-unconnected">
              平台账号尚未同步指标；过期账号请重新授权，或导入 CSV/JSON 补录（缺失显示 N/A，不填零）。
            </p>
          )}

          <div className="panel-heading">
            <h3>趋势（{summary.windowDays} 天）</h3>
            <span className="panel-hint" data-testid="data-center-sync">
              已连接 {summary.sync.connected} · 未连接 {summary.sync.missing} · 最近同步{' '}
              {summary.sync.lastSyncedAt === null ? 'N/A' : summary.sync.lastSyncedAt.slice(0, 10)}
            </span>
          </div>
          <ul className="data-center-trend" data-testid="data-center-trend">
            {summary.trend.map((point) => (
              <li key={point.date} data-testid="data-center-trend-point">
                <span className="muted">{point.date.slice(5)}</span>
                <span>粉丝 {formatNumber(point.followers)}</span>
                <span>阅读 {formatNumber(point.reads)}</span>
                <span>播放 {formatNumber(point.plays)}</span>
                <span>新增 {formatNumber(point.dailyNew)}</span>
              </li>
            ))}
          </ul>

          <div className="panel-heading">
            <h3>作品表现</h3>
            <span className="panel-hint">{summary.works.length} 件</span>
          </div>
          {summary.works.length === 0 ? (
            <p className="muted" data-testid="data-center-no-works">暂无作品数据（官方同步或导入后显示）</p>
          ) : (
            <ul className="data-center-works" data-testid="data-center-works">
              {summary.works.map((work) => (
                <li key={`${work.platform}-${work.workId}`} data-testid="data-center-work">
                  <strong>{work.title ?? work.workId}</strong>
                  <span className="muted">{work.platform}</span>
                  <span>阅读 {formatNumber(work.reads)}</span>
                  <span>赞 {formatNumber(work.likes)}</span>
                  <span>播放 {formatNumber(work.plays)}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
