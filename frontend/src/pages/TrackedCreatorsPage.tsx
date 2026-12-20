import { useDesk } from '../features/editorial/shared';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CollectionDialog } from '../components/CollectionDialog';
import { CreatorComparison } from '../components/CreatorComparison';
import { Icon } from '../components/Icons';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';
import type { CreatorDetailDto, CreatorDto, WorkflowNodeDto } from '../shared/types';
import { CHANNEL_PLATFORM_LABELS } from '../shared/types';
import { useApp } from '../state/AppContext';
import '../styles/creators.css';
import '../styles/workflows.css';
import { TrackedCreatorDetails } from '../features/library/TrackedCreatorDetails';
import { BarList } from '../components/charts/BarList';
import '../styles/dashboard-kit.css';

function num(value: number | null): string {
  return value === null ? '—' : value.toLocaleString('zh-CN');
}

const metrics = { views: '播放', likes: '点赞', collects: '收藏', comments: '评论' };
export type Metric = keyof typeof metrics;

export function TrackedCreatorsPage(): ReactNode {
  const { openRadarReference } = useApp();
  const [guide, setGuide] = useState<WorkflowNodeDto[]>([]);
  useEffect(() => {
    let live = true;
    void unwrap(window.mediadesk.workflow.get())
      .then((d) => {
        if (!live) return;
        const want = ['source', 'sync', 'transcript', 'deconstruct'];
        setGuide(d.nodes.filter((n) => want.includes(n.id)));
      })
      .catch(() => {
        if (live) setGuide([]);
      });
    return () => {
      live = false;
    };
  }, []);
  const activeCreatorPage = useRef(false);
  useEffect(() => {
    activeCreatorPage.current = true;
    return () => { activeCreatorPage.current = false; };
  }, []);

  const toast = useToast();
  const importInput = useRef<HTMLInputElement>(null);
  const [reloadDetail, setReloadDetail] = useState(0);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [collect, setCollect] = useState<{ id: string; name: string } | null>(null);
  const [creators, setCreators] = useState<CreatorDto[]>([]);
  const [platform, setPlatform] = useState('all');
  const [supportedPlatforms, setSupportedPlatforms] = useState<string[]>([]);
  const [capabilityError, setCapabilityError] = useState('');
  const [showDetail, setShowDetail] = useState(false);
  const [currentId, setCurrent] = useState<string | null>(null);
  const [loaded, setDetail] = useState<CreatorDetailDto | null>(null);
  const [tab, setTab] = useState<'works' | 'overview'>('works');
  const [view, setView] = useState<'cards' | 'table'>('cards');
  const [metric, setMetric] = useState<Metric>('views');
  const [busy, setBusy] = useState<string | null>(null);
  const [showManual, setShowManual] = useState(false);
  const [manualProfile, setManualProfile] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualPlatform, setManualPlatform] = useState('douyin');
  const [manualFollowers, setManualFollowers] = useState('');
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [comparison, setComparison] = useState<string[] | null>(null);
  const [listError, setListError] = useState('');
  const [loadingList, setLoadingList] = useState(true);
  const { t, reload:refreshResearch } = useDesk();
  const [scopeId, setScopeId] = useState('');
  const scoped = Boolean(scopeId && scopeId === t?.profile.id);
  const inScope = (c: (typeof creators)[number]) =>
    t?.profile.accounts.includes('creator:' + c.id) && t.profile.platforms.includes(c.platform);
  const [creatorQuery, setCreatorQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [starredOnly, setStarredOnly] = useState(false);
  const [categories, setCategories] = useState<string[]>([]);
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
      const [capabilities, result] = await Promise.allSettled([
        unwrap(window.mediadesk.creators.capabilities()),
        unwrap(window.mediadesk.creators.list({
          ...(categoryFilter ? { category: categoryFilter } : {}),
          ...(starredOnly ? { starredOnly: true } : {}),
        })),
      ]);
      if (sequence.current !== token) return;
      setSupportedPlatforms(capabilities.status === 'fulfilled' ? capabilities.value : []);
      setCapabilityError(capabilities.status === 'rejected' ? '无法确认当前可添加的平台。' : '');
      if (result.status === 'rejected') throw result.reason;
      const list = result.value;
      setCreators(list);
      void refreshResearch();
      setCategories((prev) => [...new Set([...prev, ...list.map((c) => c.category).filter(Boolean)])]);
      setCompareIds((ids) => ids.filter((id) => list.some((c) => c.id === id && !c.hidden)));
      if (focus) {
        setCreatorQuery('');
        setPlatform('all');
        setHiddenList(!!list.find((c) => c.id === focus)?.hidden);
        setCurrent(focus);
        setShowDetail(true);
        setTab('works');
        setReloadDetail((v) => v + 1);
      }
    } catch (e) {
      if (sequence.current === token) setListError(errorMessage(e));
    } finally {
      if (sequence.current === token) setLoadingList(false);
    }
  }, [categoryFilter, starredOnly, refreshResearch]);
  useEffect(() => {
    void load();
    return () => {
      sequence.current++;
    };
  }, [load]);
  const activeCount = creators.filter((c) => !c.hidden).length;
  const filterPlatforms = [...new Set([...supportedPlatforms, ...creators.map((c) => c.platform)])];
  const visibleCreators = creators.filter(
    (c) =>
      Boolean(c.hidden) === hiddenList && (!scoped || inScope(c)) &&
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
        setShowDetail(false);
        setCreators((list) => list.map((c) => (c.id === id ? { ...c, hidden } : c)));
        setCompareIds((ids) => ids.filter((x) => x !== id));
        toast.notify(
          hidden
            ? '博主已隐藏并停止采集，历史报告保留。可在「已隐藏」里恢复。'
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
  const saveMeta = async (id: string, patch: { category?: string; starred?: boolean; profileUrl?: string }): Promise<void> => {
    if (busy) return;
    setBusy('meta');
    try {
      const updated = await unwrap(window.mediadesk.creators.setMeta({ id, ...patch }));
      setCreators((list) =>
        list.map((c) =>
          c.id === id
            ? { ...c, category: updated.category, starred: updated.starred, profileUrl: updated.profileUrl }
            : c,
        ),
      );
      setDetail((prev) =>
        prev && prev.creator.id === id
          ? {
              ...prev,
              creator: {
                ...prev.creator,
                category: updated.category,
                starred: updated.starred,
                profileUrl: updated.profileUrl,
              },
            }
          : prev,
      );
      if (updated.category) {
        setCategories((prev) => [...new Set([...prev, updated.category])]);
      }
      if (patch.profileUrl !== undefined) {
        setReloadDetail((v) => v + 1);
        toast.notify('主页链接已保存，现在可以点「同步作品」抓取作品。', 'success');
      } else if (patch.starred !== undefined) {
        toast.notify(patch.starred ? '已加星标，名单优先展示。' : '已取消星标。', 'success');
      } else {
        toast.notify('分类已保存。', 'success');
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

  const addManual = async (): Promise<void> => {
    if (busy || !manualName.trim() || !supportedPlatforms.includes(manualPlatform)) return;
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
          ...(manualProfile.trim()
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
      if (creator.platform === 'douyin' && (creator.profileUrl ?? '').trim() !== '') {
        toast.notify('已添加对标博主，正在自动抓取主页作品…', 'success');
        setBusy('sync');
        try {
          const result = await unwrap(window.mediadesk.creators.syncWorks(creator.id));
          setReloadDetail((v) => v + 1);
          setNotice({
            id: creator.id,
            message: '同步 ' + result.synced + ' 条作品，新增 ' + result.inserted + ' 条。' + (result.source === 'douyin-dl' ? '（douyin-dl）' : ''),
          });
          await load();
        } catch (error) {
          setNotice({
            id: creator.id,
            message: '自动抓取未完成：' + errorMessage(error) + '；可在右侧点「同步作品」重试，或导入作品 CSV。',
          });
          setReloadDetail((v) => v + 1);
        } finally {
          setBusy(null);
        }
      } else {
        toast.notify('已手动添加对标博主。', 'success');
      }
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const syncWorks = async (): Promise<void> => {
    if (selectedId === null || busy || detail?.workAccess !== 'sync') return;
    setBusy('sync');
    try {
      const result = await unwrap(window.mediadesk.creators.syncWorks(selectedId));
      setReloadDetail((n) => n + 1);
      setNotice({
        id: selectedId,
        message: '同步 ' + result.synced + ' 条作品，新增 ' + result.inserted + ' 条。' + (result.source === 'douyin-dl' ? '（douyin-dl）' : ''),
      });
      await load();
    } catch (error) {
      setNotice({ id: selectedId, message: '同步未完成：' + errorMessage(error) });
      setReloadDetail((n) => n + 1);
    } finally {
      setBusy(null);
    }
  };

  const openWork = async (id: string): Promise<void> => {
    if (busy) return;
    setBusy('open-work');
    try {
      const ref = await unwrap(window.mediadesk.topics.useTodayPick({ kind: 'work', id, toPool: false }));
      if (activeCreatorPage.current) openRadarReference(ref.referenceId);
    } catch (error) {
      if (activeCreatorPage.current) toast.notify(errorMessage(error), 'error');
    } finally {
      if (activeCreatorPage.current) setBusy(null);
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
      data-detail={showDetail && !!selectedId}
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      {collect && (
        <CollectionDialog
          {...collect}
          benchmark={true}
          onClose={() => setCollect(null)}
        />
      )}
      <PageHeader
        title="对标账号"
        actions={
          <>
            <Button
              variant="primary"
              size="sm"
              disabled={!!busy || supportedPlatforms.length === 0}
              onClick={() => {
                setManualPlatform(supportedPlatforms.includes(platform) ? platform : supportedPlatforms[0]);
                setFormError('');
                setShowManual(true);
              }}
            >
              添加对标博主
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
          </>
        }
      />
      <div
        className="page-canvas"
        style={{ display: 'flex', minHeight: 0, padding: '4px 24px 24px' }}
      >
        <aside className="creator-list">
          <details className="workflow-note creator-guide">
            <summary>怎么抓取对标博主？</summary>
            <ol className="creator-guide-steps">
              {guide.map((n) => (
                <li key={n.id}>
                  <b>{n.label}</b>
                  <span>{n.note}</span>
                </li>
              ))}
            </ol>
          </details>
          {capabilityError && <div className="workflow-note" role="status">
            {capabilityError}
            <Button size="sm" onClick={() => void load()}>重试平台</Button>
          </div>}
          {t && <div className="creator-range" role="group" aria-label="对标范围">
            <button aria-pressed={!scoped} onClick={() => setScopeId('')}>全部账号</button>
            <button aria-pressed={scoped} onClick={() => setScopeId(t.profile.id)}>本赛道</button>
          </div>}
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
          <div className="creator-filters creator-meta-filters">
            <button
              className={'chip' + (starredOnly ? ' is-on' : '')}
              aria-pressed={starredOnly}
              onClick={() => setStarredOnly((v) => !v)}
            >
              仅看星标
            </button>
            <select
              className="select"
              aria-label="按分类筛选"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            >
              <option value="">全部分类</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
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
            {filterPlatforms.map((p) => (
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
          {!hiddenList && activeCount > 0 && (
            <details className="creator-rank-panel">
              <summary>粉丝对比 · Top 5</summary>
              <BarList
                ariaLabel="达人粉丝对比"
                unit=" 粉"
                emptyText="还没有带粉丝数据的达人。"
                items={[...creators]
                  .filter((creator) => !creator.hidden)
                  .sort((a, b) => (b.followers ?? -1) - (a.followers ?? -1))
                  .slice(0, 5)
                  .map((creator) => ({
                    key: creator.id,
                    label: (creator.starred ? '★ ' : '') + creator.name,
                    value: creator.followers ?? null,
                    onClick: () => { setCurrent(creator.id); setShowDetail(true); },
                  }))}
              />
            </details>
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
              {scoped || creatorQuery || platform !== 'all' || categoryFilter || starredOnly ? (
                <>
                  未找到匹配的博主。
                  <Button
                    onClick={() => {
                      setScopeId('');
                      setCreatorQuery('');
                      setPlatform('all');
                      setCategoryFilter('');
                      setStarredOnly(false);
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
                  onClick={() => { setCurrent(creator.id); setShowDetail(true); }}
                >
                  <span className="creator-avatar">{creator.name.slice(0, 1)}</span>
                  <span className="creator-item-main">
                    <span className="creator-name">{creator.name}</span>
                    <span className="creator-meta">
                      {CHANNEL_PLATFORM_LABELS[creator.platform] ?? creator.platform} · 粉丝{' '}
                      {num(creator.followers)}
                      {creator.category ? ` · ${creator.category}` : ''}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  className={'creator-star' + (creator.starred ? ' is-on' : '')}
                  aria-pressed={creator.starred}
                  aria-label={(creator.starred ? '取消星标 ' : '加星标 ') + creator.name}
                  disabled={!!busy}
                  onClick={() => void saveMeta(creator.id, { starred: !creator.starred })}
                >
                  <Icon name="star" size={14} />
                </button>
              </div>
            ))
          )}
        </aside>
        <Button className="creator-back" size="sm" onClick={() => setShowDetail(false)}>
          返回账号列表
        </Button>
        <TrackedCreatorDetails model={{ listError, loadingDetail, detail, detailError, setReloadDetail, num, works, busy, hide, saveMeta, setCollect, syncWorks, importInput, setImportError, setPending, setBusy, setPlatform, load, toast, notice, selectedId, setNotice, tab, setTab, metric, setMetric, metrics, view, setView, allWorks, workQuery, setWorkQuery, hiddenWorks, setHiddenWorks, filtered, ranked, limit, hiddenList, openWork, setLimit, overview, maxBar }} />
      </div>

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
                disabled={
                  !manualName.trim() ||
                  busy !== null ||
                  (manualPlatform === 'douyin' &&
                    !/^https:\/\/www\.douyin\.com\/user\/[\w-]+\/?(\?[^#]*)?$/.test(manualProfile.trim()))
                }
                onClick={() => void addManual()}
              >
                添加
              </Button>
            </>
          }
        >
          <p className="field-hint">
            抖音：填完整主页链接（https://www.douyin.com/user/…），添加后会自动抓取主页作品（在系统页「抖音采集工具」登录过 douyin-dl 时优先走 douyin-dl，否则需本机 Chrome 已登录抖音）；不填链接或其它平台请导入作品 CSV。
          </p>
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
                  {supportedPlatforms.map((p) => (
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
              <label className="field-label">
                公开主页链接（可选）
                <input
                  className="input"
                  value={manualProfile}
                  onChange={(e) => setManualProfile(e.target.value)}
                  placeholder={manualPlatform === 'douyin' ? 'https://www.douyin.com/user/…' : 'https://…'}
                />
              </label>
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
