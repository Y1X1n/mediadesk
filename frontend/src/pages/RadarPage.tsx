import '../styles/workflows.css';
import '../styles/radar-journey.css';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AngleDto,
  ImportStatsDto,
  DeconstructResultDto,
  DeepseekSearchItemDto,
  DeepseekToolsInfoDto,
  ReferenceDto,
  ReferenceSourceDto,
  PlaybookVerdictDto,
} from '../shared/types';
import { formatDateTime } from '../shared/types';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { useMaterialFiles } from '../components/MaterialFiles';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { Icon } from '../components/Icons';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap, PAGE_SIZE, appendDedup, pctText } from '../lib/api';

const SOURCE_LABELS: Record<ReferenceSourceDto, string> = {
  manual: '手动',
  csv: 'CSV',
  json: 'JSON',
  deepseek_search: '联网搜索',
  url_fetch: '网页抓取',
  research: '资料搜索',
};

function metric(value: number | null): string {
  return value === null ? '未知' : value.toLocaleString('zh-CN');
}

interface AngleDraft {
  referenceId: string;
  revision?: string;
  id: string | null;
  statement: string;
  audience: string;
  locatorText: string;
  limitations: string;
  notes: string;
}

interface ProjectPreview {
  angle: AngleDto;
  referenceId: string;
  title: string;
  includeOpening: boolean;
  opening: string;
}

const EMPTY_ANGLE_DRAFT: Omit<AngleDraft, 'referenceId'> = {
  id: null,
  statement: '',
  audience: '',
  locatorText: '',
  limitations: '',
  notes: '',
};

export function RadarPage(): ReactNode {
  const { projects, recordProjectMutation, refreshProjects, openStudio, setPage, navigateToBreakdown } = useApp();
  const toast = useToast();

  const fileRef = useRef<HTMLInputElement>(null);
  const currentList = useRef(0);
  const currentAngle = useRef(0);
  const [importSummary, setImportSummary] = useState('');
  const [references, setReferences] = useState<ReferenceDto[]>([]);
  const [radarHasMore, setRadarHasMore] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [source, setSource] = useState<'all' | ReferenceSourceDto>('all');
  const [starredOnly, setStarredOnly] = useState(false);
  const [lowFansOnly, setLowFansOnly] = useState(false);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<ReferenceDto | null>(null);
  const [angles, setAngles] = useState<AngleDto[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [deepseek, setDeepseek] = useState<DeepseekToolsInfoDto | null>(null);

  const [showUrl, setShowUrl] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [showText, setShowText] = useState(false);
  const [textTitle, setTextTitle] = useState('');
  const [textBody, setTextBody] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<DeepseekSearchItemDto[]>([]);
  const [searchPicked, setSearchPicked] = useState<string[]>([]);
  const [searching, setSearching] = useState(false);
  const [angleDraft, setAngleDraft] = useState<AngleDraft | null>(null);
  const [playbook, setPlaybook] = useState<PlaybookVerdictDto[] | null>(null);
  const [viralProduct, setViralProduct] = useState('');
  const [viralType, setViralType] = useState<'seed' | 'qianchuan'>('seed');
  const [viralResult, setViralResult] = useState<{
    projectId: string;
    text: string;
    storyboard: string;
    frameworkSource: string;
    scriptType: string;
    warnings: string[];
  } | null>(null);

  const [sort, setSort] = useState('latest');
  const [listError, setListError] = useState('');
  const [angleError, setAngleError] = useState('');
  const [loadingAngles, setLoadingAngles] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<AngleDto | null>(null);
  const [preview, setPreview] = useState<ProjectPreview | null>(null);
  const [pendingStars, setPendingStars] = useState<string[]>([]);
  const selection = useRef<{ id: string } | null>(null);
  const filterActive = Boolean(keyword || source !== 'all' || starredOnly || lowFansOnly || sort !== 'latest');

  const loadAngles = useCallback(async (referenceId: string) => {
    if (selection.current?.id !== referenceId) return;
    const request = ++currentAngle.current;
    setLoadingAngles(true);
    setAngleError('');
    try {
      const list = await unwrap(window.mediadesk.angles.list({ referenceId }));
      if (request === currentAngle.current) setAngles(list.filter((item) => item.referenceId === referenceId));
    } catch (error) {
      if (request === currentAngle.current) setAngleError(errorMessage(error));
    } finally {
      if (request === currentAngle.current) setLoadingAngles(false);
    }
  }, []);

  const selectReference = useCallback((reference: ReferenceDto | null): void => {
    ++currentAngle.current;
    selection.current = reference ? { id: reference.id } : null;
    setSelected(reference);
    setAngles([]);
    setAngleError('');
    setLoadingAngles(false);
    setPlaybook(null);
    setViralProduct('');
    setViralResult(null);
    setPreview(null);
    setPendingDelete(null);
    setAngleDraft(null);
    if (reference) void loadAngles(reference.id);
  }, [loadAngles]);

  useEffect(() => () => {
    selection.current = null;
    ++currentAngle.current;
  }, []);

  const clearFilters = () => {
    setKeyword('');
    setSource('all');
    setStarredOnly(false);
    setLowFansOnly(false);
    setSort('latest');
  };

  const buildRadarFilter = (): Record<string, unknown> => ({
    ...(keyword.trim().length === 0 ? {} : { keyword: keyword.trim() }),
    ...(source === 'all' ? {} : { source }),
    ...(starredOnly ? { starredOnly: true } : {}),
    ...(lowFansOnly ? { lowFansHighLikes: true } : {}),
    ...(sort === 'latest' ? {} : { sort }),
  });

  const refreshList = useCallback(async () => {
    const id = ++currentList.current;
    setLoading(true);
    setListError('');
    try {
      const list = await unwrap(
        window.mediadesk.radar.list({ ...buildRadarFilter(), limit: PAGE_SIZE, offset: 0 }),
      );
      if (id !== currentList.current) return;
      setReferences(list);
      setRadarHasMore(list.length >= PAGE_SIZE);
      const active = selection.current;
      if (active) {
        const item = list.find((row) => row.id === active.id);
        if (item) setSelected(item);
        else selectReference(null);
      }
    } catch (error) {
      if (id === currentList.current) {
        if (!selection.current || !document.querySelector('.radar-page dialog[open]')) selectReference(null);
        setListError(errorMessage(error));
        setRadarHasMore(false);
      }
    } finally {
      if (id === currentList.current) setLoading(false);
    }
  }, [keyword, source, starredOnly, lowFansOnly, sort, selectReference]);
  const currentFilter = useRef({ starredOnly, refreshList });
  useEffect(() => {
    currentFilter.current = { starredOnly, refreshList };
  }, [starredOnly, refreshList]);

  const loadMoreRadar = async (): Promise<void> => {
    const id = ++currentList.current;
    setLoading(true);
    try {
      const next = await unwrap(
        window.mediadesk.radar.list({ ...buildRadarFilter(), limit: PAGE_SIZE, offset: references.length }),
      );
      if (id !== currentList.current) return;
      setReferences((prev) => appendDedup(prev, next));
      setRadarHasMore(next.length >= PAGE_SIZE);
    } catch (error) {
      if (id === currentList.current) toast.notify(errorMessage(error), 'error');
    } finally {
      if (id === currentList.current) setLoading(false);
    }
  };

  useEffect(() => {
    setReferences([]);
    setLoading(true);
    setListError('');
    const timer = window.setTimeout(() => {
      void refreshList();
    }, 250);
    return () => {
      ++currentList.current;
      window.clearTimeout(timer);
    };
  }, [refreshList]);

  useEffect(() => {
    void (async () => {
      try {
        const info = await unwrap(window.mediadesk.settings.deepseekTools());
        setDeepseek(info);
      } catch {
        setDeepseek(null);
      }
    })();
  }, []);

  const importStats = (stats: ImportStatsDto | null): void => {
    if (!stats) return;
    const errors = stats.failed ?? [];
    setImportSummary(`新增 ${stats.inserted} 条 · 更新 ${stats.updated} 条 · 失败 ${errors.length} 条`
      + errors.slice(0, 3).map((item) => ` · 第 ${item.row} 行：${item.message}`).join(''));
    void refreshList();
  };

  const fileImport = useMaterialFiles('radar', busy !== null, refreshList, fileRef);

  const deconstruct = async (): Promise<void> => {
    if (selected === null) {
      return;
    }
    const active = selection.current;
    setBusy('deconstruct');
    try {
      const outcome = await unwrap(window.mediadesk.deconstruct.run(selected.id));
      if (active !== selection.current || outcome.reference.id !== selected.id) return;
      setSelected(outcome.reference);
      setReferences((items) => items.map((item) => item.id === selected.id ? outcome.reference : item));
      toast.notify('爆款拆解完成，结果已落库。', 'success');
    } catch (error) {
      if (active === selection.current) toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const extractAngles = async (): Promise<void> => {
    if (selected === null) {
      return;
    }
    const active = selection.current;
    setBusy('angles');
    try {
      const list = await unwrap(window.mediadesk.deconstruct.extractAngles(selected.id));
      if (active !== selection.current) return;
      await loadAngles(selected.id);
      if (active === selection.current) toast.notify(`已提取 ${list.length} 个可复用角度。`, 'success');
    } catch (error) {
      if (active === selection.current) toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const runPlaybook = async (): Promise<void> => {
    if (selected === null) return;
    const active = selection.current;
    setBusy('playbook');
    try {
      const result = await unwrap(window.mediadesk.radar.playbookDiagnose({ referenceId: selected.id }));
      if (active === selection.current) setPlaybook(result.verdicts);
    } catch (error) {
      if (active === selection.current) toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const generateViralCopy = async (): Promise<void> => {
    if (selected === null) return;
    const active = selection.current;
    setBusy('viral');
    try {
      const result = await unwrap(
        window.mediadesk.radar.generateViralCopy({
          referenceId: selected.id,
          scriptType: viralType,
          ...(viralProduct.trim().length === 0 ? {} : { productContext: viralProduct.trim() }),
        }),
      );
      if (active === selection.current) setViralResult(result);
      else toast.notify(`「${selected.title}」的文案已保存在项目中。`, 'success');
      await refreshProjects().catch(() => toast.notify('文案已保存，项目列表刷新失败。', 'error'));
    } catch (error) {
      if (active === selection.current) toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const runDeepBreakdown = async (): Promise<void> => {
    if (selected === null) return;
    const active = selection.current;
    setBusy('deep');
    try {
      const result = await unwrap(window.mediadesk.breakdown.runBatch({ referenceIds: [selected.id] }));
      if (active !== selection.current) return;
      const first = result.results[0];
      if (first && first.ok) {
        const updated = await unwrap(window.mediadesk.radar.get(selected.id));
        if (active !== selection.current || updated.id !== selected.id) return;
        setSelected(updated);
        setReferences((items) => items.map((item) => item.id === selected.id ? updated : item));
        toast.notify('深度拆解完成，结构已落库。', 'success');
      } else {
        toast.notify(`深度拆解失败：${first?.error ?? '未知错误'}`, 'error');
      }
    } catch (error) {
      if (active === selection.current) toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const actionAngle = pendingDelete ?? preview?.angle ?? angleDraft;
  const stale = Boolean(actionAngle?.id && !loadingAngles && !angles.some((item) =>
    item.id === actionAngle.id && item.revision === actionAngle.revision));
  const actionBlocked = Boolean(busy || loadingAngles || angleError || stale);
  const changedNotice = stale || angleError ? (
    <p role="alert" className="radar-context">
      {angleError ? '暂时无法核对角度。' : '这个角度已被修改或删除。'}请先复制需要保留的文字，取消后查看最新内容。
    </p>
  ) : null;

  const createProjectFromAngle = async (): Promise<void> => {
    if (!preview || actionBlocked || preview.referenceId !== selection.current?.id) return;
    const { angle, title, referenceId, opening, includeOpening } = preview;
    if (!title.trim() || (includeOpening && !opening.trim())) return;
    const active = selection.current;
    setBusy('project');
    try {
      const project = await unwrap(window.mediadesk.angles.createProject(angle.id, title.trim(), {
        expectedReferenceId: referenceId,
        expectedRevision: angle.revision,
        ...(includeOpening ? { opening } : {}),
      }));
      // A refresh is not a create receipt. Record the exact ID before refreshing
      // so a transient list failure cannot lead to a duplicate project.
      recordProjectMutation(project);
      if (active === selection.current) {
        setPreview(null);
        openStudio(project.id);
      }
      if (includeOpening && project.openingSaved !== true) {
        toast.notify(`项目「${project.title}」已创建，但开头未确认写入。请在创作室核对主稿，不必重新建项。`, 'error');
      } else {
        toast.notify(`已创建「${project.title}」${includeOpening ? '，开头已写入主稿。' : '，主稿留空。'}`, 'success');
      }
      void refreshProjects().catch(() => toast.notify('项目已创建，列表暂未刷新，无需重复创建。', 'error'));
    } catch (error) {
      if (active !== selection.current) return;
      toast.notify(errorMessage(error), 'error');
      void loadAngles(referenceId);
    } finally {
      setBusy(null);
    }
  };

  const saveAngle = async (): Promise<void> => {
    if (!angleDraft || actionBlocked || angleDraft.referenceId !== selection.current?.id) return;
    const { id, referenceId, revision, ...fields } = angleDraft;
    if (!fields.statement.trim()) return;
    const active = selection.current;
    setBusy('save-angle');
    try {
      const saved = id === null
        ? await unwrap(window.mediadesk.angles.create({ referenceId, ...fields }))
        : await unwrap(window.mediadesk.angles.update(id, {
          expectedRevision: revision, expectedReferenceId: referenceId, ...fields,
        }));
      if (active !== selection.current) return;
      ++currentAngle.current;
      setLoadingAngles(false);
      setAngles((items) => id === null ? [saved, ...items] : items.map((item) => item.id === id ? saved : item));
      setAngleDraft(null);
      toast.notify('角度已保存。', 'success');
    } catch (error) {
      if (active !== selection.current) return;
      toast.notify(errorMessage(error), 'error');
      void loadAngles(referenceId);
    } finally {
      setBusy(null);
    }
  };

  const deleteAngle = async (): Promise<void> => {
    if (!pendingDelete || actionBlocked || !selected || pendingDelete.referenceId !== selected.id) return;
    const active = selection.current;
    setBusy('delete-angle');
    try {
      const result = await unwrap(window.mediadesk.angles.delete(pendingDelete.id, {
        expectedRevision: pendingDelete.revision, expectedReferenceId: selected.id,
      }));
      if (active !== selection.current) return;
      if (!result.deleted) throw new Error('没有删除角度，请重新载入后核对。');
      ++currentAngle.current;
      setLoadingAngles(false);
      setAngles((items) => items.filter((item) => item.id !== pendingDelete.id));
      setPendingDelete(null);
      toast.notify('角度已删除，已建项目不受影响。', 'success');
    } catch (error) {
      if (active !== selection.current) return;
      toast.notify(errorMessage(error), 'error');
      void loadAngles(selected.id);
    } finally {
      setBusy(null);
    }
  };

  const runSearch = async (): Promise<void> => {
    if (searchQuery.trim().length === 0) {
      toast.notify('请输入搜索关键词。', 'error');
      return;
    }
    setSearching(true);
    try {
      const results = await unwrap(window.mediadesk.radar.search(searchQuery.trim(), 12));
      setSearchResults(results);
      setSearchPicked(results.map((item) => item.url));
      if (results.length === 0) {
        toast.notify('没有搜索到结果。');
      }
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setSearching(false);
    }
  };

  const importPicked = async (): Promise<void> => {
    const items = searchResults.filter((item) => searchPicked.includes(item.url));
    if (items.length === 0) {
      toast.notify('请至少勾选一条搜索结果。', 'error');
      return;
    }
    try {
      const stats = await unwrap(window.mediadesk.radar.importSearch(items));
      importStats(stats);
      setShowSearch(false);
      setSearchResults([]);
      setSearchPicked([]);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const importUrl = async (): Promise<void> => {
    if (urlInput.trim().length === 0) {
      toast.notify('请输入要抓取的网页地址。', 'error');
      return;
    }
    setBusy('url');
    try {
      const result = await unwrap(window.mediadesk.radar.importUrl(urlInput.trim()));
      setShowUrl(false);
      setUrlInput('');
      selectReference(result.item);
      if (filterActive) clearFilters();
      else await refreshList();
      toast.notify(result.created ? '网页内容已入库。' : '该网页已存在，已更新内容。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const importText = async (): Promise<void> => {
    if (textBody.trim().length === 0) {
      toast.notify('请粘贴参考正文。', 'error');
      return;
    }
    setBusy('text');
    try {
      const reference = await unwrap(
        window.mediadesk.radar.importText({
          text: textBody,
          ...(textTitle.trim().length === 0 ? {} : { title: textTitle.trim() }),
        }),
      );
      setShowText(false);
      setTextTitle('');
      setTextBody('');
      selectReference(reference);
      if (filterActive) clearFilters();
      else await refreshList();
      toast.notify('参考文案已入库。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const toggleStar = async (reference: ReferenceDto): Promise<void> => {
    if (pendingStars.includes(reference.id)) return;
    setPendingStars((ids) => [...ids, reference.id]);
    try {
      const next = await unwrap(window.mediadesk.radar.toggleStar(reference.id));
      const patch = (row: ReferenceDto) => row.id === next.id ? { ...row, isStarred: next.isStarred } : row;
      if (currentFilter.current.starredOnly && !next.isStarred) {
        setReferences((items) => items.filter((item) => item.id !== next.id));
        if (selection.current?.id === next.id) selectReference(null);
        toast.notify('已取消收藏。可在全部来源中重新找到它。', 'success');
      } else {
        setReferences((items) => items.map(patch));
        setSelected((item) => item ? patch(item) : null);
      }
      if (currentFilter.current.refreshList !== refreshList || loading) void currentFilter.current.refreshList();
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setPendingStars((ids) => ids.filter((id) => id !== reference.id));
    }
  };

  const closeDetail = () => {
    const trigger = document.querySelector<HTMLButtonElement>('.radar-page [data-selected="true"] .radar-row-title');
    selectReference(null);
    requestAnimationFrame(() => trigger?.focus({ preventScroll: true }));
  };

  const searchReady = deepseek !== null && deepseek.enabled && deepseek.keyConfigured;

  return (
    <div
      data-testid="page-radar"
      className="radar-page"
      onKeyDown={(event) => {
        if (selected && event.key === 'Escape' && !event.nativeEvent.isComposing
            && !event.currentTarget.querySelector('dialog[open]') && !(event.target instanceof HTMLInputElement)) {
          event.preventDefault();
          closeDetail();
        }
      }}
    >
      <PageHeader
        title="选题与拆解"
        subtitle="参考库、爆款拆解与可复用角度"
        actions={
          <>
            {fileImport.controls}
            <Button variant="secondary" size="sm" onClick={() => setShowUrl(true)}>
              <Icon name="share" size={13} />
              抓取网页
            </Button>
            <Button
              variant="primary"
              size="sm"
              data-testid="radar-import-text"
              onClick={() => setShowText(true)}
            >
              <Icon name="plus" size={13} />
              粘贴参考
            </Button>
          </>
        }
      />

      {fileImport.notice}
      {importSummary && <div role="status" className="workflow-note">
        {importSummary}
        <Button variant="ghost" size="sm" onClick={() => setImportSummary('')}>收起</Button>
      </div>}
      <div className="radar-toolbar">
        <input
          className="input"
          style={{ maxWidth: 240 }}
          type="search" aria-label="搜索标题、作者或正文" value={keyword}
          placeholder="搜索标题、作者或正文"
          onChange={(event) => setKeyword(event.target.value)}
        />
        <select
          className="select"
          style={{ width: 140 }}
          value={source}
          aria-label="来源筛选"
          onChange={(event) => {
            const value = event.target.value;
            setSource(value === 'all' ? 'all' : (value as ReferenceSourceDto));
          }}
        >
          <option value="all">全部来源</option>
          {Object.entries(SOURCE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <select
          className="select"
          style={{ width: 130 }}
          value={sort}
          aria-label="排序方式"
          data-testid="radar-sort"
          onChange={(event) => setSort(event.target.value)}
        >
          <option value="latest">最新入库</option>
          <option value="likes">点赞最多</option>
          <option value="collects">收藏最多</option>
          <option value="lowfan">低粉爆款</option>
          <option value="engage">互动率最高</option>
          <option value="collectRate">收藏率最高</option>
        </select>
        <button
          type="button"
          className={`chip${starredOnly ? ' is-on' : ''}`}
          aria-pressed={starredOnly} onClick={() => setStarredOnly((value) => !value)}
        >
          收藏
        </button>
        <button
          type="button"
          className={`chip${lowFansOnly ? ' is-on' : ''}`}
          aria-pressed={lowFansOnly} onClick={() => setLowFansOnly((value) => !value)}
        >
          低粉高赞
        </button>
        {filterActive ? (
          <Button variant="ghost" size="sm" onClick={clearFilters}>清除筛选</Button>
        ) : null}
        <div className="spacer" />
        <Button
          variant="secondary"
          size="sm"
          disabled={!searchReady}
          title={searchReady ? '联网搜索热点与对标' : '需要先在设置页启用 DeepSeek 工具并配置密钥'}
          onClick={() => setShowSearch(true)}
        >
          <Icon name="radar" size={13} />
          DeepSeek 搜索
        </Button>
        {searchReady ? null : (
          <button
            type="button"
            className="text-xs muted"
            style={{ background: 'none' }}
            onClick={() => setPage('settings')}
          >
            去启用
          </button>
        )}
      </div>

      <div className="page-canvas" style={{ paddingBottom: 20 }}>
        {listError ? (
          <EmptyState icon="radar" title="参考库载入失败" description={listError}
            action={<Button variant="secondary" onClick={() => void refreshList()}>重试载入</Button>} />
        ) : loading && references.length === 0 ? (
          <EmptyState icon="clock" title="正在载入参考库…" />
        ) : references.length === 0 ? (
          <EmptyState
            icon="radar"
            title={keyword || source !== 'all' || starredOnly || lowFansOnly ? '没有符合条件的参考' : '参考库还是空的'}
            description={filterActive ? '试试减少筛选条件，或返回全部参考。' : '粘贴文案或导入素材，选一条参考就可以手动写角度。'}
            action={filterActive ? (
              <Button variant="secondary" onClick={clearFilters}>查看全部参考</Button>
            ) : (
              <Button variant="primary" onClick={() => setShowText(true)}>粘贴第一条参考</Button>
            )}
          />
        ) : (
          <div className="radar-list">
            {references.map((reference) => (
              <div
                key={reference.id}
                className={`radar-row${reference.isStarred ? ' is-starred' : ''}`}
                data-testid={`radar-row-${reference.id}`}
                data-selected={selected?.id === reference.id}
                onClick={() => selectReference(reference)}
              >
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 26, height: 26 }}
                  title={reference.isStarred ? '取消收藏' : '收藏'}
                  disabled={pendingStars.includes(reference.id)}
                  aria-pressed={reference.isStarred}
                  aria-label={`${reference.isStarred ? '取消收藏' : '收藏'}：${reference.title}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    void toggleStar(reference);
                  }}
                >
                  <Icon name="star" size={14} />
                </button>
                <div className="radar-row-main">
                  <button type="button" className="radar-row-title" aria-label={`查看参考：${reference.title}`}
                    onClick={(event) => { event.stopPropagation(); selectReference(reference); }}>{reference.title}</button>
                  <div className="radar-row-meta">
                    <span className="badge is-accent">{SOURCE_LABELS[reference.source] ?? reference.source}</span>
                    {reference.author.length > 0 ? <span>{reference.author}</span> : null}
                    <span>播放 {metric(reference.views)}</span>
                    <span>点赞 {metric(reference.likes)}</span>
                    <span>粉丝 {metric(reference.fans)}</span>
                    {reference.lowFanScore !== null && reference.lowFanScore >= 10 ? (
                      <span className="badge is-accent">低粉分 {Math.round(reference.lowFanScore)}</span>
                    ) : null}
                    {reference.engageRate !== null ? <span>互动 {pctText(reference.engageRate)}</span> : null}
                    {reference.publishedAt === null ? null : (
                      <span>发布 {reference.publishedAt}</span>
                    )}
                    <span>入库 {formatDateTime(reference.observedAt)}</span>
                  </div>
                </div>
                <div className="radar-row-tags">
                  {reference.deconstruct === null ? null : (
                    <span className="badge is-success">已拆解</span>
                  )}
                </div>
              </div>
            ))}
            {radarHasMore ? (
              <div className="row" style={{ justifyContent: 'center', padding: 12 }}>
                <Button variant="secondary" size="sm" disabled={loading} onClick={() => void loadMoreRadar()}>
                  {loading ? '加载中…' : '加载更多'}
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </div>

      {selected === null ? null : (
        <div key={selected.id} className="radar-drawer" data-testid="radar-drawer" role="region" aria-label="参考详情">
          <div className="radar-drawer-head">
            <div className="radar-drawer-title" title={selected.title}>{selected.title}</div>
            <Button variant="ghost" size="sm" disabled={pendingStars.includes(selected.id)}
              aria-pressed={selected.isStarred} onClick={() => void toggleStar(selected)}>
              <Icon name="star" size={13} />{selected.isStarred ? '取消收藏' : '收藏'}
            </Button>
            <button
              type="button"
              className="icon-btn"
              autoFocus
              onClick={closeDetail}
              aria-label="关闭详情"
            >
              <Icon name="x" />
            </button>
          </div>
          <div className="radar-drawer-body">
            <div className="radar-detail-meta">
              <span className="badge is-accent">{SOURCE_LABELS[selected.source] ?? selected.source}</span>
              <span>播放 {metric(selected.views)}</span>
              <span>点赞 {metric(selected.likes)}</span>
              <span>粉丝 {metric(selected.fans)}</span>
            </div>

            <details className="radar-original">
              <summary>参考正文 · {Array.from(selected.contentText).length} 字</summary>
              <div className="radar-content">{selected.contentText || '（没有正文）'}</div>
            </details>
            <section className="radar-section" aria-label="可复用角度">
              <div className="radar-section-head">
                <span className="card-title">可复用角度{!angleError && !loadingAngles ? ` · ${angles.length}` : ''}</span>
                <span className="row">
                  <Button variant="ghost" size="sm" data-testid="radar-extract-angles"
                    disabled={busy !== null || loadingAngles} onClick={() => void extractAngles()}>
                    {busy === 'angles' ? '提取中…' : 'AI 提取角度'}
                  </Button>
                  <Button variant="secondary" size="sm"
                    disabled={busy !== null || loadingAngles || Boolean(angleError)}
                    onClick={() => setAngleDraft({ ...EMPTY_ANGLE_DRAFT, referenceId: selected.id })}>
                    手动添加
                  </Button>
                </span>
              </div>
              {loadingAngles ? (
                <div className="text-xs muted" role="status">正在载入角度…</div>
              ) : angleError ? (
                <div className="radar-angle-error" role="alert">角度载入失败：{angleError}
                  <Button variant="secondary" size="sm" onClick={() => void loadAngles(selected.id)}>重新载入角度</Button>
                </div>
              ) : angles.length === 0 ? (
                <div className="text-xs muted">手动记下一个想法，确认后就能带到创作室。手动添加不调用模型。</div>
              ) : (
                <div className="angle-list">
                  {angles.map((angle) => {
                    const linked = projects.filter((item) => item.sourceAngleId === angle.id);
                    return (
                      <article key={angle.id} className="angle-card">
                        <div className="angle-statement">{angle.statement}</div>
                        {angle.audience && <div className="text-xs muted">受众：{angle.audience}</div>}
                        {angle.locatorText && <div className="text-xs muted">定位：{angle.locatorText}</div>}
                        {angle.limitations && <div className="text-xs muted">边界：{angle.limitations}</div>}
                        {angle.notes && <details className="radar-notes text-xs muted">
                          <summary>个人备注</summary>{angle.notes}
                        </details>}
                        {linked.map((item) => (
                          <button key={item.id} type="button" className="radar-existing-project"
                            title={item.title} onClick={() => openStudio(item.id)}>
                            打开已建项目：{item.title}
                          </button>
                        ))}
                        <div className="row">
                          <Button variant={linked.length ? 'secondary' : 'primary'} size="sm"
                            disabled={busy !== null}
                            onClick={() => setPreview({
                              angle, referenceId: selected.id, title: angle.statement,
                              includeOpening: true, opening: angle.statement,
                            })}>
                            {linked.length ? '另建一个项目' : '基于此角度建项目'}
                          </Button>
                          <Button variant="ghost" size="sm" disabled={busy !== null}
                            onClick={() => setAngleDraft({
                              id: angle.id, referenceId: selected.id, revision: angle.revision,
                              statement: angle.statement, audience: angle.audience,
                              locatorText: angle.locatorText, limitations: angle.limitations, notes: angle.notes,
                            })}>
                            编辑
                          </Button>
                          <Button variant="ghost" size="sm" disabled={busy !== null}
                            onClick={() => setPendingDelete(angle)}>删除</Button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            <div className="radar-section">
              <div className="radar-section-head">
                <span className="card-title">爆款拆解</span>
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="radar-deconstruct"
                  disabled={busy !== null}
                  onClick={() => void deconstruct()}
                >
                  {busy === 'deconstruct'
                    ? '拆解中…'
                    : selected.deconstruct === null
                      ? 'AI 爆款拆解'
                      : '重新拆解'}
                </Button>
              </div>
              {selected.deconstruct === null ? (
                <div className="text-xs muted" style={{ lineHeight: 1.8 }}>
                  尚未拆解。点击「AI
                  爆款拆解」会真实调用当前主力模型，输出钩子、结构、情绪转折、金句与转化设计。
                </div>
              ) : (
                <DeconstructView result={selected.deconstruct} />
              )}
            </div>

            <div className="radar-section">
              <div className="radar-section-head">
                <span className="card-title">深度拆解框架</span>
                <span className="row">
                  {selected.deepBreakdown ? (
                    <Button variant="ghost" size="sm" onClick={() => navigateToBreakdown(selected.id)}>
                      查看全文报告
                    </Button>
                  ) : null}
                  <Button
                    variant="secondary"
                    size="sm"
                    data-testid="radar-deep-breakdown"
                    disabled={busy !== null}
                    onClick={() => void runDeepBreakdown()}
                  >
                    {busy === 'deep' ? '拆解中…' : selected.deepBreakdown ? '重新深度拆解' : '一键深度拆解'}
                  </Button>
                </span>
              </div>
              {(() => {
                const deep = selected.deepBreakdown as {
                  structure?: Array<{ label: string; summary: string; technique: string }>;
                } | null;
                const structure = deep?.structure ?? [];
                return structure.length === 0 ? (
                  <div className="text-xs muted" style={{ lineHeight: 1.8 }}>
                    尚未深度拆解。深度拆解会产出带阶段与句式的完整结构骨架，是下面生成爆款文案的依据。
                  </div>
                ) : (
                  <div className="text-xs" style={{ lineHeight: 1.9 }}>
                    {structure.map((seg) => (
                      <div key={seg.label}>
                        <b>{seg.label}</b>：{seg.summary}
                        {seg.technique ? <span className="muted">（句式：{seg.technique}）</span> : null}
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>

            <div className="radar-section">
              <div className="radar-section-head">
                <span className="card-title">投流规则诊断</span>
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="radar-playbook"
                  disabled={busy !== null}
                  onClick={() => void runPlaybook()}
                >
                  {busy === 'playbook' ? '诊断中…' : '运行规则诊断'}
                </Button>
              </div>
              {playbook === null ? (
                <div className="text-xs muted" style={{ lineHeight: 1.8 }}>
                  用短视频投流 playbook 规则逐项体检这条素材：黄金 3 秒钩子、转化点、低粉验证、互动率、时效与学习期、多创意角度、AI 真人感。
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {playbook.map((v) => (
                    <div key={v.id} className="text-xs" data-testid={`playbook-${v.id}`}>
                      <span
                        className="badge"
                        style={
                          v.verdict === 'pass'
                            ? { background: 'var(--md-ok-soft)', color: 'var(--md-ok)' }
                            : v.verdict === 'fail'
                              ? { background: 'var(--md-danger-soft)', color: 'var(--md-danger)' }
                              : v.verdict === 'warn'
                                ? { background: 'var(--md-warn-soft)', color: 'var(--md-warn)' }
                                : undefined
                        }
                      >
                        {v.verdict === 'pass' ? '通过' : v.verdict === 'warn' ? '注意' : v.verdict === 'fail' ? '不合格' : '未知'}
                      </span>{' '}
                      <b>{v.title}</b>
                      <div className="muted">{v.evidence}</div>
                      <div>{v.advice}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="radar-section">
              <div className="radar-section-head">
                <span className="card-title">生成爆款文案</span>
              </div>
              <div className="text-xs muted" style={{ lineHeight: 1.8, marginBottom: 8 }}>
                按上方拆解框架生成可直接口播的复刻文案：前 3 秒抛卖点、保留阶段节奏、结尾转化动作，生成后打开创作室主稿。
              </div>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <select
                  className="select"
                  style={{ width: 130 }}
                  data-testid="radar-viral-type"
                  value={viralType}
                  onChange={(event) => setViralType(event.target.value as 'seed' | 'qianchuan')}
                  aria-label="脚本类型"
                >
                  <option value="seed">种草视频</option>
                  <option value="qianchuan">千川素材</option>
                </select>
                <input
                  className="input"
                  style={{ flex: 1, minWidth: 180 }}
                  data-testid="radar-viral-product"
                  placeholder="你的产品/门店（如：xx 手机维修店）；无拆解时必填，走通用公式"
                  aria-label="产品或服务" value={viralProduct}
                  onChange={(event) => setViralProduct(event.target.value)}
                />
              </div>
              <div className="row" style={{ marginTop: 8 }}>
                <Button
                  variant="primary"
                  size="sm"
                  data-testid="radar-generate-viral"
                  disabled={
                    busy !== null ||
                    (selected.deconstruct === null &&
                      selected.deepBreakdown === null &&
                      viralProduct.trim().length === 0)
                  }
                  onClick={() => void generateViralCopy()}
                >
                  {busy === 'viral' ? '生成中…' : '一键生成爆款文案'}
                </Button>
                {selected.deconstruct === null && selected.deepBreakdown === null ? (
                  <span className="text-xs muted">无拆解时按通用爆款公式基线生成（需填产品信息）</span>
                ) : null}
              </div>
            </div>

          </div>
        </div>
      )}

      {showUrl ? (
        <Modal
          title="抓取网页参考"
          onClose={() => setShowUrl(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setShowUrl(false)}>
                取消
              </Button>
              <Button variant="primary" disabled={busy === 'url'} onClick={() => void importUrl()}>
                {busy === 'url' ? '抓取中…' : '抓取并入库'}
              </Button>
            </>
          }
        >
          <div className="field">
            <label className="field-label">网页地址</label>
            <input
              className="input"
              aria-label="参考网页地址" value={urlInput}
              placeholder="https://..."
              onChange={(event) => setUrlInput(event.target.value)}
            />
            <div className="field-hint">
              仅支持 http/https 公网地址；会拦截本机、私网与 IPv4-mapped IPv6 地址。
            </div>
          </div>
        </Modal>
      ) : null}

      {showText ? (
        <Modal
          title="粘贴参考文案"
          onClose={() => setShowText(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setShowText(false)}>
                取消
              </Button>
              <Button
                variant="primary"
                disabled={busy === 'text'}
                onClick={() => void importText()}
              >
                {busy === 'text' ? '入库中…' : '入库'}
              </Button>
            </>
          }
        >
          <div className="field">
            <label className="field-label">标题（可选）</label>
            <input
              className="input"
              aria-label="参考标题" value={textTitle}
              onChange={(event) => setTextTitle(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="field-label">正文</label>
            <textarea
              className="textarea"
              rows={10}
              aria-label="参考正文" value={textBody}
              placeholder="粘贴口播文案或文章正文…"
              onChange={(event) => setTextBody(event.target.value)}
            />
          </div>
        </Modal>
      ) : null}

      {showSearch ? (
        <Modal
          title="DeepSeek 联网搜索"
          onClose={() => setShowSearch(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setShowSearch(false)}>
                关闭
              </Button>
              <Button variant="primary" disabled={searching || !searchPicked.length} onClick={() => void importPicked()}>
                导入所选（{searchPicked.length}）
              </Button>
            </>
          }
        >
          <div className="row">
            <input
              className="input"
              aria-label="联网搜索关键词" value={searchQuery}
              placeholder="如：餐饮门店 冬季引流 短视频"
              onChange={(event) => setSearchQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing && !event.repeat && !searching) {
                  event.preventDefault();
                  void runSearch();
                }
              }}
            />
            <Button variant="secondary" disabled={searching} onClick={() => void runSearch()}>
              {searching ? '搜索中…' : '搜索'}
            </Button>
          </div>
          <div className="radar-search-results">
            {searchResults.map((item) => {
              const checked = searchPicked.includes(item.url);
              return (
                <label key={item.url} className="radar-search-item">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => {
                      setSearchPicked((current) =>
                        checked
                          ? current.filter((url) => url !== item.url)
                          : [...current, item.url],
                      );
                    }}
                  />
                  <span>
                    <span className="text-sm">{item.title}</span>
                    <span className="text-xs muted" style={{ display: 'block' }}>
                      {item.siteName ?? ''} {item.date ?? ''} · {item.snippet}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </Modal>
      ) : null}

      {viralResult !== null ? (
        <Modal
          title={`爆款文案已生成 · ${viralResult.scriptType === 'qianchuan' ? '千川素材' : '种草视频'}`}
          onClose={() => setViralResult(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setViralResult(null)}>
                关闭
              </Button>
              <Button
                variant="primary"
                data-testid="viral-open-studio"
                onClick={() => {
                  const projectId = viralResult.projectId;
                  setViralResult(null);
                  openStudio(projectId);
                }}
              >
                打开创作室修改
              </Button>
            </>
          }
        >
          {viralResult.warnings.length > 0 ? (
            <div className="text-xs" style={{ color: 'var(--md-warn)', marginBottom: 8 }}>
              {viralResult.warnings.map((w) => (
                <div key={w}>⚠ {w}</div>
              ))}
            </div>
          ) : null}
          <div className="text-xs muted" style={{ marginBottom: 6 }}>
            框架来源：{viralResult.frameworkSource === 'deep' ? '深度拆解' : viralResult.frameworkSource === 'deconstruct' ? '简单拆解' : '通用爆款公式'}
          </div>
          <pre className="text-sm" style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', margin: 0 }} data-testid="viral-script-text">
            {viralResult.text}
          </pre>
          {viralResult.storyboard ? (
            <>
              <div className="section-title" style={{ marginTop: 14 }}>分镜表（已存入项目 storyboard.md）</div>
              <pre className="text-xs" style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', margin: 0, overflowX: 'auto' }} data-testid="viral-storyboard">
                {viralResult.storyboard}
              </pre>
            </>
          ) : null}
        </Modal>
      ) : null}

      {preview && selected && (
        <Modal title="基于角度创建项目" testId="angle-preview"
          onClose={() => { if (!busy) setPreview(null); }}
          footer={<>
            <Button variant="ghost" disabled={Boolean(busy)} onClick={() => setPreview(null)}>取消</Button>
            <Button variant="primary" data-testid="angle-confirm-create"
              disabled={actionBlocked || !preview.title.trim() || (preview.includeOpening && !preview.opening.trim())}
              onClick={() => void createProjectFromAngle()}>
              {busy === 'project' ? '正在创建…' : '创建并进入创作室'}
            </Button>
          </>}>
          {changedNotice}
          <div className="radar-context">
            <div className="text-xs muted">来源 · {selected.title}</div>
            <div className="text-sm">项目目标：{preview.angle.statement}</div>
          </div>
          <label className="field">
            <span className="field-label">项目名称</span>
            <input className="input" value={preview.title} disabled={Boolean(busy)}
              onChange={(event) => setPreview({ ...preview, title: event.target.value })} />
          </label>
          <label className="radar-check">
            <input type="checkbox" checked={preview.includeOpening} disabled={Boolean(busy)}
              onChange={(event) => setPreview({ ...preview, includeOpening: event.target.checked })} />
            用角度主张作为主稿开头
          </label>
          {preview.includeOpening ? (
            <label className="field">
              <span className="field-label">主稿开头（可编辑）</span>
              <textarea className="textarea" rows={4} value={preview.opening} disabled={Boolean(busy)}
                onChange={(event) => setPreview({ ...preview, opening: event.target.value })} />
            </label>
          ) : <div className="text-sm">主稿留空，角度主张仅作为项目目标。</div>}
          <p className="text-xs muted">仅创建本地项目，不调用模型。不会复制参考原文、个人备注或其他角度字段。</p>
        </Modal>
      )}

      {pendingDelete && (
        <Modal title="删除这个角度？" testId="angle-delete"
          onClose={() => { if (!busy) setPendingDelete(null); }}
          footer={<>
            <Button variant="ghost" disabled={Boolean(busy)} onClick={() => setPendingDelete(null)}>取消</Button>
            <Button variant="danger" disabled={actionBlocked} onClick={() => void deleteAngle()}>
              {busy === 'delete-angle' ? '删除中…' : '确认删除角度'}
            </Button>
          </>}>
          {changedNotice}
          <div className="radar-context">{pendingDelete.statement}</div>
          <p className="text-sm">同时删除此角度的个人备注，无法撤销。参考原文和已建项目都会保留。</p>
        </Modal>
      )}

      {angleDraft === null ? null : (
        <Modal
          title={angleDraft.id === null ? '手动添加角度' : '编辑角度'}
          onClose={() => { if (!busy) setAngleDraft(null); }}
          footer={
            <>
              <Button variant="ghost" disabled={Boolean(busy)} onClick={() => setAngleDraft(null)}>
                取消
              </Button>
              <Button
                variant="primary"
                disabled={actionBlocked || !angleDraft.statement.trim()}
                onClick={() => void saveAngle()}
              >
                {busy === 'save-angle' ? '正在保存…' : '保存角度'}
              </Button>
            </>
          }
        >
          {changedNotice}
          <div className="radar-context text-xs muted">来源 · {selected?.title}。个人备注不会带入项目。</div>
          <div className="field">
            <label className="field-label">表达角度 / 切入点</label>
            <textarea
              className="textarea"
              rows={3}
              aria-label="角度主张" disabled={Boolean(busy)} value={angleDraft.statement}
              onChange={(event) => setAngleDraft({ ...angleDraft, statement: event.target.value })}
            />
          </div>
          <div className="form-grid">
            <div className="field">
              <label className="field-label">适用受众</label>
              <input
                className="input"
                aria-label="目标受众" disabled={Boolean(busy)} value={angleDraft.audience}
                onChange={(event) => setAngleDraft({ ...angleDraft, audience: event.target.value })}
              />
            </div>
            <div className="field">
              <label className="field-label">来源定位</label>
              <input
                className="input"
                aria-label="原文定位" disabled={Boolean(busy)} value={angleDraft.locatorText}
                placeholder="原句或时间码"
                onChange={(event) =>
                  setAngleDraft({ ...angleDraft, locatorText: event.target.value })
                }
              />
            </div>
          </div>
          <div className="field">
            <label className="field-label">适用边界</label>
            <textarea
              className="textarea"
              rows={3}
              aria-label="适用边界" disabled={Boolean(busy)} value={angleDraft.limitations}
              onChange={(event) =>
                setAngleDraft({ ...angleDraft, limitations: event.target.value })
              }
            />
          </div>
          <div className="field">
            <label className="field-label">个人备注</label>
            <input
              className="input"
              aria-label="备注" disabled={Boolean(busy)} value={angleDraft.notes}
              onChange={(event) => setAngleDraft({ ...angleDraft, notes: event.target.value })}
            />
          </div>
        </Modal>
      )}
    </div>
  );
}

function DeconstructView({ result }: { result: DeconstructResultDto }): ReactNode {
  return (
    <div className="deconstruct-view">
      <div className="deconstruct-block">
        <div className="deconstruct-label">黄金前 3 秒钩子</div>
        <div className="text-sm">{result.hook}</div>
      </div>
      <div className="deconstruct-block">
        <div className="deconstruct-label">叙事结构</div>
        {result.structure.map((segment, index) => (
          <div key={`${segment.label}-${index}`} className="deconstruct-line">
            <span className="deconstruct-tag">{segment.label}</span>
            <span className="text-xs">{segment.summary}</span>
            <span className="text-xs muted">手法：{segment.technique}</span>
          </div>
        ))}
      </div>
      {result.emotionTurns.length === 0 ? null : (
        <div className="deconstruct-block">
          <div className="deconstruct-label">情绪转折</div>
          {result.emotionTurns.map((turn, index) => (
            <div key={`${turn.moment}-${index}`} className="text-xs">
              {turn.moment} → {turn.emotion}
            </div>
          ))}
        </div>
      )}
      {result.goldenLines.length === 0 ? null : (
        <div className="deconstruct-block">
          <div className="deconstruct-label">金句</div>
          {result.goldenLines.map((line, index) => (
            <div key={`${line}-${index}`} className="text-xs">
              「{line}」
            </div>
          ))}
        </div>
      )}
      {result.conversionDesign.length === 0 ? null : (
        <div className="deconstruct-block">
          <div className="deconstruct-label">转化设计</div>
          <div className="text-xs">{result.conversionDesign}</div>
        </div>
      )}
      {result.takeaways.length === 0 ? null : (
        <div className="deconstruct-block">
          <div className="deconstruct-label">可迁移规律</div>
          {result.takeaways.map((item, index) => (
            <div key={`${item}-${index}`} className="text-xs">
              - {item}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
