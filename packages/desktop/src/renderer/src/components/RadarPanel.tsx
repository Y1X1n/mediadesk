import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AccountDto,
  RadarConfigDto,
  RadarFilterInput,
  RadarItemDto,
  RadarImportResultDto,
  RadarSearchDto,
  RadarSort,
  RadarTopicDto,
  UiError,
} from '../../../shared/ipc';

interface Props {
  accountId: string | null;
  accounts: AccountDto[];
}

const SORT_OPTIONS: Array<{ value: RadarSort; label: string }> = [
  { value: 'imported_at_desc', label: '综合（最新导入）' },
  { value: 'followers_desc', label: '粉丝最多' },
  { value: 'likes_desc', label: '赞最多' },
  { value: 'like_fan_ratio_desc', label: '赞粉比最高' },
  { value: 'published_at_desc', label: '发布时间' },
];

const PAGE_SIZE = 10;

function formatNumber(value: number | null): string {
  return value === null ? 'N/A' : new Intl.NumberFormat('zh-CN').format(value);
}

function formatRatio(value: number | null): string {
  return value === null ? 'N/A' : `${(value * 100).toFixed(1)}%`;
}

function downloadCsv(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function RadarPanel({ accountId, accounts }: Props) {
  const [config, setConfig] = useState<RadarConfigDto | null>(null);
  const [configError, setConfigError] = useState<UiError | null>(null);
  const [result, setResult] = useState<RadarSearchDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const [topics, setTopics] = useState<RadarTopicDto[]>([]);
  const [topicsError, setTopicsError] = useState<UiError | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [keyword, setKeyword] = useState('');
  const [sourceKind, setSourceKind] = useState<RadarFilterInput['sourceKind']>(undefined);
  const [form, setForm] = useState<RadarFilterInput['form']>(undefined);
  const [publishedFrom, setPublishedFrom] = useState('');
  const [publishedTo, setPublishedTo] = useState('');
  const [lowFanOnly, setLowFanOnly] = useState(false);
  const [todayOnly, setTodayOnly] = useState(false);
  const [sort, setSort] = useState<RadarSort>('imported_at_desc');
  const [page, setPage] = useState(1);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<RadarImportResultDto | null>(null);
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [note, setNote] = useState('');

  const filter = useMemo((): RadarFilterInput => {
    const value: RadarFilterInput = { sort, page, pageSize: PAGE_SIZE };
    if (keyword.trim().length > 0) {
      value.keyword = keyword.trim();
    }
    if (sourceKind !== undefined) {
      value.sourceKind = sourceKind;
    }
    if (form !== undefined) {
      value.form = form;
    }
    if (publishedFrom.length > 0) {
      value.publishedFrom = `${publishedFrom}T00:00:00.000Z`;
    }
    if (publishedTo.length > 0) {
      value.publishedTo = `${publishedTo}T23:59:59.999Z`;
    }
    if (lowFanOnly) {
      value.lowFanOnly = true;
    }
    if (todayOnly) {
      value.todayOnly = true;
    }
    return value;
  }, [keyword, sourceKind, form, publishedFrom, publishedTo, lowFanOnly, todayOnly, sort, page]);

  const loadConfig = useCallback(async () => {
    const response = await window.mdesk.radar.config();
    if (response.ok) {
      setConfig(response.data);
      setConfigError(null);
    } else {
      setConfigError(response.error);
    }
  }, []);

  const loadSearch = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await window.mdesk.radar.search(filter);
      if (response.ok) {
        setResult(response.data);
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
  }, [filter]);

  const loadTopics = useCallback(async () => {
    if (accountId === null) {
      setTopics([]);
      return;
    }
    const response = await window.mdesk.radar.listTopics({ accountId });
    if (response.ok) {
      setTopics(response.data.topics);
      setTopicsError(null);
    } else {
      setTopicsError(response.error);
    }
  }, [accountId]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);
  useEffect(() => {
    void loadSearch();
  }, [loadSearch]);
  useEffect(() => {
    void loadTopics();
  }, [loadTopics]);

  /** F02 留作参考：写入 reference_item 并进入角度提取（无转写时提示先拆解）。 */
  const keepReference = async (item: RadarItemDto): Promise<void> => {
    if (accountId === null) {
      setMessage('请先选择账号');
      return;
    }
    const response = await window.mdesk.director.keepReference({
      accountId,
      radarItemId: item.radarItemId,
    });
    if (!response.ok) {
      setMessage(`${response.error.code}：${response.error.message}`);
      return;
    }
    setMessage(`已留作参考：${response.data.referenceId}（可在编导讨论页提取角度）`);
  };

  /**
   * F02 提取角度：先留作参考，再调用编导提取。
   * 雷达条目没有转写时，服务端会明确返回“缺少可用段落”，不伪造时间轴。
   */
  const extractAngleFromItem = async (item: RadarItemDto): Promise<void> => {
    if (accountId === null) {
      setMessage('请先选择账号');
      return;
    }
    const kept = await window.mdesk.director.keepReference({
      accountId,
      radarItemId: item.radarItemId,
    });
    if (!kept.ok) {
      setMessage(`${kept.error.code}：${kept.error.message}`);
      return;
    }
    const extracted = await window.mdesk.director.extractAngles({
      accountId,
      referenceId: kept.data.referenceId,
    });
    if (!extracted.ok) {
      setMessage(
        extracted.error.code === 'MD_DIRECTOR_INVALID'
          ? '该参考暂无转写段落：请先在拆解中心生成转写，再提取角度（不伪造时间轴）'
          : `${extracted.error.code}：${extracted.error.message}`,
      );
      return;
    }
    setMessage(
      extracted.data.candidates.length === 0
        ? '未提取到候选角度'
        : `已生成 ${extracted.data.candidates.length} 个候选角度，可在编导讨论页确认保存`,
    );
  };

  const addTopic = async (item: RadarItemDto): Promise<void> => {
    if (accountId === null) {
      setMessage('请先选择账号');
      return;
    }
    setMessage(null);
    const response = await window.mdesk.radar.addTopic({
      accountId,
      radarItemId: item.radarItemId,
      ...(note.trim().length === 0 ? {} : { note: note.trim() }),
    });
    if (!response.ok) {
      setMessage(`${response.error.code}：${response.error.message}`);
      return;
    }
    setNoteFor(null);
    setNote('');
    setMessage(`已加入选题：${response.data.title}`);
    await loadTopics();
    await loadSearch();
  };

  const removeTopic = async (topic: RadarTopicDto): Promise<void> => {
    if (accountId === null) {
      return;
    }
    const response = await window.mdesk.radar.removeTopic({
      accountId,
      topicId: topic.topicId,
    });
    if (!response.ok) {
      setTopicsError(response.error);
      return;
    }
    setTopics((previous) => previous.filter((entry) => entry.topicId !== topic.topicId));
    await loadSearch();
  };

  /** F01 参考入库：桌面选择文件后经 main 读取并逐行导入。 */
  const importReferences = async (event: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file === undefined || accountId === null) {
      return;
    }
    setImporting(true);
    setImportResult(null);
    try {
      // Electron renderer 不暴露绝对路径：用 preload 的 webUtils 取路径（见 env.d.ts）。
      const filePath = window.mdesk.files.pathForFile(file);
      if (filePath === null) {
        setError({ code: 'MD_PATH_INVALID', message: '无法读取所选文件路径' });
        return;
      }
      const response = await window.mdesk.radar.importReferences({ accountId, filePath });
      if (!response.ok) {
        setError(response.error);
        return;
      }
      setImportResult(response.data);
      await loadSearch();
    } finally {
      setImporting(false);
    }
  };

  const exportCsv = async (): Promise<void> => {
    const response = await window.mdesk.radar.exportCsv(filter);
    if (!response.ok) {
      setError(response.error);
      return;
    }
    downloadCsv(response.data.filename, response.data.content);
    setMessage(
      response.data.truncated
        ? `已导出前 ${response.data.rows} 条（共 ${response.data.total} 条）；可缩小筛选后分批导出`
        : `已导出 ${response.data.rows} 条`,
    );
  };

  const resetPage = <T,>(setter: (value: T) => void) => (value: T): void => {
    setter(value);
    setPage(1);
  };

  const items = result?.items ?? [];
  const sourceKinds = useMemo(() => {
    const kinds = new Set<string>();
    for (const source of config?.sources ?? []) {
      kinds.add(source.sourceKind);
    }
    return [...kinds];
  }, [config]);

  return (
    <section className="radar-page" data-testid="radar-page" aria-label="选题雷达">
      <div className="radar-header">
        <div>
          <h2>选题雷达</h2>
          <p className="muted">
            今日新增 <strong data-testid="radar-today-count">{result?.todayCount ?? 0}</strong> 条 · 低粉阈值{' '}
            <strong data-testid="radar-lowfan-threshold">{config?.lowFanThreshold ?? 'N/A'}</strong>
          </p>
        </div>
        <div className="radar-actions">
          <button type="button" className="secondary-button" data-testid="radar-refresh" onClick={() => void loadSearch()}>
            刷新
          </button>
          <label className="secondary-button" data-testid="radar-import-label">
            导入参考
            <input
              type="file"
              accept=".csv,.json,application/json,text/csv"
              data-testid="radar-import"
              disabled={accountId === null || importing}
              onChange={(event) => void importReferences(event)}
              hidden
            />
          </label>
          <button type="button" className="secondary-button" data-testid="radar-export-csv" onClick={() => void exportCsv()}>
            导出 CSV
          </button>
        </div>
      </div>

      {(configError ?? config?.error ?? null) !== null && (
        <div className="radar-note error" data-testid="radar-config-error" role="alert">
          {(configError ?? config?.error)?.code}：{(configError ?? config?.error)?.message}
        </div>
      )}
      {config !== null && !config.enabled && (
        <div className="radar-note" data-testid="radar-disabled">
          雷达已关闭（radar.enabled=false 或 MEDIADESK_RADAR_DISABLED=1）
        </div>
      )}
      {config !== null && config.sources.length === 0 && configError === null && (
        <div className="radar-note" data-testid="radar-no-sources">
          未登记雷达源；按 config/radar_sources.example.json 配置。
        </div>
      )}
      {config !== null && config.sources.length > 0 && (
        <ul className="radar-sources" data-testid="radar-sources">
          {config.sources.map((source) => (
            <li className={`radar-source status-${source.status}`} data-testid="radar-source" data-source-id={source.id} key={source.id}>
              <strong>{source.id}</strong>
              <span>{source.sourceKind}</span>
              <span className="radar-license">许可：{source.license}</span>
              <span>{source.status === 'ready' ? '可用' : source.note ?? source.status}</span>
            </li>
          ))}
        </ul>
      )}

      <form
        className="radar-filters"
        data-testid="radar-filters"
        onSubmit={(event) => {
          event.preventDefault();
          setPage(1);
          void loadSearch();
        }}
      >
        <label>
          搜索
          <input
            data-testid="radar-keyword"
            value={keyword}
            onChange={(event) => resetPage(setKeyword)(event.target.value)}
            placeholder="标题 / 作者 / 标签"
          />
        </label>
        <label>
          源
          <select
            data-testid="radar-source-filter"
            value={sourceKind ?? ''}
            onChange={(event) =>
              resetPage(setSourceKind)(
                event.target.value === '' ? undefined : (event.target.value as RadarFilterInput['sourceKind']),
              )
            }
          >
            <option value="">全部</option>
            {sourceKinds.map((kind) => (
              <option key={kind} value={kind}>{kind}</option>
            ))}
          </select>
        </label>
        <label>
          形式
          <select
            data-testid="radar-form-filter"
            value={form ?? ''}
            onChange={(event) =>
              resetPage(setForm)(event.target.value === '' ? undefined : (event.target.value as RadarFilterInput['form']))
            }
          >
            <option value="">全部</option>
            <option value="video">video</option>
            <option value="article">article</option>
            <option value="repository">repository</option>
            <option value="post">post</option>
          </select>
        </label>
        <label>
          发布起始
          <input type="date" data-testid="radar-from" value={publishedFrom} onChange={(event) => resetPage(setPublishedFrom)(event.target.value)} />
        </label>
        <label>
          发布截止
          <input type="date" data-testid="radar-to" value={publishedTo} onChange={(event) => resetPage(setPublishedTo)(event.target.value)} />
        </label>
        <label className="checkbox-row">
          <input type="checkbox" data-testid="radar-lowfan" checked={lowFanOnly} onChange={(event) => resetPage(setLowFanOnly)(event.target.checked)} />
          只看低粉
        </label>
        <label className="checkbox-row">
          <input type="checkbox" data-testid="radar-today" checked={todayOnly} onChange={(event) => resetPage(setTodayOnly)(event.target.checked)} />
          今日新增
        </label>
        <label>
          排序
          <select data-testid="radar-sort" value={sort} onChange={(event) => resetPage(setSort)(event.target.value as RadarSort)}>
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
        <button type="submit" className="primary-button" data-testid="radar-search">搜索</button>
      </form>

      {message !== null && <p className="form-hint" data-testid="radar-message">{message}</p>}
      {importResult !== null && (
        <div className="radar-note" data-testid="radar-import-result">
          导入完成：新增 {importResult.added} · 更新 {importResult.updated} · 重复{' '}
          {importResult.duplicate} · 失败 {importResult.failed.length} · 共 {importResult.total} 行（批次{' '}
          {importResult.batchId}）
          {importResult.failed.length > 0 && (
            <ul data-testid="radar-import-errors">
              {importResult.failed.map((entry) => (
                <li key={`${entry.line}-${entry.reason}`}>
                  第 {entry.line} 行：{entry.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {error !== null && (
        <div className="error-panel" data-testid="radar-error" role="alert">
          <code className="error-code">{error.code}</code>
          <p className="error-message">{error.message}</p>
        </div>
      )}

      {loading ? (
        <div className="panel-loading" data-testid="radar-loading" aria-busy="true">加载中…</div>
      ) : result === null ? null : items.length === 0 ? (
        <div className="radar-empty" data-testid="radar-empty">
          {result.emptyReason ?? '暂无雷达条目'}
        </div>
      ) : (
        <>
          <div className="radar-table-wrap">
            <table className="radar-table" data-testid="radar-table">
              <thead>
                <tr>
                  <th>标题</th>
                  <th>源</th>
                  <th>形式</th>
                  <th>粉丝</th>
                  <th>赞</th>
                  <th>藏</th>
                  <th>播</th>
                  <th>赞粉比</th>
                  <th>发布</th>
                  <th>许可</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr data-testid="radar-row" data-radar-id={item.radarItemId} key={item.radarItemId}>
                    <td className="radar-title">
                      <a href={item.url} target="_blank" rel="noreferrer noopener" title={item.url}>
                        {item.title}
                      </a>
                      <span className="muted">{item.author}</span>
                    </td>
                    <td>{item.source}</td>
                    <td>{item.form ?? 'N/A'}</td>
                    <td data-testid="radar-followers">
                      {item.fansUnknown ? (
                        <span className="fans-unknown" title="粉丝数未知，不参与低粉/赞粉比筛选">未知</span>
                      ) : (
                        formatNumber(item.followers)
                      )}
                    </td>
                    <td>{formatNumber(item.likes)}</td>
                    <td>{formatNumber(item.saves)}</td>
                    <td>{formatNumber(item.plays)}</td>
                    <td data-testid="radar-ratio">{formatRatio(item.likeFanRatio)}</td>
                    <td>{item.publishedAt === null ? 'N/A' : item.publishedAt.slice(0, 10)}</td>
                    <td>{item.license}</td>
                    <td>
                      {noteFor === item.radarItemId ? (
                        <div className="radar-note-form">
                          <input
                            data-testid="radar-note-input"
                            value={note}
                            maxLength={2000}
                            onChange={(event) => setNote(event.target.value)}
                            placeholder="选题备注（可选）"
                          />
                          <button type="button" className="primary-button" data-testid="radar-note-save" onClick={() => void addTopic(item)}>
                            保存
                          </button>
                          <button type="button" className="text-button" onClick={() => setNoteFor(null)}>取消</button>
                        </div>
                      ) : (
                        <div className="radar-row-actions">
                          <button type="button" className="secondary-button" data-testid="radar-add-topic" onClick={() => setNoteFor(item.radarItemId)}>
                            加入选题
                          </button>
                          <button
                            type="button"
                            className="text-button"
                            data-testid="radar-keep-reference"
                            onClick={() => void keepReference(item)}
                          >
                            留作参考
                          </button>
                          <button
                            type="button"
                            className="text-button"
                            data-testid="radar-extract-angle"
                            onClick={() => void extractAngleFromItem(item)}
                          >
                            提取角度
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="radar-pagination" data-testid="radar-pagination">
            <button
              type="button"
              className="secondary-button"
              data-testid="radar-prev"
              disabled={page <= 1}
              onClick={() => setPage((value) => Math.max(1, value - 1))}
            >
              上一页
            </button>
            <span data-testid="radar-page-label">
              第 {result.page} 页 · 共 {result.total} 条
            </span>
            <button
              type="button"
              className="secondary-button"
              data-testid="radar-next"
              disabled={!result.hasMore}
              onClick={() => setPage((value) => value + 1)}
            >
              下一页
            </button>
          </div>
        </>
      )}

      <section className="radar-topics" data-testid="radar-topics" aria-label="我的选题">
        <div className="panel-heading">
          <h3>我的选题</h3>
          <span className="panel-hint">
            {accountId === null
              ? '未选择账号'
              : `${accounts.find((entry) => entry.id === accountId)?.displayName ?? accountId} · ${topics.length} 条`}
          </span>
        </div>
        {topicsError !== null && (
          <div className="error-panel" data-testid="radar-topics-error" role="alert">
            <code className="error-code">{topicsError.code}</code>
            <p className="error-message">{topicsError.message}</p>
          </div>
        )}
        {topics.length === 0 ? (
          <p className="muted" data-testid="radar-topics-empty">尚未加入选题</p>
        ) : (
          <ul className="radar-topic-list">
            {topics.map((topic) => (
              <li className="radar-topic" data-testid="radar-topic" data-topic-id={topic.topicId} key={topic.topicId}>
                <div>
                  <strong>{topic.title}</strong>
                  <span className="muted">{topic.note.length > 0 ? topic.note : '无备注'}</span>
                </div>
                <button type="button" className="text-button" data-testid="radar-topic-remove" onClick={() => void removeTopic(topic)}>
                  删除
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </section>
  );
}
