import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import type {
  FetchedPageDto,
  ResearchConfigDto,
  ResearchSearchItemDto,
  ResearchSearchResultDto,
} from '../shared/types';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';

const BACKEND_LABELS: Record<string, string> = {
  chromium: '专用 Chromium',
  searxng: 'SearXNG',
  deepseek: 'DeepSeek',
};
const ENGINES = ['bing', 'baidu', 'sogou_wechat', 'duckduckgo'];

export function ResearchPage(): ReactNode {
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [backend, setBackend] = useState('');
  const [result, setResult] = useState<ResearchSearchResultDto | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [config, setConfig] = useState<ResearchConfigDto | null>(null);
  const [searxngUrl, setSearxngUrl] = useState('');
  const [engine, setEngine] = useState('bing');
  const [fetchUrl, setFetchUrl] = useState('');
  const [fetched, setFetched] = useState<FetchedPageDto | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const cfg = await unwrap(window.mediadesk.research.config());
        setConfig(cfg);
        setSearxngUrl(cfg.searxngBaseUrl);
        setEngine(cfg.chromiumEngine);
      } catch {
        // 配置加载失败不阻塞搜索页；后端有默认值
      }
    })();
  }, []);

  const runSearch = async (): Promise<void> => {
    if (!query.trim()) return;
    setBusy('search');
    try {
      const res = await unwrap(
        window.mediadesk.research.search({
          query: query.trim(),
          count: 15,
          ...(backend ? { backend } : {}),
        }),
      );
      setResult(res);
      setSelected(new Set());
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const toggleSelected = (url: string): void => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(url)) next.delete(url);
      else next.add(url);
      return next;
    });
  };

  const saveSelected = async (items: ResearchSearchItemDto[]): Promise<void> => {
    setBusy('save');
    try {
      const picked = items.filter((item) => selected.has(item.url));
      const res = await unwrap(
        window.mediadesk.research.saveToReferences({
          items: picked.map((item) => ({ url: item.url, title: item.title })),
        }),
      );
      toast.notify(
        `已抓取全文并存入选题素材库：${res.saved.length} 条${res.failed.length > 0 ? `，失败 ${res.failed.length} 条` : ''}。`,
        res.failed.length === 0 ? 'success' : 'info',
      );
      setSelected(new Set());
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const saveConfig = async (): Promise<void> => {
    setBusy('config');
    try {
      const cfg = await unwrap(
        window.mediadesk.research.saveConfig({
          searxngBaseUrl: searxngUrl.trim(),
          chromiumEngine: engine,
        }),
      );
      setConfig(cfg);
      toast.notify('搜索配置已保存。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const runFetch = async (): Promise<void> => {
    if (!fetchUrl.trim()) return;
    setBusy('fetch');
    try {
      const page = await unwrap(window.mediadesk.research.fetch({ url: fetchUrl.trim() }));
      setFetched(page);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const saveFetched = async (): Promise<void> => {
    if (!fetched) return;
    setBusy('save-fetch');
    try {
      const res = await unwrap(
        window.mediadesk.research.saveToReferences({
          items: [{ url: fetched.canonicalUrl, title: fetched.title }],
        }),
      );
      toast.notify(
        res.saved.length > 0 ? '全文已存入选题素材库。' : `保存失败：${res.failed[0]?.message ?? '未知错误'}`,
        res.saved.length > 0 ? 'success' : 'error',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div data-testid="page-research" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <PageHeader
        title="资料搜索"
        subtitle="真实搜索（专用 Chromium / SearXNG / DeepSeek 按序兜底）与真实全文抓取，绝不凭空生成结果"
        actions={
          <Button variant="secondary" size="sm" disabled={busy === 'config'} onClick={() => void saveConfig()}>
            保存搜索配置
          </Button>
        }
      />
      <div className="page-canvas" style={{ padding: '4px 24px 24px', overflowY: 'auto' }}>
        <section className="bento-card">
          <div className="card-head-row">
            <span className="card-title">关键词搜索</span>
            <span className="text-xs muted">
              默认顺序：{config?.order.join(' → ') ?? 'chromium → searxng'}
            </span>
          </div>
          <div className="row">
            <input
              className="input"
              data-testid="research-query"
              placeholder="输入关键词，如：AI 视频生成工具 新发布"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void runSearch();
              }}
            />
            <select className="select" value={backend} onChange={(e) => setBackend(e.target.value)}>
              <option value="">按配置顺序（自动）</option>
              <option value="chromium">专用 Chromium（{engine}）</option>
              <option value="searxng">SearXNG</option>
              <option value="deepseek">DeepSeek</option>
            </select>
            <Button variant="primary" disabled={busy === 'search'} onClick={() => void runSearch()}>
              {busy === 'search' ? '搜索中…' : '搜索'}
            </Button>
          </div>
          <div className="form-grid" style={{ marginTop: 10 }}>
            <div className="field">
              <label className="field-label">Chromium 首选引擎（失败自动顺延百度/搜狗微信）</label>
              <select className="select" value={engine} onChange={(e) => setEngine(e.target.value)}>
                {ENGINES.map((item) => (
                  <option key={item} value={item}>{item}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label">SearXNG 地址（可选自托管，如 http://127.0.0.1:8888）</label>
              <input
                className="input"
                placeholder="留空则跳过该后端"
                value={searxngUrl}
                onChange={(e) => setSearxngUrl(e.target.value)}
              />
            </div>
          </div>
          {result ? (
            <p className="text-xs muted">
              后端：{BACKEND_LABELS[result.backend] ?? result.backend} · 尝试记录：
              {result.attempts
                .map((attempt) => `${attempt.backend}=${attempt.ok ? `${attempt.count}条` : attempt.message}`)
                .join('；')}
            </p>
          ) : null}
          {result === null ? (
            <EmptyState icon="radar" title="输入关键词开始真实搜索" description="结果来自真实搜索页/接口；勾选条目可抓取全文并存入选题素材库（最多 5 条）。" />
          ) : result.items.length === 0 ? (
            <p className="text-sm muted">该后端未返回结果，可切换后端重试。</p>
          ) : (
            <>
              <div className="row">
                <Button
                  variant="primary" size="sm"
                  disabled={busy === 'save' || selected.size === 0}
                  onClick={() => void saveSelected(result.items)}
                >
                  抓取全文存入素材库（已选 {selected.size}/5）
                </Button>
              </div>
              <div className="radar-search-results">
                {result.items.map((item) => (
                  <div key={`${item.rank}-${item.url}`} className="radar-search-item">
                    <input
                      type="checkbox"
                      checked={selected.has(item.url)}
                      onChange={() => toggleSelected(item.url)}
                    />
                    <span>
                      <a href={item.url} target="_blank" rel="noreferrer" className="text-sm">
                        {item.rank}. {item.title}
                      </a>
                      <span className="text-xs muted" style={{ display: 'block' }}>
                        {item.source} · {item.snippet}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>

        <section className="bento-card" style={{ marginTop: 18 }}>
          <div className="card-head-row">
            <span className="card-title">链接全文抓取</span>
            <span className="text-xs muted">HTTP 直连优先，正文不足时专用 Chromium 渲染兜底</span>
          </div>
          <div className="row">
            <input
              className="input"
              data-testid="research-fetch-url"
              placeholder="粘贴文章/网页链接…"
              value={fetchUrl}
              onChange={(e) => setFetchUrl(e.target.value)}
            />
            <Button variant="primary" disabled={busy === 'fetch'} onClick={() => void runFetch()}>
              {busy === 'fetch' ? '抓取中…' : '抓取全文'}
            </Button>
            {fetched ? (
              <Button variant="secondary" disabled={busy === 'save-fetch'} onClick={() => void saveFetched()}>
                存入素材库
              </Button>
            ) : null}
          </div>
          {fetched ? (
            <div>
              <p className="text-sm">
                <strong>{fetched.title}</strong>
                <span className="text-xs muted">
                  {' '}· {fetched.author || '未知作者'} · {fetched.charCount} 字 · 经{' '}
                  {fetched.fetchedBy === 'chromium' ? 'Chromium 渲染' : 'HTTP 直连'}
                </span>
              </p>
              <div style={{ maxHeight: 380, overflow: 'auto' }}>
                <pre className="text-sm" style={{ whiteSpace: 'pre-wrap' }}>{fetched.contentMarkdown}</pre>
              </div>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
