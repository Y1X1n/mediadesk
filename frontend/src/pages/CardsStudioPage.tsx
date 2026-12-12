import '../styles/workflows.css';
import '../styles/cardStudio.css';
import { useApp } from '../state/AppContext';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CardDeckDto,
  CardDeckSummaryDto,
  CardExportResultDto,
  CardSlideDto,
  IpcResult,
} from '../shared/types';
import { formatDateTime } from '../shared/types';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { ApiError, errorMessage, unwrap } from '../lib/api';

const THEMES = [
  { id: 'editorial_paper', label: '纸感杂志' },
  { id: 'swiss_minimal', label: '瑞士极简' },
  { id: 'warm_spark', label: '暖橙笔记' },
  { id: 'ink_tech', label: '墨黑极客' },
  { id: 'fresh_tutorial', label: '清爽教程' },
];

// The Go dispatcher uses object arguments and a revision identifying the text and design.
type GoDeck = CardDeckDto & { revision: string };
type CardRequest = { id: string; expectedRevision: string };
type GoDeckInput = { themeId: string; slides: CardSlideDto[] };
type Download = Omit<CardExportResultDto, 'pngBytes'> & { zipData: string };
const cards = window.mediadesk.cards as unknown as {
  list(): Promise<IpcResult<GoDeck[]>>;
  get(id: string): Promise<IpcResult<GoDeck>>;
  create(
    input: GoDeckInput & { title: string; projectId?: string | null; accountId?: string | null },
  ): Promise<IpcResult<GoDeck>>;
  update(input: GoDeckInput & CardRequest): Promise<IpcResult<GoDeck>>;
  preview(input: GoDeckInput & { id: string }): Promise<IpcResult<{ html: string }>>;
  generate(input: {
    deckId: string;
    expectedRevision: string;
    sourceText: string;
    count: 4 | 6 | 8;
  }): Promise<IpcResult<GoDeck>>;
  exportPng(input: CardRequest & { downloadZip: true }): Promise<IpcResult<Download>>;
  exportMarkdown(input: CardRequest): Promise<IpcResult<{ markdown: string }>>;
  delete(input: CardRequest): Promise<IpcResult<unknown>>;
};

function version(deck: GoDeck): CardRequest {
  return { id: deck.id, expectedRevision: deck.revision };
}

// Only page positions go into tab storage. Edits stay in this window's memory.
const drafts = new Map<string, GoDeckInput & { base: GoDeck }>();
let writing: Promise<void> | undefined;
function warnOnLeave(event: BeforeUnloadEvent) {
  if (drafts.size || writing) event.preventDefault();
}
function guardEdits() {
  if (drafts.size || writing) window.addEventListener('beforeunload', warnOnLeave);
  else window.removeEventListener('beforeunload', warnOnLeave);
}
function position(key: string, value?: string) {
  try {
    if (value !== undefined) sessionStorage.setItem('cards:v1:' + key, value);
    return sessionStorage.getItem('cards:v1:' + key);
  } catch {
    return null;
  }
}

function download(title: string, suffix: 'md' | 'zip', blob: Blob) {
  const safe = Array.from(
    title
      .normalize()
      .replace(/[^\p{L}\p{N} _-]+/gu, '-')
      .trim(),
  )
    .slice(0, 60)
    .join('');
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = '贴图-' + (safe || '作品') + '.' + suffix;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function content(themeId: string, slides: CardSlideDto[]): GoDeckInput {
  return {
    themeId,
    slides: slides.map((slide) => ({
      ...slide,
      bullets: (slide.bullets ?? []).filter((line) => line.trim()),
    })),
  };
}

function checked(input: GoDeckInput): GoDeckInput {
  for (const [i, slide] of input.slides.entries()) {
    if (Array.from(slide.heading).length > 24)
      throw new Error('第 ' + (i + 1) + ' 张主标题超过 24 字，请精简后再保存。');
    if (slide.bullets.length > 5)
      throw new Error('第 ' + (i + 1) + ' 张超过 5 个要点，请分到下一张。');
  }
  return input;
}

function describeDeck(deck: CardDeckDto): CardDeckSummaryDto {
  const { id, title, projectId, themeId, updatedAt, exportDirRelPath } = deck;
  return {
    id,
    title,
    projectId,
    themeId,
    updatedAt,
    exportDirRelPath,
    slideCount: deck.slides.length,
  };
}

function makeSlide(index: number, heading = ''): CardSlideDto {
  return {
    index,
    id: '',
    kind: index === 1 ? 'cover' : 'step',
    kicker: index === 1 ? 'COVER' : `STEP ${String(index - 1).padStart(2, '0')}`,
    heading,
    body: '',
    bullets: [],
    highlightBox: '',
    footnote: '',
  };
}

function SavedSlide({ html, index }: { html: string; index: number }): ReactNode {
  const frame = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  useEffect(() => {
    if (!frame.current) return;
    const observer = new ResizeObserver(([item]) => setScale(item.contentRect.width / 540));
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);
  // Go renders the full deck. Select only the current 540×720 page before scaling it.
  const page = html.replace(
    '</head>',
    `<style>body>.card:not(:nth-child(${index + 1})){display:none;}</style></head>`,
  );
  return (
    <div className="saved-slide" ref={frame}>
      <iframe
        title="卡片预览"
        className="card-frame"
        sandbox=""
        srcDoc={page}
        style={{ transform: `scale(${scale})` }}
        data-testid="cards-preview"
      />
    </div>
  );
}

export function CardsStudioPage(): ReactNode {
  const toast = useToast();
  const { activeProjectId, visibleProjects } = useApp();
  const [decks, setDecks] = useState<CardDeckSummaryDto[]>([]);
  const [deck, setDeck] = useState<GoDeck | null>(null);
  const [slides, setSlides] = useState<CardSlideDto[]>([]);
  const [themeId, setThemeId] = useState('editorial_paper');
  const [activeIndex, setActiveIndex] = useState(0);
  const [listError, setListError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const requestId = useRef(0);
  const dirty = deck !== null && (slides !== deck.slides || themeId !== deck.themeId);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState('');
  const [conflict, setConflict] = useState(false);
  const [exportResult, setExportResult] = useState<Omit<Download, 'zipData'> | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [createTitle, setCreateTitle] = useState('');
  const [createCount, setCreateCount] = useState(4);
  const [createProject, setCreateProject] = useState('');
  const [sources, setSources] = useState<Record<string, string>>({});
  const genText = deck ? (sources[deck.id] ?? '') : '';
  const setGenText = (value: string) => {
    if (deck) setSources((all) => ({ ...all, [deck.id]: value }));
  };
  const [genCount, setGenCount] = useState<4 | 6 | 8>(4);

  const input = useMemo(
    () => deck && { id: deck.id, ...content(themeId, slides) },
    [deck, themeId, slides],
  );
  const [preview, setPreview] = useState<{ input: typeof input; html?: string; error?: string }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!input) return;
    let stale = false;
    const timer = window.setTimeout(
      () => {
        void unwrap(cards.preview(input)).then(
          ({ html }) => {
            if (!stale) setPreview({ input, html });
          },
          (error) => {
            if (!stale) setPreview({ input, error: errorMessage(error) });
          },
        );
      },
      dirty ? 140 : 0,
    );
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [input, retry, dirty]);
  const currentPreview = preview?.input === input ? preview : undefined;
  const shownHtml =
    currentPreview?.html ?? (preview?.input?.id === deck?.id ? preview?.html : undefined);

  useEffect(() => {
    if (!deck) return;
    position('selected', deck.id);
    position(deck.id, String(activeIndex));
    if (dirty) drafts.set(deck.id, { base: deck, themeId, slides });
    else drafts.delete(deck.id);
    guardEdits();
  }, [deck, activeIndex, dirty, slides, themeId]);

  const showDeck = useCallback((next: GoDeck, index?: number) => {
    const restored = drafts.get(next.id);
    const items = restored?.slides ?? next.slides;
    const page = index ?? Number(position(next.id));
    setPreview(undefined);
    setDeck(restored?.base ?? next);
    setSlides(items);
    setThemeId(restored?.themeId ?? next.themeId);
    setActiveIndex(Number.isInteger(page) ? Math.max(0, Math.min(page, items.length - 1)) : 0);
    setExportResult(null);
    setConflict(!!restored && restored.base.revision !== next.revision);
    setFailure('');
    setDecks((values) => [describeDeck(next), ...values.filter((item) => item.id !== next.id)]);
    position('selected', next.id);
  }, []);

  const loadDecks = useCallback(async () => {
    const request = ++requestId.current;
    setListError('');
    setLoaded(false);
    try {
      // Returning from another page must wait for the previous window-local save.
      if (writing) await writing;
      if (request !== requestId.current) return;
      const list = await unwrap(cards.list());
      if (request !== requestId.current) return;
      setLoaded(true);
      setDecks(list.map(describeDeck));
      const selected = position('selected');
      const initial = list.find((d) => d.id === selected) ?? list[0];
      if (initial) showDeck(initial);
      else setDeck(null);
    } catch (error) {
      if (request === requestId.current) {
        setLoaded(true);
        setListError(errorMessage(error));
      }
    }
  }, [showDeck]);

  useEffect(() => {
    void loadDecks();
    return () => {
      ++requestId.current;
    };
  }, [loadDecks]);

  const run = (kind: string, action: () => Promise<void>): void => {
    if (writing || busy) return;
    setBusy(kind);
    setFailure('');
    writing = Promise.resolve()
      .then(action)
      .catch((error) => {
        if (error instanceof ApiError && error.code === 'ERR_CONFLICT') {
          setConflict(true);
          setConfirmDelete(false);
        } else {
          setFailure(errorMessage(error));
          toast.notify(errorMessage(error), 'error');
        }
      })
      .finally(() => {
        writing = undefined;
        guardEdits();
        setBusy(null);
      });
    guardEdits();
  };

  const loadDeck = (id: string, reload = false) => {
    if (!reload && id === deck?.id) return;
    if (reload && dirty && !window.confirm('放弃当前修改，重新读取已保存的整组贴图吗？')) return;
    run('load', async () => {
      const next = await unwrap(cards.get(id));
      if (reload) drafts.delete(id);
      showDeck(next);
    });
  };

  const saveChanges = async (current: GoDeck): Promise<GoDeck> => {
    if (!dirty) return current;
    const next = await unwrap(
      cards.update({ ...version(current), ...checked(content(themeId, slides)) }),
    );
    drafts.delete(current.id);
    showDeck(next, activeIndex);
    return next;
  };

  const newDeck = () => {
    setCreateProject(visibleProjects.find((p) => p.id === activeProjectId)?.id ?? '');
    setShowCreate(true);
  };

  const createDeck = () =>
    run('create', async () => {
      if (!createTitle.trim()) throw new Error('请填写贴图标题。');
      const created = await unwrap(
        cards.create({
          title: createTitle.trim(),
          projectId: createProject || null,
          themeId: 'editorial_paper',
          slides: Array.from({ length: createCount }, (_, i) =>
            makeSlide(i + 1, i === 0 ? createTitle.trim() : ''),
          ),
        }),
      );
      setShowCreate(false);
      setCreateTitle('');
      showDeck(created, 0);
      toast.notify('贴图作品已创建。', 'success');
    });

  const saveCopy = () =>
    run('copy', async () => {
      if (!deck) return;
      const created = await unwrap(
        cards.create({
          title: deck.title + ' · 副本',
          projectId: deck.projectId,
          accountId: deck.accountId,
          ...checked(content(themeId, slides)),
        }),
      );
      drafts.delete(deck.id);
      showDeck(created, activeIndex);
      toast.notify('已另存副本，原作品未变动。', 'success');
    });

  const generate = () => {
    if (!deck) return;
    if (Array.from(genText.trim()).length < 20) {
      toast.notify('请粘贴至少 20 字源稿。', 'error');
      return;
    }
    if (!window.confirm('AI 拆卡会替换本组全部卡片及未保存修改，并写入新内容。确定继续吗？'))
      return;
    run('generate', async () => {
      const next = await unwrap(
        cards.generate({
          deckId: deck.id,
          expectedRevision: deck.revision,
          sourceText: genText.trim(),
          count: genCount,
        }),
      );
      drafts.delete(deck.id);
      showDeck(next, 0);
      setGenText('');
      toast.notify('拆卡已保存。', 'success');
    });
  };

  const exportPng = () =>
    run('export', async () => {
      if (!deck) return;
      const current = await saveChanges(deck);
      const { zipData, ...result } = await unwrap(
        cards.exportPng({ ...version(current), downloadZip: true }),
      );
      const bytes = Uint8Array.from(atob(zipData), (c) => c.charCodeAt(0));
      download(current.title, 'zip', new Blob([bytes], { type: 'application/zip' }));
      setExportResult(result);
      toast.notify('已导出 ' + result.files.length + ' 张 PNG，并发起 ZIP 下载。', 'success');
    });

  const exportMarkdown = () =>
    run('export-md', async () => {
      if (!deck) return;
      const current = await saveChanges(deck);
      const { markdown } = await unwrap(cards.exportMarkdown(version(current)));
      download(current.title, 'md', new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
      toast.notify('已发起 Markdown 下载。', 'success');
    });

  const removeDeck = () =>
    run('delete', async () => {
      if (!deck) return;
      await unwrap(cards.delete(version(deck)));
      drafts.delete(deck.id);
      setConfirmDelete(false);
      const list = await unwrap(cards.list());
      setDecks(list.map(describeDeck));
      if (list[0]) showDeck(list[0]);
      else setDeck(null);
      toast.notify('贴图作品已删除。', 'success');
    });

  const updateSlide = (patch: Partial<CardSlideDto>): void => {
    setSlides((current) =>
      current.map((slide, index) => (index === activeIndex ? { ...slide, ...patch } : slide)),
    );
  };

  const moveSlide = (direction: -1 | 1): void => {
    const target = activeIndex + direction;
    if (target < 0 || target >= slides.length) return;
    const next = [...slides];
    const current = next[activeIndex];
    const other = next[target];
    if (current === undefined || other === undefined) return;
    setPreview(undefined);
    next[activeIndex] = other;
    next[target] = current;
    setSlides(next.map((slide, index) => ({ ...slide, index: index + 1 })));
    setActiveIndex(target);
  };

  const active = slides[activeIndex] ?? null;

  return (
    <div
      data-testid="page-cards"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <PageHeader
        title="贴图制作"
        subtitle="编排 3:4 图文卡片。文字、主题与顺序实时预览，导出前自动保存。"
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={deck === null || busy !== null || conflict || !!listError || !loaded}
              data-testid="cards-export"
              onClick={() => void exportPng()}
            >
              {busy === 'export' ? '导出中…' : '导出 PNG 压缩包'}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={deck === null || busy !== null || conflict || !!listError || !loaded}
              data-testid="cards-export-md"
              onClick={() => void exportMarkdown()}
            >
              {busy === 'export-md' ? '导出中…' : '导出 Markdown'}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={deck === null || busy !== null || conflict || !!listError || !loaded}
              data-testid="cards-delete"
              onClick={() => setConfirmDelete(true)}
            >
              删除贴图
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={busy !== null || !loaded}
              onClick={newDeck}
            >
              新建贴图
            </Button>
          </>
        }
      />
      <div
        className="page-canvas decks-split"
        style={{ display: 'flex', minHeight: 0, padding: '4px 24px 24px' }}
      >
        <aside className="creator-list" style={{ width: 250 }}>
          <div className="section-title">贴图作品</div>
          {decks.length === 0 ? (
            <div className="text-xs muted">还没有贴图作品。</div>
          ) : (
            decks.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`creator-item${deck !== null && item.id === deck.id ? ' is-active' : ''}`}
                aria-pressed={deck?.id === item.id}
                disabled={busy !== null}
                onClick={() => void loadDeck(item.id)}
              >
                <span className="creator-item-main">
                  <span className="creator-name">{item.title}</span>
                  {item.projectId && (
                    <span className="creator-meta">
                      项目：
                      {visibleProjects.find((p) => p.id === item.projectId)?.title ?? '已关联'}
                    </span>
                  )}
                  <span className="creator-meta">
                    {(item.id === deck?.id ? dirty : drafts.has(item.id)) ? '未保存 · ' : ''}
                    {item.slideCount} 张 · {formatDateTime(item.updatedAt)}
                  </span>
                </span>
              </button>
            ))
          )}
        </aside>
        <section className="creator-detail">
          {!loaded ? (
            <p role="status">正在读取贴图…</p>
          ) : listError ? (
            <EmptyState
              icon="grid"
              title="暂时无法读取贴图"
              description={listError}
              action={<Button onClick={() => void loadDecks()}>重试</Button>}
            />
          ) : deck === null ? (
            <EmptyState
              icon="grid"
              title="新建一份 3:4 贴图"
              description="选择 1、4、6 或 8 张开始排版；可手动写入，也可以从文案拆卡。"
              action={
                <Button variant="primary" disabled={busy !== null || !loaded} onClick={newDeck}>
                  新建贴图
                </Button>
              }
            />
          ) : (
            <>
              <div className="row-between">
                <div className="discover-tabs" style={{ marginBottom: 0 }}>
                  {THEMES.map((theme) => (
                    <button
                      key={theme.id}
                      type="button"
                      className={`chip${themeId === theme.id ? ' is-on' : ''}`}
                      aria-pressed={themeId === theme.id}
                      disabled={busy !== null}
                      onClick={() => setThemeId(theme.id)}
                    >
                      {theme.label}
                    </button>
                  ))}
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy !== null || !dirty || conflict}
                  onClick={() =>
                    run('save', async () => {
                      await saveChanges(deck);
                      toast.notify('贴图已保存。', 'success');
                    })
                  }
                >
                  {busy === 'save' ? '保存中…' : '保存贴图'}
                </Button>
              </div>
              <div className="slide-status" role="status">
                <strong>{deck.title}</strong> · 第 {activeIndex + 1}/{slides.length} 张
                <span>
                  {dirty
                    ? currentPreview
                      ? '草稿预览 · 尚未保存'
                      : '正在更新预览 · 尚未保存'
                    : '已保存'}
                </span>
                {dirty && !conflict && (
                  <button
                    className="card-restore"
                    disabled={busy !== null}
                    onClick={() => loadDeck(deck.id, true)}
                  >
                    还原
                  </button>
                )}
              </div>
              {conflict && (
                <div className="card-notice" role="alert">
                  <strong>另一处已更新，未覆盖原作。</strong> 当前内容可另存为副本。
                  <Button size="sm" disabled={busy !== null} onClick={saveCopy}>
                    另存副本
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy !== null}
                    onClick={() => loadDeck(deck.id, true)}
                  >
                    读取最新版
                  </Button>
                </div>
              )}
              {failure && (
                <div className="card-notice" role="alert">
                  {failure}
                </div>
              )}
              {(exportResult || deck.exportDirRelPath) && (
                <details className="card-output" data-testid="cards-last-output">
                  <summary>
                    {exportResult && !dirty ? '本版' : '上次'} PNG 导出 · 查看工作区位置
                  </summary>
                  <div>{exportResult?.absoluteDir ?? deck.exportDirRelPath}</div>
                </details>
              )}
              <div className="cards-layout" inert={busy !== null} aria-busy={busy !== null}>
                <div className="cards-slides">
                  {slides.map((slide, index) => (
                    <button
                      key={slide.id || index}
                      type="button"
                      className={`cards-slide-item${index === activeIndex ? ' is-active' : ''}`}
                      aria-pressed={index === activeIndex}
                      onClick={() => setActiveIndex(index)}
                    >
                      <span className="cards-slide-no">P{String(index + 1).padStart(2, '0')}</span>
                      <span className="cards-slide-title">{slide.heading || '（未填写标题）'}</span>
                      <span className="text-xs muted">
                        {{
                          cover: '封面',
                          step: '步骤',
                          list: '清单',
                          quote: '引用',
                          summary: '总结',
                        }[slide.kind] ?? slide.kind}
                      </span>
                    </button>
                  ))}
                  <div className="row" style={{ marginTop: 8 }}>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={activeIndex === 0}
                      onClick={() => moveSlide(-1)}
                    >
                      上移
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={activeIndex >= slides.length - 1}
                      onClick={() => moveSlide(1)}
                    >
                      下移
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setSlides([...slides, makeSlide(slides.length + 1)]);
                        setActiveIndex(slides.length);
                      }}
                    >
                      加一张
                    </Button>
                  </div>
                  <details className="field card-ai">
                    <summary>从文案拆卡</summary>
                    <label className="field-label" htmlFor="slide-field-0">
                      AI 拆卡源稿
                    </label>
                    <textarea
                      id="slide-field-0"
                      className="textarea"
                      rows={4}
                      value={genText}
                      onChange={(event) => setGenText(event.target.value)}
                      placeholder="粘贴文案，AI 拆成 4/6/8 张卡片"
                    />
                    <div className="row">
                      <select
                        className="select"
                        style={{ width: 90 }}
                        aria-label="AI 拆卡数量"
                        value={genCount}
                        onChange={(event) => setGenCount(Number(event.target.value) as 4 | 6 | 8)}
                      >
                        <option value={4}>4 张</option>
                        <option value={6}>6 张</option>
                        <option value={8}>8 张</option>
                      </select>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busy !== null || conflict}
                        onClick={() => void generate()}
                      >
                        {busy === 'generate' ? '拆卡中…' : 'AI 拆卡'}
                      </Button>
                    </div>
                  </details>
                </div>
                <div className="cards-preview" aria-busy={!currentPreview}>
                  {currentPreview?.error ? (
                    <div className="trend-empty" role="alert">
                      {currentPreview.error}
                      <Button
                        onClick={() => {
                          setPreview(undefined);
                          setRetry((n) => n + 1);
                        }}
                      >
                        重试预览
                      </Button>
                    </div>
                  ) : !active ? (
                    <div className="trend-empty">添加一张卡片开始排版</div>
                  ) : !shownHtml ? (
                    <div className="trend-empty" role="status">
                      正在渲染预览…
                    </div>
                  ) : (
                    <SavedSlide html={shownHtml} index={activeIndex} />
                  )}
                </div>
                <div className="cards-fields">
                  {active === null ? (
                    <div className="text-xs muted">选择一张卡片。</div>
                  ) : (
                    <>
                      <div className="field">
                        <label className="field-label" htmlFor="slide-field-1">
                          页眉
                        </label>
                        <input
                          id="slide-field-1"
                          className="input"
                          value={active.kicker}
                          onChange={(event) => updateSlide({ kicker: event.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label" htmlFor="slide-field-2">
                          主标题（{Array.from(active.heading).length}/24 字）
                        </label>
                        <textarea
                          id="slide-field-2"
                          className="textarea"
                          rows={2}
                          value={active.heading}
                          onChange={(event) => updateSlide({ heading: event.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label" htmlFor="slide-field-3">
                          正文
                        </label>
                        <textarea
                          id="slide-field-3"
                          className="textarea"
                          rows={3}
                          value={active.body}
                          onChange={(event) => updateSlide({ body: event.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label" htmlFor="slide-field-4">
                          要点（每行一条，{(active.bullets ?? []).filter((s) => s.trim()).length}
                          /5）
                        </label>
                        <textarea
                          id="slide-field-4"
                          className="textarea"
                          rows={4}
                          value={(active.bullets ?? []).join('\n')}
                          onChange={(event) =>
                            updateSlide({
                              bullets: event.target.value.split(/\r?\n/),
                            })
                          }
                        />
                      </div>
                      <div className="field">
                        <label className="field-label" htmlFor="slide-field-5">
                          高亮总结框
                        </label>
                        <textarea
                          id="slide-field-5"
                          className="textarea"
                          rows={2}
                          value={active.highlightBox}
                          onChange={(event) => updateSlide({ highlightBox: event.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label" htmlFor="slide-field-6">
                          页脚角注
                        </label>
                        <input
                          id="slide-field-6"
                          className="input"
                          value={active.footnote}
                          onChange={(event) => updateSlide({ footnote: event.target.value })}
                        />
                      </div>
                      <div className="field-hint">
                        PNG 每张 1080 × 1440，按页码打包。导出时先保存整组。
                      </div>
                    </>
                  )}
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      {confirmDelete && deck !== null ? (
        <Modal
          title="删除贴图作品"
          onClose={() => setConfirmDelete(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
                取消
              </Button>
              <Button
                variant="primary"
                disabled={busy === 'delete'}
                onClick={() => void removeDeck()}
              >
                {busy === 'delete' ? '删除中…' : '确认删除'}
              </Button>
            </>
          }
        >
          <p className="text-sm">
            将永久删除贴图「{deck.title}」及其全部卡片，此操作不可恢复。已导出的 PNG 文件不受影响。
          </p>
        </Modal>
      ) : null}

      {showCreate ? (
        <Modal
          title="新建贴图作品"
          onClose={() => setShowCreate(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setShowCreate(false)}>
                取消
              </Button>
              <Button
                variant="primary"
                disabled={busy !== null || !createTitle.trim()}
                onClick={() => void createDeck()}
              >
                创建
              </Button>
            </>
          }
        >
          <div className="field">
            <label className="field-label" htmlFor="slide-field-7">
              标题
            </label>
            <input
              id="slide-field-7"
              className="input"
              value={createTitle}
              onChange={(event) => setCreateTitle(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="card-project">
              关联项目
            </label>
            <select
              id="card-project"
              className="select"
              value={createProject}
              onChange={(e) => setCreateProject(e.target.value)}
            >
              <option value="">不关联项目</option>
              {visibleProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="field-label" htmlFor="slide-field-8">
              初始卡片数量
            </label>
            <select
              id="slide-field-8"
              className="select"
              value={createCount}
              onChange={(event) => setCreateCount(Number(event.target.value))}
            >
              <option value={1}>1 张（单卡）</option>
              <option value={4}>4 张</option>
              <option value={6}>6 张</option>
              <option value={8}>8 张</option>
            </select>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
