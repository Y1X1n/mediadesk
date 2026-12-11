import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import type {
  CardDeckDto,
  CardDeckSummaryDto,
  CardExportResultDto,
  CardSlideDto,
} from '../shared/types';
import { formatDateTime } from '../shared/types';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';

const THEMES = [
  { id: 'editorial_paper', label: '纸感杂志' },
  { id: 'swiss_minimal', label: '瑞士极简' },
  { id: 'warm_spark', label: '暖橙笔记' },
  { id: 'ink_tech', label: '墨黑极客' },
  { id: 'clean_tutorial', label: '清爽教程' },
];

export function CardsStudioPage(): ReactNode {
  const toast = useToast();
  const [decks, setDecks] = useState<CardDeckSummaryDto[]>([]);
  const [deck, setDeck] = useState<CardDeckDto | null>(null);
  const [slides, setSlides] = useState<CardSlideDto[]>([]);
  const [themeId, setThemeId] = useState('editorial_paper');
  const [activeIndex, setActiveIndex] = useState(0);
  const [previewHtml, setPreviewHtml] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [exportResult, setExportResult] = useState<CardExportResultDto | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [createTitle, setCreateTitle] = useState('');
  const [createCount, setCreateCount] = useState(4);
  const [genText, setGenText] = useState('');
  const [genCount, setGenCount] = useState<4 | 6 | 8>(4);

  const loadDeck = useCallback(
    async (id: string) => {
      setBusy('load');
      try {
        const next = await unwrap(window.mediadesk.cards.get(id));
        setDeck(next);
        setSlides(next.slides);
        setThemeId(next.themeId);
        setActiveIndex(0);
        setExportResult(null);
        const preview = await unwrap(window.mediadesk.cards.preview({ deckId: id, slideIndex: 0 }));
        setPreviewHtml(preview.html);
      } catch (error) {
        toast.notify(errorMessage(error), 'error');
      } finally {
        setBusy(null);
      }
    },
    [toast],
  );

  const loadDecks = useCallback(async () => {
    try {
      const list = await unwrap(window.mediadesk.cards.list());
      setDecks(list);
      const first = list[0];
      if (first !== undefined) {
        await loadDeck(first.id);
      }
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  }, [loadDeck, toast]);

  useEffect(() => {
    void loadDecks();
    // 初始化一次；后续通过选择/新建刷新。
  }, [loadDecks]);

  const refreshPreview = async (index = activeIndex): Promise<void> => {
    if (deck === null) return;
    try {
      const preview = await unwrap(
        window.mediadesk.cards.preview({ deckId: deck.id, slideIndex: index }),
      );
      setPreviewHtml(preview.html);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const persist = async (patch?: {
    title?: string;
    themeId?: string;
    slides?: CardSlideDto[];
  }): Promise<void> => {
    if (deck === null) return;
    setBusy('save');
    try {
      const next = await unwrap(
        window.mediadesk.cards.update(deck.id, {
          themeId: patch?.themeId ?? themeId,
          ...(patch?.title === undefined ? {} : { title: patch.title }),
          slides: patch?.slides ?? slides,
        }),
      );
      setDeck(next);
      setSlides(next.slides);
      setThemeId(next.themeId);
      await refreshPreview();
      setDecks((current) =>
        current.map((item) =>
          item.id === next.id
            ? {
                ...item,
                title: next.title,
                themeId: next.themeId,
                slideCount: next.slides.length,
                updatedAt: next.updatedAt,
              }
            : item,
        ),
      );
      toast.notify('贴图已保存。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const createDeck = async (): Promise<void> => {
    if (createTitle.trim().length === 0) {
      toast.notify('请填写贴图标题。', 'error');
      return;
    }
    setBusy('create');
    try {
      const created = await unwrap(
        window.mediadesk.cards.create({ title: createTitle.trim(), slideCount: createCount }),
      );
      setShowCreate(false);
      setCreateTitle('');
      await loadDecks();
      await loadDeck(created.id);
      toast.notify('贴图作品已创建。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const generate = async (): Promise<void> => {
    if (deck === null) return;
    if (genText.trim().length < 20) {
      toast.notify('请粘贴至少 20 字源稿。', 'error');
      return;
    }
    setBusy('generate');
    try {
      const next = await unwrap(
        window.mediadesk.cards.generate({
          deckId: deck.id,
          sourceText: genText.trim(),
          count: genCount,
        }),
      );
      setDeck(next);
      setSlides(next.slides);
      setActiveIndex(0);
      await refreshPreview(0);
      setGenText('');
      toast.notify(`已生成 ${next.slides.length} 张卡片。`, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const exportPng = async (): Promise<void> => {
    if (deck === null) return;
    setBusy('export');
    try {
      await persist();
      const result = await unwrap(window.mediadesk.cards.exportPng(deck.id));
      setExportResult(result);
      toast.notify(`已导出 ${result.files.length} 个文件到 ${result.dirRelPath}`, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const exportMarkdown = async (): Promise<void> => {
      if (deck === null) return;
      setBusy('export-md');
      try {
        await persist();
        const result = await unwrap(window.mediadesk.cards.exportMarkdown(deck.id));
        const blob = new Blob([result.markdown], { type: 'text/markdown;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `${deck.title || '贴图'}.md`;
        anchor.click();
        URL.revokeObjectURL(url);
        toast.notify('Markdown 已下载。', 'success');
      } catch (error) {
        toast.notify(errorMessage(error), 'error');
      } finally {
        setBusy(null);
      }
    };

    const removeDeck = async (): Promise<void> => {
      if (deck === null) return;
      setBusy('delete');
      try {
        await unwrap(window.mediadesk.cards.delete(deck.id));
        setConfirmDelete(false);
        const list = await unwrap(window.mediadesk.cards.list());
        setDecks(list);
        const first = list[0];
        if (first === undefined) {
          setDeck(null);
          setSlides([]);
          setPreviewHtml('');
          setExportResult(null);
        } else {
          await loadDeck(first.id);
        }
        toast.notify('贴图作品已删除。', 'success');
      } catch (error) {
        toast.notify(errorMessage(error), 'error');
      } finally {
        setBusy(null);
      }
    };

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
        subtitle="3:4 小绿书多图卡片 · 5 套写死模板 · 1080×1440 真 PNG"
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={deck === null || busy === 'export'}
              data-testid="cards-export"
              onClick={() => void exportPng()}
            >
              {busy === 'export' ? '导出中…' : '导出 1080×1440 PNG'}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={deck === null || busy === 'export-md'}
              data-testid="cards-export-md"
              onClick={() => void exportMarkdown()}
            >
              {busy === 'export-md' ? '导出中…' : '导出 Markdown'}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={deck === null || busy === 'delete'}
              data-testid="cards-delete"
              onClick={() => setConfirmDelete(true)}
            >
              删除贴图
            </Button>
            <Button variant="primary" size="sm" onClick={() => setShowCreate(true)}>
              新建贴图
            </Button>
          </>
        }
      />
      <div
        className="page-canvas"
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
                onClick={() => void loadDeck(item.id)}
              >
                <span className="creator-item-main">
                  <span className="creator-name">{item.title}</span>
                  <span className="creator-meta">
                    {item.slideCount} 张 · {formatDateTime(item.updatedAt)}
                  </span>
                </span>
              </button>
            ))
          )}
        </aside>
        <section className="creator-detail">
          {deck === null ? (
            <EmptyState
              icon="grid"
              title="新建一份 3:4 贴图"
              description="编辑 5 套模板、AI 拆卡并导出 1080×1440 真 PNG。"
              action={
                <Button variant="primary" onClick={() => setShowCreate(true)}>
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
                      onClick={() => {
                        setThemeId(theme.id);
                        void persist({ themeId: theme.id });
                      }}
                    >
                      {theme.label}
                    </button>
                  ))}
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy === 'save'}
                  onClick={() => void persist()}
                >
                  {busy === 'save' ? '保存中…' : '保存贴图'}
                </Button>
              </div>
              <div className="cards-layout">
                <div className="cards-slides">
                  {slides.map((slide, index) => (
                    <button
                      key={slide.id || index}
                      type="button"
                      className={`cards-slide-item${index === activeIndex ? ' is-active' : ''}`}
                      onClick={() => {
                        setActiveIndex(index);
                        void refreshPreview(index);
                      }}
                    >
                      <span className="cards-slide-no">P{String(index + 1).padStart(2, '0')}</span>
                      <span className="cards-slide-title">{slide.heading || '（未填写标题）'}</span>
                      <span className="text-xs muted">{slide.kind}</span>
                    </button>
                  ))}
                  <div className="row" style={{ marginTop: 8 }}>
                    <Button variant="ghost" size="sm" onClick={() => moveSlide(-1)}>
                      上移
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => moveSlide(1)}>
                      下移
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        const next = [
                          ...slides,
                          {
                            id: '',
                            index: slides.length + 1,
                            kind: 'step' as const,
                            kicker: `STEP ${String(slides.length).padStart(2, '0')}`,
                            heading: '',
                            body: '',
                            bullets: [],
                            highlightBox: '',
                            footnote: '',
                          },
                        ];
                        setSlides(next.map((slide, index) => ({ ...slide, index: index + 1 })));
                      }}
                    >
                      加一张
                    </Button>
                  </div>
                  <div className="field" style={{ marginTop: 12 }}>
                    <label className="field-label">AI 拆卡源稿</label>
                    <textarea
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
                        disabled={busy === 'generate'}
                        onClick={() => void generate()}
                      >
                        {busy === 'generate' ? '拆卡中…' : 'AI 拆卡'}
                      </Button>
                    </div>
                  </div>
                </div>
                <div className="cards-preview">
                  {previewHtml.length === 0 ? (
                    <div className="trend-empty">正在渲染预览…</div>
                  ) : (
                    <iframe
                      title="卡片预览"
                      className="card-frame"
                      sandbox=""
                      srcDoc={previewHtml}
                      data-testid="cards-preview"
                    />
                  )}
                </div>
                <div className="cards-fields">
                  {active === null ? (
                    <div className="text-xs muted">选择一张卡片。</div>
                  ) : (
                    <>
                      <div className="field">
                        <label className="field-label">Kicker 页眉</label>
                        <input
                          className="input"
                          value={active.kicker}
                          onChange={(event) => updateSlide({ kicker: event.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label">主标题（≤24 字）</label>
                        <textarea
                          className="textarea"
                          rows={2}
                          value={active.heading}
                          onChange={(event) =>
                            updateSlide({ heading: event.target.value.slice(0, 24) })
                          }
                        />
                      </div>
                      <div className="field">
                        <label className="field-label">正文</label>
                        <textarea
                          className="textarea"
                          rows={3}
                          value={active.body}
                          onChange={(event) => updateSlide({ body: event.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label">要点（每行一条，≤5）</label>
                        <textarea
                          className="textarea"
                          rows={4}
                          value={active.bullets.join('\n')}
                          onChange={(event) =>
                            updateSlide({
                              bullets: event.target.value
                                .split(/\r?\n/)
                                .filter((line) => line.trim().length > 0)
                                .slice(0, 5),
                            })
                          }
                        />
                      </div>
                      <div className="field">
                        <label className="field-label">高亮总结框</label>
                        <textarea
                          className="textarea"
                          rows={2}
                          value={active.highlightBox}
                          onChange={(event) => updateSlide({ highlightBox: event.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label">页脚角注</label>
                        <input
                          className="input"
                          value={active.footnote}
                          onChange={(event) => updateSlide({ footnote: event.target.value })}
                        />
                      </div>
                      <div className="field-hint">
                        保存后预览与导出的 PNG 使用同一模板函数，像素一致。
                      </div>
                    </>
                  )}
                  {exportResult === null ? null : (
                    <div className="export-result">
                      <div className="text-xs">已导出：{exportResult.dirRelPath}</div>
                      <div className="text-xs muted">
                        PNG 尺寸：{exportResult.widths[0]}×{exportResult.heights[0]} ·{' '}
                        {exportResult.files.length} 个文件
                      </div>
                      <div className="text-xs muted" style={{ wordBreak: 'break-all' }}>
                        {exportResult.absoluteDir}
                      </div>
                    </div>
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
              <Button variant="ghost" onClick={() => setConfirmDelete(false)}>取消</Button>
              <Button variant="primary" disabled={busy === 'delete'} onClick={() => void removeDeck()}>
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
                disabled={busy === 'create'}
                onClick={() => void createDeck()}
              >
                创建
              </Button>
            </>
          }
        >
          <div className="field">
            <label className="field-label">标题</label>
            <input
              className="input"
              value={createTitle}
              onChange={(event) => setCreateTitle(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="field-label">初始卡片数量</label>
            <select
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
