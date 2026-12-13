import '../styles/workflows.css';
import '../styles/research.css';
import type { KeyboardEvent, ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FetchedPageDto, ReferenceDto, ResearchConfigDto, ResearchSearchResultDto } from '../shared/types';
import { formatDateTime } from '../shared/types';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { errorMessage, unwrap } from '../lib/api';
import { orderResearch, reconcileResearch, webAddress } from '../lib/research';
import type { ResearchReceipt, SearchOrder } from '../lib/research';

const BACKENDS: Record<string, string> = { chromium: '专用 Chromium', searxng: 'SearXNG', deepseek: 'DeepSeek' };
const ENGINES: Record<string, string> = { bing: '必应', baidu: '百度', sogou_wechat: '搜狗微信', duckduckgo: 'DuckDuckGo' };
const backendName = (name: string) => BACKENDS[name] ?? name;
const maxBatch = 5;

type Operation = 'search' | 'fetch' | 'save' | 'save-fetch' | 'config';
type Notice = { message: string; warning?: boolean };

function submitKey(event: KeyboardEvent<HTMLInputElement>, submit: () => Promise<void>): void {
  if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229 || event.repeat) return;
  event.preventDefault();
  void submit();
}

export function ResearchPage(): ReactNode {
  const [query, setQuery] = useState('');
  const [backend, setBackend] = useState('');
  const [result, setResult] = useState<ResearchSearchResultDto | null>(null);
  const [order, setOrder] = useState<SearchOrder>('rank');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<Operation | null>(null);
  const [failures, setFailures] = useState<Map<string, string>>(new Map());
  const [receipts, setReceipts] = useState<Map<string, ResearchReceipt>>(new Map());
  const [notice, setNotice] = useState<Notice | null>(null);
  const [config, setConfig] = useState<ResearchConfigDto | null>(null);
  const [configNote, setConfigNote] = useState<Notice | null>(null);
  const [searxngUrl, setSearxngUrl] = useState('');
  const [engine, setEngine] = useState('bing');
  const [fetchUrl, setFetchUrl] = useState('');
  const [fetched, setFetched] = useState<FetchedPageDto | null>(null);
  const [directReceipt, setDirectReceipt] = useState<ResearchReceipt | null>(null);
  const [fetchNote, setFetchNote] = useState<Notice | null>(null);
  const [recent, setRecent] = useState<ReferenceDto[] | null>(null);
  const [recentError, setRecentError] = useState('');
  const [view, setView] = useState<{ id: string; ref?: ReferenceDto; error?: string } | null>(null);
  const recentHeading = useRef<HTMLHeadingElement>(null);
  const fetchInput = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  const configRequest = useRef(0);
  const recentRequest = useRef(0);
  const viewRequest = useRef(0);

  const loadRecent = useCallback(async () => {
    const id = ++recentRequest.current;
    setRecentError('');
    try {
      const refs = await unwrap(window.mediadesk.radar.list({ source: 'research', sort: 'latest', limit: 8 }));
      if (id === recentRequest.current) setRecent(refs.filter((ref) => ref.source === 'research'));
    } catch (error) {
      if (id === recentRequest.current) setRecentError(errorMessage(error));
    }
  }, []);

  const openStored = async (referenceId: string): Promise<void> => {
    const id = ++viewRequest.current;
    setView({ id: referenceId });
    try {
      const ref = await unwrap(window.mediadesk.radar.get(referenceId));
      if (ref.id !== referenceId || ref.source !== 'research') throw new Error('未找到对应的入库资料。');
      if (id === viewRequest.current) setView({ id: referenceId, ref });
    } catch (error) {
      if (id === viewRequest.current) setView({ id: referenceId, error: errorMessage(error) });
    }
  };

  const installConfig = (cfg: ResearchConfigDto) => {
    setConfig(cfg);
    setSearxngUrl(cfg.searxngBaseUrl);
    setEngine(cfg.chromiumEngine);
  };

  const loadConfig = useCallback(async () => {
    const id = ++configRequest.current;
    setConfigNote(null);
    try {
      const cfg = await unwrap(window.mediadesk.research.config());
      if (id === configRequest.current) installConfig(cfg);
    } catch (error) {
      if (id === configRequest.current) setConfigNote({ message: errorMessage(error), warning: true });
    }
  }, []);

  useEffect(() => {
    void loadConfig();
    void loadRecent();
    return () => { request.current++; configRequest.current++; recentRequest.current++; viewRequest.current++; };
  }, [loadConfig, loadRecent]);

  const clearSearch = (): void => {
    if (busy === 'search') { request.current++; setBusy(null); }
    setResult(null);
    setFailures(new Map());
    setReceipts(new Map());
    setSelected(new Set());
    setNotice(null);
  };

  const runSearch = async (): Promise<void> => {
    const text = query.trim();
    if (!text || busy) return;
    clearSearch();
    const id = ++request.current;
    setBusy('search');
    try {
      const res = await unwrap(window.mediadesk.research.search({
        query: text, count: 15, ...(backend ? { backend } : {}),
      }));
      if (id !== request.current) return;
      if (res.query !== text) throw new Error('未收到当前关键词对应的结果，请重新搜索。');
      setResult(res);
    } catch (error) {
      if (id === request.current) setNotice({ message: errorMessage(error), warning: true });
    } finally {
      if (id === request.current) setBusy(null);
    }
  };

  const toggleSelected = (url: string): void => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(url)) next.delete(url);
      else if (next.size < maxBatch) next.add(url);
      return next;
    });
  };

  const items = orderResearch(result?.items ?? [], order);
  const available = items.filter((item) => !receipts.has(item.url));

  const saveSelected = async (retry = false): Promise<void> => {
    const picked = available.filter((item) => retry ? failures.has(item.url) : selected.has(item.url));
    if (busy || !picked.length || picked.length > maxBatch) return;
    const id = ++request.current;
    setBusy('save');
    setNotice(null);
    try {
      const response = await unwrap(window.mediadesk.research.saveToReferences({
        items: picked.map(({ url, title }) => ({ url, title })),
      }));
      if (id !== request.current) return;
      const receipt = reconcileResearch(picked.map((item) => item.url), response);
      setReceipts((prev) => new Map([...prev, ...receipt.saved]));
      setFailures(receipt.failed);
      // Retrying an earlier failure does not submit or clear newly ticked results.
      const untouched = retry ? [...selected].filter((url) => !failures.has(url)) : [];
      setSelected(new Set([...receipt.failed.keys(), ...untouched].slice(0, maxBatch)));
      setNotice({ message: receipt.text, warning: receipt.failed.size > 0 });
      if (receipt.saved.size) void loadRecent();
    } catch (error) {
      if (id === request.current) {
        setNotice({ message: `${errorMessage(error)} 请先刷新最近入库，核对后重试。`, warning: true });
      }
    } finally {
      if (id === request.current) setBusy(null);
    }
  };

  const saveConfig = async (): Promise<void> => {
    if (busy || !config) return;
    if (searxngUrl.trim() && !webAddress(searxngUrl.trim())) {
      setConfigNote({ message: '请使用有效的 http 或 https 地址，也可留空。', warning: true });
      return;
    }
    const id = ++request.current;
    setBusy('config');
    try {
      const cfg = await unwrap(window.mediadesk.research.saveConfig({
        searxngBaseUrl: searxngUrl.trim(), chromiumEngine: engine,
      }));
      if (id !== request.current) return;
      installConfig(cfg);
      clearSearch();
      setConfigNote({ message: '搜索配置已保存。' });
    } catch (error) {
      if (id === request.current) setConfigNote({ message: errorMessage(error), warning: true });
    } finally {
      if (id === request.current) setBusy(null);
    }
  };

  const clearFetch = (): void => {
    if (busy === 'fetch') { request.current++; setBusy(null); }
    setFetched(null);
    setDirectReceipt(null);
    setFetchNote(null);
  };

  const runFetch = async (): Promise<void> => {
    const url = fetchUrl.trim();
    if (!url || busy) return;
    clearFetch();
    if (!webAddress(url)) {
      setFetchNote({ message: '请填写完整的 http 或 https 链接。', warning: true });
      return;
    }
    const id = ++request.current;
    setBusy('fetch');
    try {
      const page = await unwrap(window.mediadesk.research.fetch({ url }));
      if (id === request.current) setFetched(page);
    } catch (error) {
      if (id === request.current) setFetchNote({ message: errorMessage(error), warning: true });
    } finally {
      if (id === request.current) setBusy(null);
    }
  };

  const saveFetched = async (): Promise<void> => {
    if (!fetched || busy || directReceipt) return;
    const id = ++request.current;
    setBusy('save-fetch');
    const url = fetchUrl.trim();
    try {
      const response = await unwrap(window.mediadesk.research.saveToReferences({
        items: [{ url, title: fetched.title, previewHash: fetched.previewHash }],
      }));
      if (id !== request.current) return;
      const receipt = reconcileResearch([url], response);
      const saved = receipt.saved.get(url);
      if (!saved) {
        setFetchNote({ message: receipt.failed.get(url) ?? '未确认入库，请先核对。', warning: true });
        return;
      }
      setDirectReceipt(saved);
      setFetchNote({ message: receipt.text });
      void loadRecent();
    } catch (error) {
      if (id === request.current) setFetchNote({ message: `${errorMessage(error)} 请先核对最近入库，再重新抓取。`, warning: true });
    } finally {
      if (id === request.current) setBusy(null);
    }
  };

  const changedConfig = config && (searxngUrl.trim() !== config.searxngBaseUrl || engine !== config.chromiumEngine);
  return (
    <div data-testid="page-research" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <PageHeader
        title="资料搜索"
        subtitle="先看摘要，再选 1–5 篇抓取正文。也可到「选题与拆解」按来源筛选已存资料。"
        actions={<Button variant="secondary" size="sm" onClick={() => {
          recentHeading.current?.focus({ preventScroll: true });
          recentHeading.current?.scrollIntoView({ block: 'start' });
        }}>最近入库</Button>}
      />
      <div className="page-canvas research-canvas">
        <section className="bento-card" aria-labelledby="search-heading">
          <div className="card-head-row">
            <h2 className="card-title" id="search-heading">关键词搜索</h2>
            <span className="text-xs muted">
              {config ? '自动顺序：' + config.order.map(backendName).join(' → ') : '搜索服务由设置决定'}
            </span>
          </div>
          <div className="research-controls">
            <input className="input" data-testid="research-query" type="search" aria-label="搜索资料关键词"
              disabled={busy !== null && busy !== 'search'} placeholder="输入关键词，如：城市图书馆 夜读"
              value={query} onChange={(event) => { clearSearch(); setQuery(event.currentTarget.value); }}
              onKeyDown={(event) => submitKey(event, runSearch)} />
            <select className="select" aria-label="搜索服务" disabled={busy !== null && busy !== 'search'}
              value={backend} onChange={(event) => { clearSearch(); setBackend(event.currentTarget.value); }}>
              <option value="">按配置顺序（自动）</option>
              <option value="chromium">专用 Chromium（{ENGINES[config?.chromiumEngine ?? 'bing']}）</option>
              <option value="searxng">SearXNG</option>
              <option value="deepseek">DeepSeek</option>
            </select>
            <Button variant="primary" disabled={busy !== null || !query.trim()} onClick={() => void runSearch()}>
              {busy === 'search' ? '搜索中…' : '搜索'}
            </Button>
          </div>
          <details className="search-options">
            <summary>搜索设置{changedConfig ? ' · 尚未保存' : ''}</summary>
            <div className="form-grid">
              <div className="field">
                <label className="field-label" htmlFor="research-engine">Chromium 首选引擎</label>
                <select className="select" id="research-engine" value={engine} disabled={!config || busy !== null}
                  onChange={(event) => { setEngine(event.target.value); setConfigNote(null); }}>
                  {Object.entries(ENGINES).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                </select>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="research-endpoint">SearXNG 地址（可选）</label>
                <input className="input" id="research-endpoint" placeholder="留空则跳过 SearXNG" value={searxngUrl}
                  disabled={!config || busy !== null}
                  onChange={(event) => { setSearxngUrl(event.target.value); setConfigNote(null); }} />
              </div>
            </div>
            <div className="research-actions">
              <Button variant="secondary" size="sm" disabled={busy !== null || !changedConfig} onClick={() => void saveConfig()}>
                {busy === 'config' ? '保存中…' : '保存搜索配置'}
              </Button>
              {!config && configNote && <Button variant="ghost" size="sm" onClick={() => void loadConfig()}>重新读取配置</Button>}
              <span role="status" className="text-xs">{configNote?.message || (changedConfig ? '保存后生效，当前结果会清空。' : '')}</span>
            </div>
          </details>
          {busy === 'search' && <div className="workflow-note" role="status">正在搜索“{query.trim()}”…可修改关键词发起新搜索。</div>}
          {notice && (
            <div className={`workflow-note${notice.warning ? ' is-warning' : ''}`} role="status" data-testid="research-notice">
              {notice.message}
              {!result && <Button size="sm" variant="ghost" disabled={busy !== null || !query.trim()} onClick={() => void runSearch()}>重新搜索</Button>}
            </div>
          )}
          {result && (
            <div className="research-results-head">
              <div>
                <strong>“{result.query}” · {items.length} 条</strong>
                <span className="muted text-xs">　{backendName(result.backend)}
                  {items.length !== result.items.length && ` · 已排除 ${result.items.length - items.length} 条重复或无效链接`}
                </span>
                {result.attempts.length > 1 && (
                  <details>
                    <summary>查看搜索过程</summary>
                    {result.attempts.map((entry, i) => (
                      <p className="text-xs" key={i}>{backendName(entry.backend)}：{entry.ok ? `${entry.count} 条` : entry.message}</p>
                    ))}
                  </details>
                )}
              </div>
              {items.length > 0 && (
                <select className="select" aria-label="搜索结果排序" value={order} disabled={busy !== null}
                  onChange={(event) => setOrder(event.target.value as SearchOrder)}>
                  <option value="rank">按相关度</option>
                  <option value="title">按标题</option>
                  <option value="source">按来源</option>
                </select>
              )}
            </div>
          )}
          {!result && !notice && !busy ? (
            <div className="research-hint">
              <span className="text-sm muted">已有文章链接？无需先搜关键词。</span>
              <Button size="sm" variant="ghost" onClick={() => fetchInput.current?.focus()}>粘贴网页链接</Button>
            </div>
          ) : result && !items.length ? (
            <EmptyState icon="radar" title="没有匹配的网页" description="换个关键词，或选择其他搜索服务后再试。" />
          ) : result ? (
            <>
              <div className="selection-bar">
                <Button variant="primary" size="sm" disabled={busy !== null || !selected.size} onClick={() => void saveSelected()}>
                  {busy === 'save' ? '正在抓取…' : '抓取全文存入素材库'}
                </Button>
                <span role="status" className="text-xs muted">已选 {selected.size}/{maxBatch}{selected.size === maxBatch ? '，取消后可换选' : ''}</span>
                <Button variant="ghost" size="sm" disabled={busy !== null || !available.length}
                  onClick={() => setSelected(new Set(available.slice(0, maxBatch).map((item) => item.url)))}>
                  选前 {Math.min(maxBatch, available.length) || maxBatch} 条
                </Button>
                <Button variant="ghost" size="sm" disabled={busy !== null || !selected.size} onClick={() => setSelected(new Set())}>清空选择</Button>
                {!!failures.size && (
                  <Button variant="secondary" size="sm" disabled={busy !== null} onClick={() => void saveSelected(true)}>
                    只重试失败项（{failures.size}）
                  </Button>
                )}
              </div>
              <div className="radar-search-results" aria-label="资料搜索结果">
                {items.map((item, index) => {
                  const stored = receipts.get(item.url);
                  const failure = failures.get(item.url);
                  return (
                    <div key={item.url} className="radar-search-item">
                      <input type="checkbox" aria-label={`选择资料：${item.title}`}
                        disabled={busy !== null || !!stored || (!selected.has(item.url) && selected.size >= maxBatch)}
                        checked={selected.has(item.url)} onChange={() => toggleSelected(item.url)} />
                      <div className="research-item-main">
                        <a href={item.url} target="_blank" rel="noreferrer" className="text-sm">
                          {index + 1}. {item.title || item.url}
                        </a>
                        <p className="text-xs muted">{item.source} · {new URL(item.url).hostname}</p>
                        <p className="text-sm">{item.snippet}</p>
                        {failure && <div className="workflow-note is-warning">待处理：{failure}</div>}
                      </div>
                      {stored && (
                        <Button variant="ghost" size="sm" onClick={() => void openStored(stored.referenceId)}>
                          {stored.existing ? '库中已有' : '已入库'} · 查看正文
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          ) : null}
        </section>

        <section className="bento-card" aria-labelledby="research-direct-heading">
          <div className="card-head-row">
            <h2 className="card-title" id="research-direct-heading">链接全文抓取</h2>
            <span className="text-xs muted">先预览再保存。保存时重新核对，正文有变不会入库。</span>
          </div>
          <div className="research-controls">
            <input className="input" data-testid="research-fetch-url" ref={fetchInput}
              aria-label="抓取网页链接" disabled={busy !== null && busy !== 'fetch'}
              onKeyDown={(event) => submitKey(event, runFetch)} placeholder="粘贴文章或网页链接…"
              value={fetchUrl} onChange={(event) => { clearFetch(); setFetchUrl(event.target.value); }} />
            <Button variant="primary" disabled={busy !== null || !fetchUrl.trim()} onClick={() => void runFetch()}>
              {busy === 'fetch' ? '抓取中…' : fetched || fetchNote ? '重新抓取' : '抓取全文'}
            </Button>
            {fetched && !directReceipt && (
              <Button variant="secondary" disabled={busy !== null || !fetched.previewHash || !!fetchNote?.warning} onClick={() => void saveFetched()}>
                {busy === 'save-fetch' ? '核对中…' : '存入素材库'}
              </Button>
            )}
            {directReceipt && <Button variant="secondary" onClick={() => void openStored(directReceipt.referenceId)}>查看已存正文</Button>}
          </div>
          {fetchNote && <div data-testid="research-fetch-note" className={`workflow-note${fetchNote.warning ? ' is-warning' : ''}`} role="status">{fetchNote.message}</div>}
          {fetched && (
            <div className="research-preview">
              <strong>{fetched.title}</strong>
              <p className="text-xs muted">
                {fetched.author || '未知作者'} · {fetched.charCount} 字 · {fetched.fetchedBy === 'chromium' ? 'Chromium 渲染' : 'HTTP 直连'}
                {!fetched.previewHash && ' · 暂时无法核对正文，请更新服务后重试。'}
              </p>
              <pre className="text-sm" tabIndex={0}>{fetched.contentMarkdown}</pre>
            </div>
          )}
        </section>

        <section className="bento-card" data-testid="research-recent" aria-labelledby="research-recent-heading">
          <div className="card-head-row">
            <h2 className="card-title" id="research-recent-heading" ref={recentHeading} tabIndex={-1}>最近入库 · 资料搜索</h2>
            <Button variant="ghost" size="sm" onClick={() => void loadRecent()}>刷新最近入库</Button>
          </div>
          {recentError && <div role="status" className="workflow-note is-warning">{recentError}</div>}
          {!recent && !recentError && <p className="text-sm muted">读取中…</p>}
          {recent?.length === 0 && <p className="text-sm muted">这里将显示最近保存的 8 篇资料。仅搜索和预览不会入库。</p>}
          {recent?.map((entry) => (
            <button type="button" className="research-recent-row" key={entry.id} onClick={() => void openStored(entry.id)}>
              <span>{entry.title}</span><span className="text-xs muted">{formatDateTime(entry.createdAt)} · 查看正文</span>
            </button>
          ))}
        </section>
      </div>
      {view && (
        <Modal title="库内正文" testId="research-saved-page" onClose={() => { viewRequest.current++; setView(null); }}>
          {view.error ? (
            <div role="status">{view.error} <Button size="sm" onClick={() => void openStored(view.id)}>重新读取</Button></div>
          ) : view.ref ? (
            <article className="research-saved-content">
              <strong>{view.ref.title}</strong>
              <p className="text-xs muted">{view.ref.author || '未知作者'} · {formatDateTime(view.ref.createdAt)} 入库</p>
              <pre className="text-sm" tabIndex={0}>{view.ref.contentText}</pre>
            </article>
          ) : <span role="status">正在读取入库正文…</span>}
        </Modal>
      )}
    </div>
  );
}
