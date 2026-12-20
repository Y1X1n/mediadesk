import { Icon } from '../../components/Icons';
import { RadarDetailTabs } from '../../components/RadarDetailTabs';
import { Button } from '../../components/ui/Button';
import type { AngleDto, DeconstructResultDto, PlaybookVerdictDto, ProjectDto, ReferenceDto } from '../../shared/types';
import type { AngleDraft, ProjectPreview } from '../../pages/RadarPage';

interface RadarReferenceReaderModel {
  selected: ReferenceDto;
  pendingStars: string[];
  toggleStar: (reference: ReferenceDto) => Promise<void>;
  closeDetail: () => void;
  sourceName: (item: ReferenceDto) => string;
  metric: (value: number) => string;
  angles: AngleDto[];
  angleError: string;
  loadingAngles: boolean;
  busy: string | null;
  extractAngles: () => Promise<void>;
  setAngleDraft: React.Dispatch<React.SetStateAction<AngleDraft | null>>;
  EMPTY_ANGLE_DRAFT: Omit<AngleDraft, "referenceId">;
  loadAngles: (referenceId: string) => Promise<void>;
  projects: ProjectDto[];
  openStudio: (projectId: string) => void;
  setPreview: React.Dispatch<React.SetStateAction<ProjectPreview | null>>;
  setPendingDelete: React.Dispatch<React.SetStateAction<AngleDto | null>>;
  deconstruct: () => Promise<void>;
  DeconstructView: ({ result }: { result: DeconstructResultDto; }) => React.ReactNode;
  navigateToBreakdown: (referenceId: string | null) => void;
  runDeepBreakdown: () => Promise<void>;
  autoTranscript: () => Promise<void>;
  runPlaybook: () => Promise<void>;
  playbook: PlaybookVerdictDto[] | null;
  viralType: "seed" | "direct";
  setViralType: React.Dispatch<React.SetStateAction<"seed" | "direct">>;
  viralProduct: string;
  setViralProduct: React.Dispatch<React.SetStateAction<string>>;
  generateViralCopy: () => Promise<void>;
}

export function RadarReferenceReader({ model }: { model: RadarReferenceReaderModel }) {
  const { selected, pendingStars, toggleStar, closeDetail, sourceName, metric, angles, angleError, loadingAngles, busy, extractAngles, setAngleDraft, EMPTY_ANGLE_DRAFT, loadAngles, projects, openStudio, setPreview, setPendingDelete, deconstruct, DeconstructView, autoTranscript, navigateToBreakdown, runDeepBreakdown, runPlaybook, playbook, viralType, setViralType, viralProduct, setViralProduct, generateViralCopy } = model;
  return (
    <div key={selected.id} className="radar-drawer" data-testid="radar-drawer" role="region" aria-label="参考详情">
          <div className="radar-drawer-head">
            <div className="radar-heading">
              <div className="radar-kicker">参考详情{selected.author ? ' / ' + selected.author : ''}</div>
              <h2 className="radar-drawer-title">{selected.title}</h2>
            </div>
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
          <div className="radar-detail-meta">
              <span className="badge is-accent">{sourceName(selected)}</span>
              {selected.views !== null && <span>播放 {metric(selected.views)}</span>}
              {selected.likes !== null && <span>点赞 {metric(selected.likes)}</span>}
              {selected.fans !== null && <span>粉丝 {metric(selected.fans)}</span>}
              {selected.url && /^https?:\/\//i.test(selected.url) &&
                <a href={selected.url} target="_blank" rel="noreferrer">打开原作品 ↗</a>}
          </div>
          <RadarDetailTabs
            anglesCount={angles.length}
            original={<section className="radar-original" aria-label="参考正文">
              <div className="radar-section-head">
                <h3>参考正文 <small>· {Array.from(selected.contentText).length} 字</small></h3>
                <Button size="sm" variant="secondary" data-testid="radar-auto-transcript"
                  disabled={busy !== null} onClick={() => void autoTranscript()}>
                  {busy === 'transcript' ? 'AI 抓取转写中…' : 'AI 自动抓取逐字稿'}
                </Button>
              </div>
              <div className="radar-content">{selected.contentText.trim() || '这条作品没有逐字稿。点「AI 自动抓取逐字稿」会让程序下载视频并用 Whisper 转写，再自动拆解。'}</div>
            </section>}
            angles={<section className="radar-section" aria-label="可复用角度">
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
            </section>}
            breakdown={<>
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

            </>}
            tools={<>
            <div className="radar-section">
              <div className="radar-section-head">
                <span className="card-title">爆款结构诊断</span>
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
                  用短视频内容 playbook 规则逐项体检这条素材：黄金 3 秒钩子、转化点、低粉验证、互动率、时效与学习期、多创意角度、AI 真人感。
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
                  onChange={(event) => setViralType(event.target.value as 'seed' | 'direct')}
                  aria-label="脚本类型"
                >
                  <option value="seed">种草视频</option>
                  <option value="direct">强钩子口播</option>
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

            </>}
          />
        </div>
  );
}
