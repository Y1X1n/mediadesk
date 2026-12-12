import '../styles/workflows.css';
import '../styles/creators.css';
import { CreatorComparison } from '../components/CreatorComparison';
import { CollectionDialog } from '../components/CollectionDialog';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CreatorDto, CreatorOverviewDto, CreatorWorkDto } from '../shared/types';
import { CHANNEL_PLATFORM_LABELS, formatDateTime } from '../shared/types';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';

function num(value: number | null): string {
  return value === null ? '—' : value.toLocaleString('zh-CN');
}

const metrics = { views: '播放', likes: '点赞', collects: '收藏', comments: '评论' };
type Metric = keyof typeof metrics;
const PLATFORMS = ['douyin', 'xiaohongshu', 'bilibili', 'youtube'];

export function TrackedCreatorsPage(): ReactNode {
  const toast = useToast();
  const importInput = useRef<HTMLInputElement>(null);
  const [reloadDetail, setReloadDetail] = useState(0);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [collect, setCollect] = useState<{ id: string; name: string } | null>(null);
  const [creators, setCreators] = useState<CreatorDto[]>([]);
  const [platform, setPlatform] = useState('all');
  const [currentId, setCurrent] = useState<string | null>(null);
  const [loaded, setDetail] = useState<{
    creator: CreatorDto;
    works: CreatorWorkDto[];
    overview: CreatorOverviewDto;
  } | null>(null);
  const [tab, setTab] = useState<'works' | 'overview'>('works');
  const [view, setView] = useState<'cards' | 'table'>('cards');
  const [metric, setMetric] = useState<Metric>('views');
  const [busy, setBusy] = useState<string | null>(null);
  const [showUrl, setShowUrl] = useState(false);
  const [showManual, setShowManual] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [manualProfile, setManualProfile] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualPlatform, setManualPlatform] = useState('douyin');
  const [manualFollowers, setManualFollowers] = useState('');
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [comparison, setComparison] = useState<string[] | null>(null);
  const [listError, setListError] = useState('');
  const [loadingList, setLoadingList] = useState(true);
  const [creatorQuery, setCreatorQuery] = useState('');
  const [hiddenList, setHiddenList] = useState(false);
  const [workQuery, setWorkQuery] = useState('');
  const [hiddenWorks, setHiddenWorks] = useState(false);
  const [limit, setLimit] = useState(30);
  const [pending, setPending] = useState<{ id: string; name: string; file: File } | null>(null);
  const [importError, setImportError] = useState('');
  const [notice, setNotice] = useState<{ id: string; message: string } | null>(null);
  const [formError, setFormError] = useState('');
  const sequence = useRef(0);
  const load = useCallback(async (focus?: string) => {
    const token = ++sequence.current;
    setLoadingList(true);
    setListError('');
    try {
      const list = await unwrap(window.mediadesk.creators.list());
      if (sequence.current !== token) return;
      setCreators(list);
      setCompareIds((ids) => ids.filter((id) => list.some((c) => c.id === id && !c.hidden)));
      if (focus) {
        setCreatorQuery('');
        setPlatform('all');
        setHiddenList(!!list.find((c) => c.id === focus)?.hidden);
        setCurrent(focus);
        setTab('works');
        setReloadDetail((v) => v + 1);
      }
    } catch (e) {
      if (sequence.current === token) setListError(errorMessage(e));
    } finally {
      if (sequence.current === token) setLoadingList(false);
    }
  }, []);
  useEffect(() => {
    void load();
    return () => {
      sequence.current++;
    };
  }, [load]);
  const activeCount = creators.filter((c) => !c.hidden).length;
  const visibleCreators = creators.filter(
    (c) =>
      Boolean(c.hidden) === hiddenList &&
      (platform === 'all' || platform === c.platform) &&
      [c.name, c.bio, c.uid, c.profileUrl, ...(c.tags ?? [])]
        .join(' ')
        .toLowerCase()
        .includes(creatorQuery.trim().toLowerCase()),
  );
  const selectedId = visibleCreators.some((c) => c.id === currentId)
    ? currentId
    : (visibleCreators[0]?.id ?? null);
  const detail = loaded?.creator.id === selectedId ? loaded : null;
  useEffect(() => {
    setWorkQuery('');
    setHiddenWorks(false);
    setLimit(30);
    setTab('works');
  }, [selectedId]);
  useEffect(() => {
    setLimit(30);
  }, [workQuery, hiddenWorks, view]);
  const filterCreators = (next: string) => setPlatform(next);
  const focusCreator = async (creator: CreatorDto) => {
    setNotice(null);
    await load(creator.id);
  };
  const hide = async (id: string, hidden: boolean, workId?: string) => {
    if (busy) return;
    setBusy('hide');
    try {
      await unwrap(window.mediadesk.creators.setHidden({ id, hidden, workId }));
      if (workId) {
        setReloadDetail((n) => n + 1);
        setNotice({
          id,
          message: hidden
            ? '作品已隐藏，不再计入当前概览和新对比。可在「已隐藏作品」中恢复。'
            : '作品已恢复，已重新计入当前概览。',
        });
      } else {
        setCreators((list) => list.map((c) => (c.id === id ? { ...c, hidden } : c)));
        setCompareIds((ids) => ids.filter((x) => x !== id));
        toast.notify(
          hidden
            ? '博主已隐藏，可在「已隐藏」里恢复。历史报告和采集计划不变。'
            : '已恢复到跟踪名单。',
          'success',
        );
      }
    } catch (e) {
      toast.notify(errorMessage(e), 'error');
    } finally {
      setBusy(null);
    }
  };
  useEffect(() => {
    let current = true;
    setDetail((prev) => (prev?.creator.id === selectedId ? prev : null));
    setDetailError('');
    setLoadingDetail(selectedId !== null);
    if (selectedId !== null) {
      void unwrap(window.mediadesk.creators.detail(selectedId, metric))
        .then((next) => {
          if (current) setDetail(next);
        })
        .catch((error) => {
          if (current) setDetailError(errorMessage(error));
        })
        .finally(() => {
          if (current) setLoadingDetail(false);
        });
    }
    return () => {
      current = false;
    };
  }, [selectedId, metric, reloadDetail]);

  const addFromUrl = async (): Promise<void> => {
    if (busy || !urlInput.trim()) return;
    setFormError('');
    setBusy('url');
    try {
      const result = await unwrap(window.mediadesk.creators.addFromUrl(urlInput.trim()));
      setShowUrl(false);
      setUrlInput('');
      await focusCreator(result.creator);
      if (result.syncError)
        setNotice({
          id: result.creator.id,
          message: '博主已建档，作品未完成同步：' + result.syncError,
        });
      else toast.notify('已更新博主和作品。', 'success');
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const addManual = async (): Promise<void> => {
    if (busy || !manualName.trim()) return;
    if (
      manualFollowers.trim() &&
      (!/^\d+$/.test(manualFollowers.trim()) || !Number.isSafeInteger(Number(manualFollowers)))
    ) {
      toast.notify('粉丝数请填非负整数，未知可留空。', 'error');
      return;
    }
    setFormError('');
    setBusy('manual');
    try {
      const creator = await unwrap(
        window.mediadesk.creators.addManual({
          platform: manualPlatform,
          createOnly: true,
          name: manualName.trim(),
          ...(manualPlatform === 'douyin' && manualProfile.trim()
            ? { profileUrl: manualProfile.trim() }
            : {}),
          ...(manualFollowers.trim().length === 0 ? {} : { followers: Number(manualFollowers) }),
        }),
      );
      setShowManual(false);
      setManualName('');
      setManualProfile('');
      setManualFollowers('');
      await focusCreator(creator);
      toast.notify('已手动添加对标博主。', 'success');
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const syncWorks = async (): Promise<void> => {
    if (selectedId === null || busy) return;
    setBusy('sync');
    try {
      const result = await unwrap(window.mediadesk.creators.syncWorks(selectedId));
      setReloadDetail((n) => n + 1);
      setNotice({
        id: selectedId,
        message: '同步 ' + result.synced + ' 条作品，新增 ' + result.inserted + ' 条。',
      });
      await load();
    } catch (error) {
      setNotice({ id: selectedId, message: '同步未完成：' + errorMessage(error) });
      setReloadDetail((n) => n + 1);
    } finally {
      setBusy(null);
    }
  };

  const importWorks = async () => {
    if (!pending || busy) return;
    setBusy('import');
    setImportError('');
    try {
      const { id, name, file } = pending;
      const text = (await file.text()).replace(/^\uFEFF/, '');
      if (!text.trim()) throw new Error('CSV 为空，请重新选择。');
      if (text.includes('�')) throw new Error('CSV 文字可能乱码，请另存为 UTF-8 后重试。');
      const result = await unwrap(window.mediadesk.creators.importWorksCsv({ id, text }));
      const message =
        name +
        ' · 新增 ' +
        result.inserted +
        ' 条，跳过重复 ' +
        result.skipped +
        ' 条，失败 ' +
        result.failed +
        ' 条。 ' +
        result.issues.join('；');
      if (!result.inserted && result.failed) {
        setImportError(message);
        return;
      }
      setPending(null);
      setNotice({ id, message });
      setWorkQuery('');
      setHiddenWorks(false);
      setTab('works');
      setReloadDetail((n) => n + 1);
    } catch (e) {
      setImportError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const toggleCompare = (creatorID: string): void => {
    setCompareIds((prev) =>
      prev.includes(creatorID)
        ? prev.filter((id) => id !== creatorID)
        : prev.length < 5
          ? [...prev, creatorID]
          : prev,
    );
  };

  const overview = detail?.overview.metric === metric ? detail.overview : null;
  const allWorks = detail?.works ?? [];
  const works = allWorks.filter((w) => !w.hidden);
  const filtered = allWorks.filter(
    (work) =>
      Boolean(work.hidden) === hiddenWorks &&
      [work.title, work.url, work.platformItemId, work.transcript]
        .join(' ')
        .toLowerCase()
        .includes(workQuery.trim().toLowerCase()),
  );
  const ranked = filtered
    .filter((work) => work[metric] != null)
    .sort((a, b) => (b[metric] ?? 0) - (a[metric] ?? 0))
    .slice(0, 5);
  const maxBar = works.reduce((max, work) => Math.max(max, work[metric] ?? 0), 1);
  return (
    <div
      data-testid="page-creators"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      {collect && (
        <CollectionDialog
          {...collect}
          benchmark={true}
          onClose={() => setCollect(null)}
          onSaved={() => {
            setReloadDetail((x) => x + 1);
            void load();
          }}
        />
      )}
      <PageHeader
        title="跟踪对标博主"
        subtitle="添加博主并导入作品，按播放、点赞等指标比较 2 至 5 位博主。"
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={!!busy}
              onClick={() => {
                setManualPlatform(platform === 'all' ? 'douyin' : platform);
                setFormError('');
                setShowManual(true);
              }}
            >
              手动添加
            </Button>
            <Button
              variant="secondary"
              size="sm"
              data-testid="creators-compare"
              disabled={!!busy || !!listError || compareIds.length < 2}
              onClick={() => setComparison([...compareIds])}
            >
              横向对比（{compareIds.length}/5）
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setComparison([])}>
              历史报告
            </Button>
            <Button
              variant="primary"
              size="sm"
              data-testid="creators-add-url"
              disabled={!!busy}
              onClick={() => {
                setFormError('');
                setShowUrl(true);
              }}
            >
              主页链接解析
            </Button>
          </>
        }
      />
      <div
        className="page-canvas"
        style={{ display: 'flex', minHeight: 0, padding: '4px 24px 24px' }}
      >
        <aside className="creator-list">
          <input
            type="search"
            className="input"
            aria-label="搜索博主"
            placeholder="搜索名称、简介或主页"
            value={creatorQuery}
            onChange={(e) => setCreatorQuery(e.target.value)}
          />
          <div className="creator-filters">
            <button
              className={'chip' + (!hiddenList ? ' is-on' : '')}
              aria-pressed={!hiddenList}
              onClick={() => setHiddenList(false)}
            >
              跟踪中 {activeCount}
            </button>
            <button
              className={'chip' + (hiddenList ? ' is-on' : '')}
              aria-pressed={hiddenList}
              onClick={() => setHiddenList(true)}
            >
              已隐藏 {creators.length - activeCount}
            </button>
          </div>
          <div className="discover-tabs" style={{ padding: '6px 0 10px' }}>
            <button
              type="button"
              className={`chip${platform === 'all' ? ' is-on' : ''}`}
              aria-pressed={platform === 'all'}
              onClick={() => filterCreators('all')}
            >
              全部
            </button>
            {PLATFORMS.map((p) => (
              <button
                key={p}
                type="button"
                className={`chip${platform === p ? ' is-on' : ''}`}
                aria-pressed={platform === p}
                onClick={() => filterCreators(p)}
              >
                {CHANNEL_PLATFORM_LABELS[p] ?? p}
              </button>
            ))}
          </div>
          {compareIds.length > 0 && (
            <div className="workflow-note">
              已选 {compareIds.length}/5 ·{' '}
              {compareIds.map((id) => creators.find((c) => c.id === id)?.name).join('、')}
              <Button size="sm" variant="ghost" onClick={() => setCompareIds([])}>
                清空对比
              </Button>
            </div>
          )}
          {listError ? (
            <div role="alert">
              {listError}
              <Button onClick={() => void load()}>重试名单</Button>
            </div>
          ) : loadingList && creators.length === 0 ? (
            <div role="status">正在读取名单…</div>
          ) : visibleCreators.length === 0 ? (
            <div className="text-xs muted">
              {creatorQuery || platform !== 'all' ? (
                <>
                  未找到匹配的博主。
                  <Button
                    onClick={() => {
                      setCreatorQuery('');
                      setPlatform('all');
                    }}
                  >
                    重置名单筛选
                  </Button>
                </>
              ) : hiddenList ? (
                '没有隐藏的博主。'
              ) : (
                '还没有跟踪博主。'
              )}
            </div>
          ) : (
            visibleCreators.map((creator) => (
              <div className="creator-choice" key={creator.id}>
                <input
                  type="checkbox"
                  aria-label={`勾选 ${creator.name} 参与横向对比`}
                  checked={compareIds.includes(creator.id)}
                  disabled={
                    !!creator.hidden ||
                    !!busy ||
                    (!compareIds.includes(creator.id) && compareIds.length >= 5)
                  }
                  onChange={() => toggleCompare(creator.id)}
                />
                <button
                  type="button"
                  className={`creator-item${creator.id === selectedId ? ' is-active' : ''}`}
                  aria-pressed={creator.id === selectedId}
                  disabled={!!busy}
                  onClick={() => setCurrent(creator.id)}
                >
                  <span className="creator-avatar">{creator.name.slice(0, 1)}</span>
                  <span className="creator-item-main">
                    <span className="creator-name">{creator.name}</span>
                    <span className="creator-meta">
                      {CHANNEL_PLATFORM_LABELS[creator.platform] ?? creator.platform} · 粉丝{' '}
                      {num(creator.followers)}
                    </span>
                  </span>
                </button>
              </div>
            ))
          )}
        </aside>
        <section className="creator-detail">
          {listError ? (
            <div className="workflow-note">名单读取失败，请先重试。</div>
          ) : loadingDetail && !detail ? (
            <div className="workflow-note" role="status">
              加载博主作品中…
            </div>
          ) : detailError ? (
            <EmptyState
              icon="users"
              title="读取博主失败"
              description={detailError}
              action={<Button onClick={() => setReloadDetail((n) => n + 1)}>重新读取</Button>}
            />
          ) : detail === null ? (
            <EmptyState
              icon="users"
              title="选择或添加对标博主"
              description="支持 B 站/YouTube 主页链接解析与手动录入；作品可用 CSV 导入，缺失指标显示 —。"
            />
          ) : (
            <>
              <div className="creator-head-card">
                <div className="creator-avatar is-large">{detail.creator.name.slice(0, 1)}</div>
                <div className="creator-head-main">
                  <div className="creator-name is-large">{detail.creator.name}</div>
                  <div className="creator-meta">
                    {CHANNEL_PLATFORM_LABELS[detail.creator.platform] ?? detail.creator.platform} ·
                    粉丝 {num(detail.creator.followers)} · 总赞 {num(detail.creator.totalLikes)} ·
                    平台作品 {num(detail.creator.totalWorks)} · 本地可见 {works.length} 条
                  </div>
                  <div className="text-xs muted">
                    隐藏只影响对标名单与新对比，不删除作品或改变采集计划。
                  </div>
                  {detail.creator.bio.length > 0 ? (
                    <div className="text-xs muted">{detail.creator.bio}</div>
                  ) : null}
                </div>
                <div className="row">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!!busy}
                    onClick={() => void hide(detail.creator.id, !detail.creator.hidden)}
                  >
                    {detail.creator.hidden ? '恢复跟踪' : '隐藏博主'}
                  </Button>
                  {!detail.creator.hidden && (
                    <>
                      {detail.creator.platform === 'douyin' && (
                        <Button
                          size="sm"
                          disabled={!!busy}
                          onClick={() =>
                            setCollect({ id: detail.creator.id, name: detail.creator.name })
                          }
                        >
                          采集主页作品
                        </Button>
                      )}
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={!!busy}
                        onClick={() => void syncWorks()}
                      >
                        {busy === 'sync' ? '同步中…' : '同步作品'}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busy !== null}
                        onClick={() => importInput.current?.click()}
                      >
                        {busy === 'import' ? '导入中…' : '导入作品 CSV'}
                      </Button>
                      <input
                        ref={importInput}
                        type="file"
                        accept=".csv,text/csv"
                        hidden
                        data-testid="creator-works-file"
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = '';
                          if (file) {
                            setImportError('');
                            setPending({ id: detail.creator.id, name: detail.creator.name, file });
                          }
                        }}
                      />{' '}
                    </>
                  )}
                  <Button
                    disabled={!!busy}
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      void (async () => {
                        try {
                          if (
                            !window.confirm(
                              `删除「${detail.creator.name}」及其跟踪记录？此操作无法撤销。`,
                            )
                          )
                            return;
                          setBusy('delete');
                          await unwrap(window.mediadesk.creators.delete(detail.creator.id));
                          setPlatform('all');
                          await load();
                          toast.notify('已移除跟踪博主。', 'success');
                        } catch (error) {
                          toast.notify(errorMessage(error), 'error');
                        } finally {
                          setBusy(null);
                        }
                      })();
                    }}
                  >
                    删除
                  </Button>
                </div>
              </div>
              {notice?.id === selectedId && (
                <div className="workflow-note" role="status">
                  {notice.message}
                  <Button variant="ghost" size="sm" onClick={() => setNotice(null)}>
                    收起提示
                  </Button>
                </div>
              )}
              <div className="discover-tabs creator-controls">
                <button
                  className={'chip' + (tab === 'works' ? ' is-on' : '')}
                  aria-pressed={tab === 'works'}
                  onClick={() => setTab('works')}
                >
                  作品集合
                </button>
                <button
                  className={'chip' + (tab === 'overview' ? ' is-on' : '')}
                  aria-pressed={tab === 'overview'}
                  onClick={() => setTab('overview')}
                >
                  数据概览
                </button>
                <div className="spacer" />
                <select
                  className="select"
                  aria-label="作品对比指标"
                  value={metric}
                  onChange={(e) => setMetric(e.target.value as Metric)}
                >
                  {Object.entries(metrics).map(([value, name]) => (
                    <option key={value} value={value}>
                      {name}
                    </option>
                  ))}
                </select>
                {tab === 'works' && (
                  <div className="view-toggle">
                    <button
                      className={view === 'cards' ? 'is-active' : ''}
                      aria-pressed={view === 'cards'}
                      onClick={() => setView('cards')}
                    >
                      卡片
                    </button>
                    <button
                      className={view === 'table' ? 'is-active' : ''}
                      aria-pressed={view === 'table'}
                      onClick={() => setView('table')}
                    >
                      表格
                    </button>
                  </div>
                )}
              </div>
              {tab === 'works' ? (
                allWorks.length === 0 ? (
                  <EmptyState
                    icon="film"
                    title="暂无作品"
                    description="可导入带标题的 UTF-8 CSV。缺失指标不会计作 0。"
                  />
                ) : (
                  <>
                    <div className="creator-filters">
                      <input
                        className="input"
                        type="search"
                        aria-label="搜索作品"
                        placeholder="搜标题、作品 ID 或逐字稿"
                        value={workQuery}
                        onChange={(e) => setWorkQuery(e.target.value)}
                      />
                      <button
                        className={'chip' + (!hiddenWorks ? ' is-on' : '')}
                        aria-pressed={!hiddenWorks}
                        onClick={() => setHiddenWorks(false)}
                      >
                        跟踪作品 {works.length}
                      </button>
                      <button
                        className={'chip' + (hiddenWorks ? ' is-on' : '')}
                        aria-pressed={hiddenWorks}
                        onClick={() => setHiddenWorks(true)}
                      >
                        已隐藏作品 {allWorks.length - works.length}
                      </button>
                    </div>
                    {filtered.length === 0 ? (
                      <div className="workflow-note" role="status">
                        {workQuery
                          ? '找不到匹配的作品。'
                          : hiddenWorks
                            ? '没有隐藏的作品。'
                            : '没有可见作品。'}
                        {workQuery ? (
                          <Button size="sm" onClick={() => setWorkQuery('')}>
                            重置作品搜索
                          </Button>
                        ) : (
                          <Button size="sm" onClick={() => setHiddenWorks(!hiddenWorks)}>
                            {hiddenWorks ? '查看跟踪作品' : '查看已隐藏作品'}
                          </Button>
                        )}
                      </div>
                    ) : (
                      <>
                        {view === 'cards' && !hiddenWorks && (
                          <>
                            <div className="section-title">
                              {metrics[metric]} TOP 5 · 仅统计{workQuery ? '搜索结果中' : ''}
                              有数据的作品
                            </div>
                            <div className="creator-top5">
                              {ranked.map((work, i) => (
                                <div key={work.id} className="creator-work-card">
                                  <span className="text-xs muted">
                                    #{i + 1} · {metrics[metric]}
                                  </span>
                                  <div className="creator-rank">{num(work[metric])}</div>
                                  <div className="material-title" title={work.title}>
                                    {work.title}
                                  </div>
                                </div>
                              ))}
                            </div>
                            {!ranked.length && (
                              <p className="text-xs muted">
                                暂无{metrics[metric]}数据，试试其他指标。
                              </p>
                            )}
                          </>
                        )}
                        <div className="section-title">
                          {workQuery ? '筛选结果' : hiddenWorks ? '已隐藏作品' : '全部作品'} ·{' '}
                          {filtered.length}
                        </div>
                        <div
                          className="creator-table"
                          role="region"
                          aria-label="作品明细"
                          tabIndex={0}
                        >
                          <table className="cue-table">
                            <thead>
                              <tr>
                                <th>作品 / 发布时间</th>
                                <th>播放</th>
                                <th>点赞</th>
                                <th>收藏</th>
                                <th>评论</th>
                                <th>管理</th>
                              </tr>
                            </thead>
                            <tbody>
                              {filtered.slice(0, limit).map((work) => (
                                <tr key={work.id} className="creator-record">
                                  <td>
                                    {work.transcript || work.url || work.platformItemId ? (
                                      <details>
                                        <summary>{work.title}</summary>
                                        <div className="text-xs muted">
                                          {work.platformItemId} {work.url}
                                        </div>
                                        <div className="text-sm">{work.transcript}</div>
                                      </details>
                                    ) : (
                                      work.title
                                    )}
                                    <span className="text-xs muted">
                                      {work.publishedAt
                                        ? formatDateTime(work.publishedAt)
                                        : '发布时间未知'}
                                    </span>
                                  </td>
                                  <td>{num(work.views)}</td>
                                  <td>{num(work.likes)}</td>
                                  <td>{num(work.collects)}</td>
                                  <td>{num(work.comments)}</td>
                                  <td>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      disabled={busy !== null || loadingDetail}
                                      aria-label={
                                        (hiddenWorks ? '恢复作品 ' : '隐藏作品 ') + work.title
                                      }
                                      onClick={() =>
                                        void hide(detail.creator.id, !hiddenWorks, work.id)
                                      }
                                    >
                                      {hiddenWorks ? '恢复' : '隐藏'}
                                    </Button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        {filtered.length > limit && (
                          <Button size="sm" onClick={() => setLimit((n) => n + 30)}>
                            显示更多作品（剩 {filtered.length - limit}）
                          </Button>
                        )}
                      </>
                    )}
                  </>
                )
              ) : overview === null ? (
                <div className="text-xs muted">{loadingDetail ? '更新指标中…' : '暂无数据'}</div>
              ) : (
                <>
                  <div className="kpi-grid">
                    <div className="kpi-card">
                      <span className="kpi-label">近 30 天发片</span>
                      <span className="kpi-value">{num(overview.last30Count)}</span>
                    </div>
                    <div className="kpi-card">
                      <span className="kpi-label">中位数</span>
                      <span className="kpi-value">{num(overview.median)}</span>
                    </div>
                    <div className="kpi-card">
                      <span className="kpi-label">2× 爆款阈值</span>
                      <span className="kpi-value">{num(overview.hitThreshold)}</span>
                    </div>
                    <div className="kpi-card">
                      <span className="kpi-label">爆款 / 评赞比</span>
                      <span className="kpi-value">
                        {overview.hitThreshold == null ? '—' : overview.hitCount} /{' '}
                        {overview.commentLikeRatio === null ? '—' : `${overview.commentLikeRatio}%`}
                      </span>
                    </div>
                  </div>
                  <div className="section-title">
                    作品{metrics[metric]} · 有效样本 {overview.sampleSize} · 不含隐藏作品
                  </div>
                  <div className="bar-chart">
                    {works.map((work) => {
                      const value = work[metric];
                      const hit =
                        value != null &&
                        overview.hitThreshold !== null &&
                        value >= overview.hitThreshold;
                      return (
                        <div key={work.id} className="bar-row">
                          <span className="bar-label">{work.title.slice(0, 22)}</span>
                          <span
                            className={`bar-fill${hit ? ' is-hit' : ''}`}
                            style={{ width: `${((value ?? 0) / maxBar) * 100}%` }}
                          />
                          <span className="bar-value tabular-nums">
                            {hit ? '爆款 ' : ''}
                            {num(value)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  {overview.hits.length > 0 ? (
                    <>
                      <div className="section-title">爆款清单</div>
                      {overview.hits.map((hit) => (
                        <div key={hit.workId} className="activity-row is-static">
                          <span className="activity-title">{hit.title}</span>
                          <span className="badge is-success">
                            {hit.ratio === null ? '' : `${hit.ratio}×`} · {num(hit.value)}
                          </span>
                        </div>
                      ))}
                    </>
                  ) : null}
                </>
              )}
            </>
          )}
        </section>
      </div>

      {showUrl ? (
        <Modal
          title="主页链接解析"
          onClose={() => {
            if (!busy) {
              setShowUrl(false);
              setUrlInput('');
            }
          }}
          footer={
            <>
              <Button
                variant="ghost"
                disabled={!!busy}
                onClick={() => {
                  setShowUrl(false);
                  setUrlInput('');
                }}
              >
                取消
              </Button>
              <Button
                variant="primary"
                disabled={!urlInput.trim() || !!busy}
                onClick={() => void addFromUrl()}
              >
                {busy === 'url' ? '解析中…' : '解析并添加'}
              </Button>
            </>
          }
        >
          <div className="field">
            <label className="field-label">B 站 / YouTube 主页链接（或分享口令）</label>
            <input
              className="input"
              disabled={!!busy}
              aria-label="博主个人主页链接"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://space.bilibili.com/..."
            />
          </div>
          <div className="field-hint">
            会请求对应平台，并尝试同步作品。抖音和小红书可能需要服务配置，也可手动添加后导入 CSV。
            {formError && <p role="alert">{formError}</p>}
          </div>
        </Modal>
      ) : null}

      {showManual ? (
        <Modal
          title="手动添加对标博主"
          onClose={() => {
            if (!busy) {
              setShowManual(false);
              setManualName('');
              setManualFollowers('');
              setManualProfile('');
            }
          }}
          footer={
            <>
              <Button
                variant="ghost"
                disabled={!!busy}
                onClick={() => {
                  setShowManual(false);
                  setManualName('');
                  setManualFollowers('');
                  setManualProfile('');
                }}
              >
                取消
              </Button>
              <Button
                variant="primary"
                disabled={!manualName.trim() || busy !== null}
                onClick={() => void addManual()}
              >
                添加
              </Button>
            </>
          }
        >
          {formError && <p role="alert">{formError}</p>}
          <fieldset className="creator-manual" disabled={!!busy}>
            <div className="form-grid">
              <div className="field">
                <label className="field-label">平台</label>
                <select
                  className="select"
                  aria-label="博主平台"
                  value={manualPlatform}
                  onChange={(e) => setManualPlatform(e.target.value)}
                >
                  {PLATFORMS.map((p) => (
                    <option key={p} value={p}>
                      {CHANNEL_PLATFORM_LABELS[p]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label className="field-label">名称</label>
                <input
                  className="input"
                  required
                  aria-label="博主名称"
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                />
              </div>
            </div>
            <div className="field">
              {manualPlatform === 'douyin' && (
                <label className="field-label">
                  公开主页链接（采集作品时使用）
                  <input
                    className="input"
                    value={manualProfile}
                    onChange={(e) => setManualProfile(e.target.value)}
                    placeholder="https://www.douyin.com/user/…"
                  />
                </label>
              )}
              <label className="field-label">粉丝（可选，未知留空 → —）</label>
              <input
                className="input"
                aria-label="粉丝数量"
                value={manualFollowers}
                onChange={(e) => setManualFollowers(e.target.value)}
              />
            </div>
          </fieldset>
        </Modal>
      ) : null}

      {pending && (
        <Modal
          title="导入作品 CSV"
          onClose={() => {
            if (!busy) setPending(null);
          }}
          footer={
            <>
              <Button variant="ghost" disabled={!!busy} onClick={() => setPending(null)}>
                取消
              </Button>
              <Button variant="primary" disabled={!!busy} onClick={() => void importWorks()}>
                {busy ? '正在导入…' : '确认导入'}
              </Button>
            </>
          }
        >
          <p>
            将「{pending.file.name}」导入 <b>{pending.name}</b>。
          </p>
          <p className="text-sm muted">
            UTF-8 编码，必填「标题」，可选作品
            ID、链接、播放、点赞、评论、收藏、发布时间和逐字稿。相同作品 ID
            或链接跳过，不覆盖原数值；没有来源标识时只跳过完全相同的记录。
          </p>
          {importError && <p role="alert">{importError}</p>}
        </Modal>
      )}
      {comparison && <CreatorComparison ids={comparison} onClose={() => setComparison(null)} />}
    </div>
  );
}
