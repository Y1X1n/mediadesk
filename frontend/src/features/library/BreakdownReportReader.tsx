import { Button } from '../../components/ui/Button';
import type { BreakdownStageDto, DeepBreakdownReportDto } from '../../shared/types';
import type { StageFilter } from '../../pages/VideoBreakdownPage';

interface BreakdownReportReaderModel {
  chapters: string[];
  chapter: number;
  goTo: (index: number) => void;
  report: DeepBreakdownReportDto;
  stageFilter: StageFilter;
  setStageFilter: React.Dispatch<React.SetStateAction<StageFilter>>;
  setActiveStageId: React.Dispatch<React.SetStateAction<string | null>>;
  busy: string | null;
  reopenText: () => void;
  visibleStages: BreakdownStageDto[];
  revealStage: (stageId: string) => void;
  activeStageId: string | null;
  stageRefs: React.RefObject<Record<string, HTMLDivElement | null>>;
  originalText: string;
  copyText: (text: string, name: string) => Promise<void>;
  activeScriptIdx: number | null;
  currentDraft: { recommendedTitle: string; customProductPrompt: string | null; totalChars: number; estimatedDurationLabel: string; segments: { no: string; name: string; timeRange: string; charCount: number; directorCue: string; spokenText: string; }[]; };
  revealScript: (index: number) => void;
  rewriteDraft: { recommendedTitle: string; customProductPrompt: string | null; totalChars: number; estimatedDurationLabel: string; segments: { no: string; name: string; timeRange: string; charCount: number; directorCue: string; spokenText: string; }[]; } | null;
  rewritten: boolean;
  setShowRewrite: React.Dispatch<React.SetStateAction<boolean>>;
  complete: boolean;
  scriptText: string;
  productContext: string;
  setProductContext: React.Dispatch<React.SetStateAction<string>>;
  rewrite: () => Promise<void>;
  download: (type: "prompter" | "report") => void;
  sendToCopy: (destination: "studio" | "shortcopy") => Promise<void>;
  scriptRefs: React.RefObject<Record<number, HTMLDivElement | null>>;
}

export function BreakdownReportReader({ model }: { model: BreakdownReportReaderModel }) {
  const { chapters, chapter, goTo, report, stageFilter, setStageFilter, setActiveStageId, busy, reopenText, visibleStages, revealStage, activeStageId, stageRefs, originalText, copyText, activeScriptIdx, currentDraft, revealScript, rewriteDraft, rewritten, setShowRewrite, complete, scriptText, productContext, setProductContext, rewrite, download, sendToCopy, scriptRefs } = model;
  return (
    <div className="breakdown-report">
                <nav className="report-contents" aria-label="报告目录">
                  {chapters.map((name, index) => (
                    <button key={name} type="button" aria-current={chapter === index ? 'location' : undefined}
                      onClick={() => goTo(index)}>{name}</button>
                  ))}
                  <select aria-label="跳到报告章节" value="" onChange={(event) => goTo(Number(event.currentTarget.value))}>
                    <option value="" disabled>第 {chapter + 1} 章 · {chapters[chapter]}</option>
                    {chapters.map((name, index) => <option key={name} value={index}>{index + 1} · {name}</option>)}
                  </select>
                  <button className="report-top" type="button" onClick={() => goTo(-1)}>回顶部 ↑</button>
                </nav>
                <section className="report-section">
                  <h2 className="report-section-title" tabIndex={-1}>一、核心结论</h2>
                  <div className="report-grid">
                    <div className="deconstruct-block">
                      <div className="deconstruct-label">爆款机制</div>
                      <div className="text-sm">{report.coreConclusion.viralMechanism}</div>
                    </div>
                    <div className="deconstruct-block">
                      <div className="deconstruct-label">最值得抄</div>
                      <div className="text-sm">{report.coreConclusion.bestActionsToCopy}</div>
                    </div>
                    <div className="deconstruct-block">
                      <div className="deconstruct-label">不能照搬的边界</div>
                      <div className="text-sm">{report.coreConclusion.forbiddenBoundaries}</div>
                    </div>
                  </div>
                </section>

                <section className="report-section">
                  <h2 className="report-section-title" tabIndex={-1}>二、量化基本面</h2>
                  <div className="kpi-grid">
                    <div className="kpi-card">
                      <span className="kpi-label">有效字符</span>
                      <span className="kpi-value tabular-nums">
                        {report.quantitative.totalChars}
                      </span>
                    </div>
                    <div className="kpi-card">
                      <span className="kpi-label">时长</span>
                      <span className="kpi-value tabular-nums">
                        {report.quantitative.durationLabel}
                      </span>
                      <span className="kpi-hint">
                        {report.quantitative.isDurationEstimated ? '估算' : '实测'}
                      </span>
                    </div>
                    <div className="kpi-card">
                      <span className="kpi-label">语速</span>
                      <span className="kpi-value tabular-nums">
                        {report.quantitative.speechRateCharsPerSec}
                      </span>
                      <span className="kpi-hint">字/秒</span>
                    </div>
                    <div className="kpi-card">
                      <span className="kpi-label">句数 / 平均</span>
                      <span className="kpi-value tabular-nums">
                        {report.quantitative.sentenceCount} /{' '}
                        {report.quantitative.avgCharsPerSentence}
                      </span>
                    </div>
                  </div>
                  <div className="field-hint" style={{ marginTop: 8 }}>
                    {report.quantitative.basisNote}
                  </div>
                </section>

                <section className="report-section">
                  <h2 className="report-section-title" tabIndex={-1}>三、文案架构与表达机制</h2>
                  <div className="report-grid">
                    <div className="deconstruct-block">
                      <div className="deconstruct-label">类型 / 结构链</div>
                      <div className="text-sm">{report.copyArchitecture.archetypeTag}</div>
                      <div className="text-xs muted">{report.copyArchitecture.flowChainText}</div>
                    </div>
                    <div className="deconstruct-block">
                      <div className="deconstruct-label">开场钩子</div>
                      <div className="text-sm">「{report.copyArchitecture.openingHook.quote}」</div>
                      <div className="text-xs muted">
                        {report.copyArchitecture.openingHook.hookType} ·{' '}
                        {report.copyArchitecture.openingHook.analysis}
                      </div>
                    </div>
                  </div>
                  <div className="deconstruct-block">
                    <div className="deconstruct-label">
                      转场手法 {report.copyArchitecture.transitions.techniqueTag}
                    </div>
                    {report.copyArchitecture.transitions.items.map((item, index) => (
                      <div key={index} className="text-xs">
                        {item.fromTo} → 「{item.sentence}」：{item.whyItWorks}
                      </div>
                    ))}
                  </div>
                  <div className="deconstruct-block">
                    <div className="deconstruct-label">金句</div>
                    {report.copyArchitecture.metaphorsAndCases.goldenQuotes.map((quote, index) => (
                      <div key={index} className="text-xs">
                        「{quote}」
                      </div>
                    ))}
                  </div>
                </section>

                <section className="report-section" data-testid="breakdown-stages">
                  <div className="row-between">
                    <h2 className="report-section-title" tabIndex={-1}>四、全片逐字稿与节奏比例尺</h2>
                    <div className="discover-tabs" style={{ marginBottom: 0 }}>
                      {(['all', 'hook', 'cta'] as StageFilter[]).map((filter) => (
                        <button
                          key={filter}
                          type="button"
                          className={`chip${stageFilter === filter ? ' is-on' : ''}`}
                          aria-pressed={stageFilter === filter}
                          disabled={filter !== 'all' && !report.stages.some((stage) => stage.roleTag === filter)}
                          onClick={() => { setStageFilter(filter); setActiveStageId(null); }}
                        >
                          {filter === 'all' ? '全部' : filter === 'hook' ? '钩子' : '转化'}
                        </button>
                      ))}
                    </div>
                  </div>
                  {!report.stages.length ? (
                    <div className="workflow-note" role="status">
                      报告没有可定位的段落，可补全原稿后重新拆解。
                      <Button variant="ghost" size="sm" disabled={busy !== null} onClick={reopenText}>带原稿回到入口</Button>
                    </div>
                  ) : (
                    <>
                      <div className="row-between report-jump">
                        <span className="field-hint" role="status">
                          显示 {visibleStages.length} / {report.stages.length} 段 · 节奏按原稿估算，点击色块定位
                        </span>
                        <select aria-label="按名称定位段落" value="" onChange={(event) => revealStage(event.currentTarget.value)}>
                          <option value="" disabled>跳到片段…</option>
                          {report.stages.map((stage, index) => (
                            <option key={stage.id} value={stage.id}>{index + 1} · {stage.name} · {stage.rangeLabel}</option>
                          ))}
                        </select>
                      </div>
                      <div className="stage-scale" data-testid="stage-scale" role="group" aria-label="节奏比例尺">
                        {report.stages.map((stage, index) => (
                          <button
                            key={stage.id}
                            type="button"
                            className="stage-segment"
                            style={{ flex: `${Math.max(stage.pct, 1)} 1 0`, backgroundColor: stage.color }}
                            title={`第 ${index + 1} 段 · ${stage.name} · ${stage.rangeLabel} · ${stage.pct}%`}
                            aria-label={`定位第 ${index + 1} 段：${stage.name}，${stage.rangeLabel}，占 ${stage.pct}%`}
                            aria-pressed={activeStageId === stage.id}
                            onClick={() => revealStage(stage.id)}
                          >
                            <span>{stage.pct}%</span>
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                  {visibleStages.map((stage) => (
                    <div
                      key={stage.id}
                      ref={(node) => {
                        stageRefs.current[stage.id] = node;
                      }}
                      className={`stage-card${activeStageId === stage.id ? ' is-highlighted' : ''}`}
                      data-stage-id={stage.id}
                      role="group" tabIndex={-1} aria-label={stage.name}
                    >
                      <div className="row-between">
                        <span className="stage-card-title">
                          第 {report.stages.indexOf(stage) + 1} 段 · {stage.name}（{stage.rangeLabel} · {stage.pct}%）
                        </span>
                        <span className="badge is-accent">
                          {stage.roleTag === 'hook'
                            ? '钩子'
                            : stage.roleTag === 'cta'
                              ? '转化'
                              : '主体'}
                        </span>
                      </div>
                      <div className="text-xs muted">
                        {stage.purpose}
                      </div>
                      <div className="stage-transcript">{stage.transcriptSegment}</div>
                      <div className="text-xs muted">可复用结构：{stage.reusableStructureTip}</div>
                    </div>
                  ))}
                  <Button variant="ghost" size="sm" disabled={!originalText.trim()} onClick={() => void copyText(originalText, '原始逐字稿')}>
                    复制纯文本逐字稿
                  </Button>
                </section>

                <section className="report-section">
                  <h2 className="report-section-title" tabIndex={-1}>五、视觉构件与拍摄建议</h2>
                  <div className="text-sm">
                    {report.visualAndShots.formatSummary} · {report.visualAndShots.pacingAdvice}
                  </div>
                  {report.visualAndShots.shots.map((shot) => (
                    <div key={`${shot.title}-${shot.timeRange}`} className="text-xs muted">
                      - {shot.timeRange} {shot.title}：{shot.visualSpec}
                    </div>
                  ))}
                </section>

                <section className="report-section">
                  <h2 className="report-section-title" tabIndex={-1}>六、可复用填空模板</h2>
                  {report.fillBlankTemplate.steps.map((step, index) => (
                    <div key={index} className="deconstruct-block">
                      <div className="deconstruct-label">
                        {step.secRange} · {step.stepName}
                      </div>
                      <div className="text-sm">{step.patternWithSlots}</div>
                      <div className="text-xs muted">{step.functionNote}</div>
                    </div>
                  ))}
                </section>

                <section className="report-section">
                  <h2 className="report-section-title" tabIndex={-1}>七、定位差异化与结构链</h2>
                  <div className="script-chain" data-testid="structure-chain">
                    {report.differentiation.structureNodes.map((node, index) => (
                      <button
                        key={index}
                        type="button"
                        aria-pressed={activeScriptIdx === index}
                        disabled={!currentDraft.segments[index]}
                        className={`chip${activeScriptIdx === index ? ' is-on' : ''}`}
                        onClick={() => revealScript(index)}
                      >
                        {String(index + 1).padStart(2, '0')} {node}
                      </button>
                    ))}
                  </div>
                  {report.differentiation.upgradeActions.map((action, index) => (
                    <div key={index} className="text-xs muted">
                      - {action}
                    </div>
                  ))}
                </section>

                <section className="report-section">
                  <h2 className="report-section-title" tabIndex={-1}>八、直接开拍 · 口播稿</h2>
                  <div className="report-draft-info">
                    {rewriteDraft && (
                      <div className="row" role="group" aria-label="切换当前稿件">
                        <button type="button" className={`chip${!rewritten ? ' is-on' : ''}`} aria-pressed={!rewritten}
                          disabled={busy !== null} onClick={() => setShowRewrite(false)}>原稿</button>
                        <button type="button" className={`chip${rewritten ? ' is-on' : ''}`} aria-pressed={rewritten}
                          disabled={busy !== null} onClick={() => setShowRewrite(true)}>改写稿</button>
                      </div>
                    )}
                    <div role="status">
                      {complete ? (
                        <>
                          <strong>{rewritten ? `改写稿 · ${currentDraft.customProductPrompt}` : '原稿分段'}</strong>
                          {' · '}{Array.from(scriptText.replace(/\n/g, '')).length} 字。复制、下载和新建项目均使用当前稿。
                          {rewriteDraft && <div>改写仅在本页保留，离开前请下载或转入项目。时间段参考原稿。</div>}
                        </>
                      ) : '口播稿缺少完整段落，请复制原始逐字稿后重新拆解。'}
                    </div>
                  </div>
                  <div className="row report-product" style={{ marginBottom: 10 }}>
                    <input
                      className="input"
                      aria-label="产品背景" disabled={busy !== null || !complete} value={productContext}
                      placeholder="输入你的产品/行业/门店，如：同城私房烘焙店引流"
                      onChange={(event) => setProductContext(event.target.value)}
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="breakdown-rewrite"
                      disabled={busy !== null || !complete || !productContext.trim()}
                      onClick={() => void rewrite()}
                    >
                      {busy === 'rewrite' ? '重写中…' : '按我的产品重写逐字稿'}
                    </Button>
                  </div>
                  <div className="row" style={{ flexWrap: 'wrap', marginBottom: 10 }}>
                    <Button variant="secondary" size="sm" disabled={busy !== null || !complete}
                      onClick={() => void copyText(scriptText, rewritten ? '改写稿' : '原稿')}>
                      复制当前口播稿
                    </Button>
                    <Button variant="secondary" size="sm" disabled={busy !== null || !complete} onClick={() => download('prompter')}>
                      下载提词稿 .txt
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={busy !== null || !complete}
                      onClick={() => void sendToCopy('shortcopy')}
                    >
                      送入短视频文案画布 →
                    </Button>
                  </div>
                  <div className="segments-grid" data-testid="ready-segments">
                    {currentDraft.segments.map((segment, index) => (
                      <div
                        key={segment.no}
                        role="group" tabIndex={-1} aria-label={`口播第 ${index + 1} 段：${segment.name}`}
                        ref={(node) => {
                          scriptRefs.current[index] = node;
                        }}
                        className={`stage-card${activeScriptIdx === index ? ' is-highlighted' : ''}`}
                      >
                        <div className="row-between">
                          <span className="stage-card-title">
                            {segment.no} {segment.name}（{segment.timeRange} · {segment.charCount}{' '}
                            字）
                          </span>
                          <span className="badge">{segment.no}</span>
                        </div>
                        <div className="text-xs muted">镜头：{segment.directorCue}</div>
                        <div className="stage-transcript">{segment.spokenText}</div>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
  );
}
