import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icons';
import { useMaterialFiles } from '../components/MaterialFiles';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { PAGE_SIZE, appendDedup, errorMessage, unwrap } from '../lib/api';
import type {
  AngleDto,
  DeconstructResultDto,
  DeepseekSearchItemDto,
  DeepseekToolsInfoDto,
  ImportStatsDto,
  PlaybookVerdictDto,
  ReferenceDto,
  ReferenceSourceDto,
} from '../shared/types';
import { useApp } from '../state/AppContext';
import '../styles/radar-journey.css';
import '../styles/workflows.css';
import { RadarAngleEditor } from '../features/library/RadarAngleEditor';
import { RadarFilters } from '../features/library/RadarFilters';
import { RadarGeneratedDraftDialog } from '../features/library/RadarGeneratedDraftDialog';
import { RadarLinkImportDialog } from '../features/library/RadarLinkImportDialog';
import { RadarProjectPreviewDialog } from '../features/library/RadarProjectPreviewDialog';
import { RadarReferenceList } from '../features/library/RadarReferenceList';
import { RadarReferenceReader } from '../features/library/RadarReferenceReader';
import { RadarSearchDialog } from '../features/library/RadarSearchDialog';
import { RadarTextImportDialog } from '../features/library/RadarTextImportDialog';

const SOURCE_LABELS: Record<string, string> = {
  laowangba: '旧素材归档',
  discover_sync: '旧素材归档',
  manual: '手动',
  csv: 'CSV',
  json: 'JSON',
  deepseek_search: '联网搜索',
  url_fetch: '网页抓取',
  research: '资料搜索',
};

function metric(value: number): string {
  return value.toLocaleString('zh-CN');
}

function sourceName(item: ReferenceDto): string {
  if (item.source === 'manual' && item.sourceItemId?.startsWith('tracked-work:')) return '自选账号';
  return SOURCE_LABELS[item.source] ?? item.source;
}

export interface AngleDraft {
  referenceId: string;
  revision?: string;
  id: string | null;
  statement: string;
  audience: string;
  locatorText: string;
  limitations: string;
  notes: string;
}

export interface ProjectPreview {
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
  const { projects, recordProjectMutation, refreshProjects, openStudio, setPage, navigateToBreakdown,
    radarReferenceId, clearRadarReference } = useApp();
  const toast = useToast();

  const fileRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const currentList = useRef(0);
  const currentAngle = useRef(0);
  const [importSummary, setImportSummary] = useState('');
  const [references, setReferences] = useState<ReferenceDto[]>([]);
  const [radarHasMore, setRadarHasMore] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [source, setSource] = useState<'all' | 'archive' | ReferenceSourceDto>('all');
  const [starredOnly, setStarredOnly] = useState(false);
  const [lowFansOnly, setLowFansOnly] = useState(false);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<ReferenceDto | null>(null);
  const autoPicked = useRef(false);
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
  const [viralType, setViralType] = useState<'seed' | 'direct'>('seed');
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
  const selection = useRef<{ id: string; pinned: boolean } | null>(null);
  const [openError, setOpenError] = useState('');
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

  const selectReference = useCallback((reference: ReferenceDto | null, pinned = false): void => {
    ++currentAngle.current;
    if (reference) autoPicked.current = true;
    selection.current = reference ? { id: reference.id, pinned } : null;
    setOpenError('');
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

  useEffect(() => {
    if (!radarReferenceId) return;
    let pending = true;
    const initial = selection.current;
    void unwrap(window.mediadesk.radar.get(radarReferenceId)).then((reference) => {
      if (pending && selection.current === initial) selectReference(reference, true);
    }).catch((error) => {
      if (pending && selection.current === initial) setOpenError(errorMessage(error));
    }).finally(() => {
      if (pending) clearRadarReference();
    });
    return () => { pending = false; };
  }, [radarReferenceId, clearRadarReference, selectReference]);

  const clearFilters = () => {
    setKeyword('');
    setSource('all');
    setStarredOnly(false);
    setLowFansOnly(false);
    setSort('latest');
  };

  const buildRadarFilter = (): Record<string, unknown> => ({
    ...(keyword.trim().length === 0 ? {} : { keyword: keyword.trim() }),
    ...(source === 'archive' ? { archived: true } : source === 'all' ? {} : { source }),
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
        else if (!active.pinned) selectReference(null);
      } else if (!autoPicked.current && !radarReferenceId && list.length > 0) {
        autoPicked.current = true;
        selectReference(list[0]);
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
  }, [keyword, source, starredOnly, lowFansOnly, sort, selectReference, radarReferenceId]);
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

  const autoTranscript = async (): Promise<void> => {
    if (selected === null) return;
    const active = selection.current;
    setBusy('transcript');
    try {
      const result = await unwrap(window.mediadesk.radar.autoTranscript({ referenceId: selected.id }));
      if (active !== selection.current) return;
      setSelected(result.reference);
      setReferences((items) => items.map((item) => (item.id === selected.id ? result.reference : item)));
      toast.notify(
        result.reused ? '这条素材已有逐字稿。' : `已自动抓取并转写逐字稿（${result.chars} 字），可以开始拆解了。`,
        'success',
      );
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
    requestAnimationFrame(() => (trigger ?? searchRef.current)?.focus({ preventScroll: true }));
  };

  const searchReady = deepseek !== null && deepseek.enabled && deepseek.keyConfigured;

  return (
    <div
      data-testid="page-radar"
      className="radar-page"
      onKeyDown={(event) => {
        if (selected && event.key === 'Escape' && !event.nativeEvent.isComposing
            && !event.currentTarget.querySelector('dialog[open]') && !(event.target instanceof HTMLInputElement) && !(event.target instanceof HTMLTextAreaElement)) {
          event.preventDefault();
          closeDetail();
        }
      }}
    >
      <PageHeader
        title="选题与拆解"
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => setPage('creators')}>对标账号</Button>
            <details className="radar-import-menu">
              <summary className="btn btn-secondary btn-sm">导入 <Icon name="chevron-right" size={12} /></summary>
              <div className="radar-import-actions">
                {fileImport.controls}
                <Button variant="secondary" size="sm" onClick={() => setShowUrl(true)}>抓取网页</Button>
              </div>
            </details>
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

      {openError && <p className="workflow-note" role="alert">作品详情未能打开：{openError}</p>}
      {fileImport.notice}
      {importSummary && <div role="status" className="workflow-note">
        {importSummary}
        <Button variant="ghost" size="sm" onClick={() => setImportSummary('')}>收起</Button>
      </div>}
      <RadarFilters model={{ searchRef, keyword, setKeyword, source, setSource, SOURCE_LABELS, sort, setSort, starredOnly, setStarredOnly, lowFansOnly, setLowFansOnly, filterActive, clearFilters, searchReady, setShowSearch, setPage }} />

      <div className="radar-board" data-reading={selected !== null}>
      <RadarReferenceList model={{ source, loading, references, radarHasMore, listError, refreshList, keyword, starredOnly, lowFansOnly, filterActive, clearFilters, setShowText, selected, selectReference, pendingStars, toggleStar, sourceName, metric, loadMoreRadar }} />

      {selected === null ? (
        <div className="radar-guide">
          <Icon name="radar" size={31} />
          <h2>挑一条作品，开始拆解</h2>
          <Button size="sm" variant="secondary" onClick={() => setPage('creators')}>从自选账号找作品</Button>
        </div>
      ) : (
        <RadarReferenceReader key={selected.id} model={{ selected, pendingStars, toggleStar, closeDetail, sourceName, metric, angles, angleError, loadingAngles, busy, extractAngles, setAngleDraft, EMPTY_ANGLE_DRAFT, loadAngles, projects, openStudio, setPreview, setPendingDelete, deconstruct, DeconstructView, navigateToBreakdown, runDeepBreakdown, runPlaybook, autoTranscript, playbook, viralType, setViralType, viralProduct, setViralProduct, generateViralCopy }} />
      )}
      </div>

      {showUrl ? (
        <RadarLinkImportDialog model={{ setShowUrl, busy, importUrl, urlInput, setUrlInput }} />
      ) : null}

      {showText ? (
        <RadarTextImportDialog model={{ setShowText, busy, importText, textTitle, setTextTitle, textBody, setTextBody }} />
      ) : null}

      {showSearch ? (
        <RadarSearchDialog model={{ setShowSearch, searching, searchPicked, importPicked, searchQuery, setSearchQuery, runSearch, searchResults, setSearchPicked }} />
      ) : null}

      {viralResult !== null ? (
        <RadarGeneratedDraftDialog model={{ viralResult, setViralResult, openStudio }} />
      ) : null}

      {preview && selected && (
        <RadarProjectPreviewDialog model={{ busy, setPreview, actionBlocked, preview, createProjectFromAngle, changedNotice, selected }} />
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
        <RadarAngleEditor model={{ angleDraft, busy, setAngleDraft, actionBlocked, saveAngle, changedNotice, selected }} />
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
