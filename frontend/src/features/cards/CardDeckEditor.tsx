import { Button } from '../../components/ui/Button';
import type { CardSlideDto } from '../../shared/types';

interface CardDeckEditorModel {
  busy: string | null;
  slides: CardSlideDto[];
  activeIndex: number;
  setActiveIndex: React.Dispatch<React.SetStateAction<number>>;
  moveSlide: (direction: 1 | -1) => void;
  setSlides: React.Dispatch<React.SetStateAction<CardSlideDto[]>>;
  makeSlide: (index: number, heading?: string) => CardSlideDto;
  genText: string;
  setGenText: (value: string) => void;
  genCount: 4 | 6 | 8;
  setGenCount: React.Dispatch<React.SetStateAction<4 | 6 | 8>>;
  conflict: boolean;
  generate: () => void;
  currentPreview: { input: { themeId: string; slides: CardSlideDto[]; id: string; } | null; html?: string | undefined; error?: string | undefined; } | undefined;
  setPreview: React.Dispatch<React.SetStateAction<{ input: { themeId: string; slides: CardSlideDto[]; id: string; } | null; html?: string | undefined; error?: string | undefined; } | undefined>>;
  setRetry: React.Dispatch<React.SetStateAction<number>>;
  active: CardSlideDto;
  shownHtml: string | undefined;
  SavedSlide: ({ html, index }: { html: string; index: number; }) => React.ReactNode;
  updateSlide: (patch: Partial<CardSlideDto>) => void;
}

export function CardDeckEditor({ model }: { model: CardDeckEditorModel }) {
  const { busy, slides, activeIndex, setActiveIndex, moveSlide, setSlides, makeSlide, genText, setGenText, genCount, setGenCount, conflict, generate, currentPreview, setPreview, setRetry, active, shownHtml, SavedSlide, updateSlide } = model;
  return (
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
  );
}
