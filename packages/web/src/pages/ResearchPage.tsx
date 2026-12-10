import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import type {
  FetchedPageDto,
  ResearchConfigDto,
  ResolvedContentItemDto,
  SearchBackendDto,
  SearchResponseDto,
  TopicCollectionDto,
  TopicItemDto,
} from '../shared/types';
import { CHANNEL_PLATFORM_LABELS, formatDateTime } from '../shared/types';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { useToast } from '../components/ui/Toast';
import { api, errorMessage, unwrap } from '../lib/api';
import { apiV6 } from '../lib/api-v6';
import { useApp } from '../state/AppContext';

type Mode = 'search' | 'share';

const BACKENDS: Array<{ id: SearchBackendDto | 'auto'; label: string }> = [
  { id: 'auto', label: '自动（SearXNG → Chromium → DeepSeek）' },
  { id: 'searxng', label: 'SearXNG（自托管）' },
  { id: 'chromium', label: 'Chromium 真实搜索页' },
  { id: 'deepseek', label: 'DeepSeek Search' },
];

export function ResearchPage(): ReactNode {
  const { navigateToBreakdown } = useApp();
  const toast = useToast();
  const [mode, setMode] = useState<Mode>('search');
  const [query, setQuery] = useState('');
  const [backend, setBackend] = useState<SearchBackendDto | 'auto'>('auto');
  const [search, setSearch] = useState<SearchResponseDto | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState<FetchedPageDto | null>(null);
  const [resolverInput, setResolverInput] = useState('');
  const [resolverResult, setResolverResult] = useState<ResolvedContentItemDto | null>(null);
  const [extractTranscript, setExtractTranscript] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [collections, setCollections] = useState<TopicCollectionDto[]>([]);
  const [collectionId, setCollectionId] = useState('all');
  const [topics, setTopics] = useState<TopicItemDto[]>([]);
  const [config, setConfig] = useState<ResearchConfigDto | null>(null);

  const loadCollections = useCallback(async () => {
    try {
      setCollections(await unwrap(api.topics.collections()));
    } catch {
      setCollections([]);
    }
  }, []);

  const loadTopics = useCallback(async () => {
    try {
      setTopics(await unwrap(api.topics.list(collectionId === 'all' ? {} : { collectionId })));
    } catch {
      setTopics([]);
    }
  }, [collectionId]);

  useEffect(() => {
    void loadCollections();
  }, [loadCollections]);
  useEffect(() => {
    void loadTopics();
  }, [loadTopics]);
  useEffect(() => {
    void (async () => {
      try {
        setConfig(await unwrap(apiV6.research.config()));
      } catch {
        setConfig(null);
      }
    })();
  }, []);

  const runSearch = async (): Promise<void> => {
    if (query.trim().length === 0) {
      toast.notify('请输入搜索关键词。', 'info');
      return;
    }
    setBusy('search');
    setPreview(null);
    setSelected([]);
    try {
      const result = await unwrap(
        apiV6.research.search({
          query: query.trim(),
          count: 10,
          ...(backend === 'auto' ? {} : { backend }),
        }),
      );
      setSearch(result);
      if (result.items.length === 0) {
        toast.notify('搜索后端均未返回结果；请检查网络或切换后端。', 'info');
      }
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
      setSearch(null);
    } finally {
      setBusy(null);
    }
  };

  const fetchSelected = async (): Promise<void> => {
    const item = search?.items.find((entry) => entry.url === selected[0]);
    if (item === undefined) {
      toast.notify('请先勾选一条结果。', 'info');
      return;
    }
    setBusy('fetch-page');
    try {
      setPreview(await unwrap(apiV6.research.fetch(item.url)));
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
      setPreview(null);
    } finally {
      setBusy(null);
    }
  };

  const saveSelected = async (): Promise<void> => {
    if (search === null) return;
    const items = search.items
      .filter((item) => selected.includes(item.url))
      .map((item) => ({ url: item.url, title: item.title }));
    if (items.length === 0) {
      toast.notify('请先勾选 1-5 条结果。', 'info');
      return;
    }
    setBusy('save-refs');
    try {
      const result = await unwrap(apiV6.research.saveToReferences(items));
      if (result.saved.length > 0) {
        toast.notify(`已抓取全文并入库 ${result.saved.length} 篇。`, 'success');
        await loadTopics();
      }
      if (result.failed.length > 0) {
        toast.notify(
          `${result.failed.length} 篇抓取失败：${result.failed[0]?.message ?? '未知错误'}`,
          'error',
        );
      }
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const runResolver = async (): Promise<void> => {
    if (resolverInput.trim().length === 0) {
      toast.notify('请粘贴分享口令或链接。', 'info');
      return;
    }
    setBusy('resolver');
    setResolverResult(null);
    try {
      const result = await unwrap(api.resolver.resolve(resolverInput.trim(), extractTranscript));
      setResolverResult(result);
      toast.notify(
        result.status === 'ok'
          ? `已通过专用 Chromium 解析：${result.title}`
          : `已解析（部分字段缺失）：${result.missingHints.join('；')}`,
        result.status === 'ok' ? 'success' : 'info',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const saveResolved = async (): Promise<void> => {
    if (resolverResult === null) return;
    setBusy('save-resolved');
    try {
      const reference = await unwrap(api.discover.importResolved(resolverResult));
      toast.notify('已保存到参考库。', 'success');
      await loadTopics();
      if ((resolverResult.transcript ?? '').trim().length > 0) {
        navigateToBreakdown(reference.id);
      }
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const createCollection = async (): Promise<void> => {
    const name = window.prompt('新建选题分组名称')?.trim() ?? '';
    if (name.length === 0) return;
    try {
      await unwrap(api.topics.createCollection({ name }));
      await loadCollections();
      toast.notify('分组已创建。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const assignTopic = async (referenceId: string, target: string): Promise<void> => {
    if (target.length === 0) return;
    try {
      await unwrap(api.topics.assign(referenceId, target));
      await loadTopics();
      toast.notify('已加入分组。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const toggleSelected = (url: string): void => {
    setSelected((current) => {
      if (current.includes(url)) {
        return current.filter((item) => item !== url);
      }
      if (current.length >= 5) {
        toast.notify('最多勾选 5 条。', 'info');
        return current;
      }
      return [...current, url];
    });
  };

  return (
    <div
      data-testid="page-research"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <PageHeader
        title="资料检索与素材"
        subtitle="Chromium 真实 DOM 正文 + 多引擎搜索 + 分享口令解析，一键抓全文喂给编导"
        actions={
          <div className="view-toggle">
            <button
              type="button"
              className={mode === 'search' ? 'is-active' : ''}
              onClick={() => setMode('search')}
            >
              全网搜资料
            </button>
            <button
              type="button"
              data-testid="research-share-mode"
              className={mode === 'share' ? 'is-active' : ''}
              onClick={() => setMode('share')}
            >
              分享口令解析
            </button>
          </div>
        }
      />
      <div className="page-canvas" style={{ padding: '4px 24px 24px', overflow: 'auto' }}>
        {mode === 'search' ? (
          <div className="research-panel">
            <div className="research-searchbar">
              <input
                className="input"
                data-testid="research-query"
                placeholder="例如：同城门店引流最新玩法"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void runSearch();
                }}
              />
              <select
                className="select"
                style={{ width: 260 }}
                value={backend}
                onChange={(e) => setBackend(e.target.value as SearchBackendDto | 'auto')}
              >
                {BACKENDS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
              <Button
                variant="primary"
                data-testid="research-search"
                disabled={busy !== null}
                onClick={() => void runSearch()}
              >
                {busy === 'search' ? '搜索中…' : '真实搜索'}
              </Button>
            </div>
            {config !== null && config.searxngBaseUrl.trim().length === 0 ? (
              <div className="text-xs muted">
                SearXNG 未配置时会自动跳过；Chromium 搜索页开箱可用，DeepSeek Search 需在设置页保存
                Key。
              </div>
            ) : null}

            {search === null ? (
              <EmptyState
                icon="search"
                title="搜全网资料并抓取全文"
                description="三种真实后端可自由排序：开源自托管 SearXNG、专用 Chromium 真实搜索页、DeepSeek Search。勾选 1-5 条即可抓正文入库。"
              />
            ) : (
              <div className="research-results">
                <div className="research-results-head">
                  <span className="badge is-success">后端：{search.backend}</span>
                  <span className="text-xs muted">共 {search.items.length} 条</span>
                  <div className="spacer" />
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={selected.length === 0 || busy !== null}
                    onClick={() => void fetchSelected()}
                  >
                    {busy === 'fetch-page' ? '抓取中…' : '抓取首条全文预览'}
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    data-testid="research-save"
                    disabled={selected.length === 0 || busy !== null}
                    onClick={() => void saveSelected()}
                  >
                    {busy === 'save-refs' ? '入库中…' : `抓取全文并入库（${selected.length}）`}
                  </Button>
                </div>
                {search.items.map((item) => (
                  <div
                    key={item.url}
                    className={`research-result${selected.includes(item.url) ? ' is-selected' : ''}`}
                    onClick={() => toggleSelected(item.url)}
                  >
                    <span className="compare-check">{selected.includes(item.url) ? '✓' : ''}</span>
                    <div className="research-result-main">
                      <div className="material-title">{item.title}</div>
                      <div className="text-xs muted">
                        {item.source} · {item.url}
                      </div>
                      <div className="text-sm">{item.snippet || '（无摘要）'}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {preview === null ? null : (
              <div className="research-preview" data-testid="research-preview">
                <div className="research-preview-head">
                  <div>
                    <div className="section-title" style={{ marginTop: 0 }}>
                      {preview.title}
                    </div>
                    <div className="text-xs muted">
                      {preview.author || '未知作者'} · {preview.charCount} 字 ·{' '}
                      <span className="badge is-neutral">
                        抓取方式：{preview.fetchedBy === 'chromium' ? 'Chromium 渲染' : 'HTTP 降级'}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="research-excerpt">{preview.contentMarkdown.slice(0, 1600)}</div>
              </div>
            )}
          </div>
        ) : (
          <div className="research-panel">
            <div className="field">
              <label className="field-label">
                粘贴抖音 / 小红书 / B站 / YouTube / 公众号分享口令或链接
              </label>
              <textarea
                className="textarea"
                rows={4}
                data-testid="research-share-input"
                value={resolverInput}
                onChange={(e) => setResolverInput(e.target.value)}
                placeholder="例：7.43 复制打开抖音，看看【某某的作品】..."
              />
            </div>
            <div className="row">
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={extractTranscript}
                  onChange={(e) => setExtractTranscript(e.target.checked)}
                />
                同时尝试提取逐字稿（可见字幕 → yt-dlp 字幕 → ASR）
              </label>
              <Button
                variant="primary"
                data-testid="research-resolve"
                disabled={busy !== null}
                onClick={() => void runResolver()}
              >
                {busy === 'resolver' ? '专用 Chromium 解析中…' : '真实渲染解析'}
              </Button>
            </div>

            {resolverResult === null ? (
              <EmptyState
                icon="file"
                title="真实浏览器跟随 302 并渲染完整页面"
                description="遇到登录墙或验证码会返回 needs_human_action，请在专用 Chrome 手动完成后再重试；绝不自动绕过。"
              />
            ) : (
              <div className="research-preview" data-testid="research-resolved">
                <div className="research-preview-head">
                  <div>
                    <div className="section-title" style={{ marginTop: 0 }}>
                      {resolverResult.title}
                    </div>
                    <div className="text-xs muted">
                      {CHANNEL_PLATFORM_LABELS[resolverResult.platform] ?? resolverResult.platform}{' '}
                      · {resolverResult.author || '未知作者'} · 来源：{resolverResult.sourceLayer}
                    </div>
                  </div>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => void saveResolved()}
                  >
                    {busy === 'save-resolved' ? '保存中…' : '保存参考并去拆解'}
                  </Button>
                </div>
                <div className="research-metrics">
                  <span>播放 {resolverResult.metrics.views ?? '—'}</span>
                  <span>点赞 {resolverResult.metrics.likes ?? '—'}</span>
                  <span>收藏 {resolverResult.metrics.collects ?? '—'}</span>
                  <span>评论 {resolverResult.metrics.comments ?? '—'}</span>
                  <span>转发 {resolverResult.metrics.shares ?? '—'}</span>
                  <span>粉丝 {resolverResult.metrics.fans ?? '—'}</span>
                </div>
                {resolverResult.missingHints.length > 0 ? (
                  <div className="field-hint is-warning">
                    {resolverResult.missingHints.join('；')}
                  </div>
                ) : null}
                {resolverResult.transcript === null ? null : (
                  <div className="research-transcript">
                    <div className="section-title">
                      逐字稿（{resolverResult.transcriptSource ?? '未知来源'}）
                    </div>
                    <pre className="research-pre">{resolverResult.transcript.slice(0, 4000)}</pre>
                  </div>
                )}
                {resolverResult.comments !== undefined && resolverResult.comments.length > 0 ? (
                  <div className="research-transcript">
                    <div className="section-title">
                      可见评论前 {resolverResult.comments.length} 条
                    </div>
                    {resolverResult.comments.map((comment) => (
                      <div key={comment} className="text-xs muted">
                        - {comment}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            )}
          </div>
        )}

        <div className="research-library">
          <div className="research-library-head">
            <div className="section-title" style={{ marginTop: 0 }}>
              我的选题与参考库
            </div>
            <div className="row">
              <select
                className="select"
                style={{ width: 170 }}
                value={collectionId}
                onChange={(e) => setCollectionId(e.target.value)}
              >
                <option value="all">全部分组</option>
                {collections.map((collection) => (
                  <option key={collection.id} value={collection.id}>
                    {collection.name}（{collection.itemCount}）
                  </option>
                ))}
              </select>
              <Button variant="secondary" size="sm" onClick={() => void createCollection()}>
                新建分组
              </Button>
            </div>
          </div>
          {topics.length === 0 ? (
            <div className="text-xs muted">
              还没有入库素材；搜索并抓取全文，或解析分享链接后保存。
            </div>
          ) : (
            <div className="research-topic-list">
              {topics.slice(0, 30).map((topic) => (
                <div key={topic.id} className="research-topic-row">
                  <div className="research-topic-main">
                    <div className="material-title">{topic.title}</div>
                    <div className="text-xs muted">
                      {CHANNEL_PLATFORM_LABELS[topic.platform] ?? topic.platform} ·{' '}
                      {formatDateTime(topic.observedAt)} ·{' '}
                      {topic.transcript === null ? '无逐字稿' : `${topic.transcript.length} 字`}
                    </div>
                  </div>
                  <select
                    className="select"
                    style={{ width: 150, height: 28 }}
                    defaultValue=""
                    onChange={(event) => {
                      if (event.target.value.length > 0) {
                        void assignTopic(topic.id, event.target.value);
                        event.target.value = '';
                      }
                    }}
                  >
                    <option value="">加入分组…</option>
                    {collections.map((collection) => (
                      <option key={collection.id} value={collection.id}>
                        {collection.name}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => navigateToBreakdown(topic.id)}
                  >
                    去拆解
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
