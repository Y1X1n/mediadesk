import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import type {
  AngleDto,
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
};

function metric(value: number | null): string {
  return value === null ? '未知' : value.toLocaleString('zh-CN');
}

interface AngleDraft {
  id: string | null;
  statement: string;
  audience: string;
  locatorText: string;
  limitations: string;
  notes: string;
}

const EMPTY_ANGLE_DRAFT: AngleDraft = {
  id: null,
  statement: '',
  audience: '',
  locatorText: '',
  limitations: '',
  notes: '',
};

export function RadarPage(): ReactNode {
  const { refreshProjects, openStudio, setPage, navigateToBreakdown } = useApp();
  const toast = useToast();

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

  const buildRadarFilter = (): Record<string, unknown> => ({
    ...(keyword.trim().length === 0 ? {} : { keyword: keyword.trim() }),
    ...(source === 'all' ? {} : { source }),
    ...(starredOnly ? { starredOnly: true } : {}),
    ...(lowFansOnly ? { lowFansHighLikes: true } : {}),
    ...(sort === 'latest' ? {} : { sort }),
  });

  const refreshList = useCallback(async () => {
    setLoading(true);
    try {
      const list = await unwrap(
        window.mediadesk.radar.list({ ...buildRadarFilter(), limit: PAGE_SIZE, offset: 0 }),
      );
      setReferences(list);
      setRadarHasMore(list.length >= PAGE_SIZE);
      setSelected((current) => {
        if (current === null) {
          return null;
        }
        return list.find((item) => item.id === current.id) ?? current;
      });
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setLoading(false);
    }
  }, [keyword, source, starredOnly, lowFansOnly, toast]);

  const loadMoreRadar = async (): Promise<void> => {
    setLoading(true);
    try {
      const next = await unwrap(
        window.mediadesk.radar.list({ ...buildRadarFilter(), limit: PAGE_SIZE, offset: references.length }),
      );
      setReferences((prev) => appendDedup(prev, next));
      setRadarHasMore(next.length >= PAGE_SIZE);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshList();
    }, 250);
    return () => {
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

  const loadAngles = useCallback(
    async (referenceId: string) => {
      try {
        const list = await unwrap(window.mediadesk.angles.list({ referenceId }));
        setAngles(list);
      } catch (error) {
        toast.notify(errorMessage(error), 'error');
      }
    },
    [toast],
  );

  const selectReference = (reference: ReferenceDto): void => {
    setSelected(reference);
    setAngles([]);
    setPlaybook(null);
    setViralProduct('');
    void loadAngles(reference.id);
  };

  const importStats = (
    stats: { inserted: number; updated: number; skipped: number } | null,
  ): void => {
    if (stats === null) {
      return;
    }
    toast.notify(
      `导入完成：新增 ${stats.inserted}，更新 ${stats.updated}，跳过 ${stats.skipped}。`,
      'success',
    );
    void refreshList();
  };

  const deconstruct = async (): Promise<void> => {
    if (selected === null) {
      return;
    }
    setBusy('deconstruct');
    try {
      const outcome = await unwrap(window.mediadesk.deconstruct.run(selected.id));
      setSelected(outcome.reference);
      await refreshList();
      toast.notify('爆款拆解完成，结果已落库。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const extractAngles = async (): Promise<void> => {
    if (selected === null) {
      return;
    }
    setBusy('angles');
    try {
      const list = await unwrap(window.mediadesk.deconstruct.extractAngles(selected.id));
      setAngles(list);
      toast.notify(`已提取 ${list.length} 个可复用角度。`, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const runPlaybook = async (): Promise<void> => {
    if (selected === null) return;
    setBusy('playbook');
    try {
      const result = await unwrap(window.mediadesk.radar.playbookDiagnose({ referenceId: selected.id }));
      setPlaybook(result.verdicts);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const generateViralCopy = async (): Promise<void> => {
    if (selected === null) return;
    setBusy('viral');
    try {
      const result = await unwrap(
        window.mediadesk.radar.generateViralCopy({
          referenceId: selected.id,
          scriptType: viralType,
          ...(viralProduct.trim().length === 0 ? {} : { productContext: viralProduct.trim() }),
        }),
      );
      await refreshProjects();
      setViralResult(result);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const runDeepBreakdown = async (): Promise<void> => {
    if (selected === null) return;
    setBusy('deep');
    try {
      const result = await unwrap(window.mediadesk.breakdown.runBatch({ referenceIds: [selected.id] }));
      const first = result.results[0];
      if (first && first.ok) {
        const updated = await unwrap(window.mediadesk.radar.get(selected.id));
        setSelected(updated);
        toast.notify('深度拆解完成，结构已落库。', 'success');
      } else {
        toast.notify(`深度拆解失败：${first?.error ?? '未知错误'}`, 'error');
      }
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const createProjectFromAngle = async (angle: AngleDto): Promise<void> => {
    setBusy(`project-${angle.id}`);
    try {
      const project = await unwrap(window.mediadesk.angles.createProject(angle.id));
      await refreshProjects();
      toast.notify(`已基于角度创建项目「${project.title}」。`, 'success');
      openStudio(project.id);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const saveAngle = async (): Promise<void> => {
    if (angleDraft === null) {
      return;
    }
    if (angleDraft.statement.trim().length === 0) {
      toast.notify('角度内容不能为空。', 'error');
      return;
    }
    setBusy('save-angle');
    try {
      if (angleDraft.id === null) {
        await unwrap(
          window.mediadesk.angles.create({
            ...(selected === null ? {} : { referenceId: selected.id }),
            statement: angleDraft.statement,
            audience: angleDraft.audience,
            locatorText: angleDraft.locatorText,
            limitations: angleDraft.limitations,
            notes: angleDraft.notes,
          }),
        );
      } else {
        await unwrap(
          window.mediadesk.angles.update(angleDraft.id, {
            statement: angleDraft.statement,
            audience: angleDraft.audience,
            locatorText: angleDraft.locatorText,
            limitations: angleDraft.limitations,
            notes: angleDraft.notes,
          }),
        );
      }
      setAngleDraft(null);
      if (selected !== null) {
        await loadAngles(selected.id);
      }
      toast.notify('角度已保存。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const deleteAngle = async (angle: AngleDto): Promise<void> => {
    try {
      await unwrap(window.mediadesk.angles.delete(angle.id));
      if (selected !== null) {
        await loadAngles(selected.id);
      }
      toast.notify('角度已删除。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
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
      setSelected(result.item);
      void loadAngles(result.item.id);
      await refreshList();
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
      setSelected(reference);
      void loadAngles(reference.id);
      await refreshList();
      toast.notify('参考文案已入库。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const toggleStar = async (reference: ReferenceDto): Promise<void> => {
    try {
      const next = await unwrap(window.mediadesk.radar.toggleStar(reference.id));
      setReferences((current) => current.map((item) => (item.id === next.id ? next : item)));
      if (selected?.id === next.id) {
        setSelected(next);
      }
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const searchReady = deepseek !== null && deepseek.enabled && deepseek.keyConfigured;

  return (
    <div
      data-testid="page-radar"
      className="radar-page"
      style={{ height: '100%', display: 'flex', flexDirection: 'column', position: 'relative' }}
    >
      <PageHeader
        title="选题与拆解"
        subtitle="参考库、爆款拆解与可复用角度"
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              data-testid="radar-import-csv"
              onClick={() => {
                void (async () => {
                  try {
                    const stats = await unwrap(window.mediadesk.radar.importCsv());
                    importStats(stats);
                  } catch (error) {
                    toast.notify(errorMessage(error), 'error');
                  }
                })();
              }}
            >
              导入 CSV
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                void (async () => {
                  try {
                    const stats = await unwrap(window.mediadesk.radar.importJson());
                    importStats(stats);
                  } catch (error) {
                    toast.notify(errorMessage(error), 'error');
                  }
                })();
              }}
            >
              导入 JSON
            </Button>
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

      <div className="radar-toolbar">
        <input
          className="input"
          style={{ maxWidth: 240 }}
          value={keyword}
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
          onClick={() => setStarredOnly((value) => !value)}
        >
          收藏
        </button>
        <button
          type="button"
          className={`chip${lowFansOnly ? ' is-on' : ''}`}
          onClick={() => setLowFansOnly((value) => !value)}
        >
          低粉高赞
        </button>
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
        {loading && references.length === 0 ? (
          <EmptyState icon="clock" title="正在载入参考库…" />
        ) : references.length === 0 ? (
          <EmptyState
            icon="radar"
            title="参考库还是空的"
            description="导入 CSV/JSON、抓取网页或粘贴参考文案均可入库。空指标会显示为「未知」，不会被当成 0。"
            action={
              <Button variant="primary" onClick={() => setShowText(true)}>
                粘贴第一条参考
              </Button>
            }
          />
        ) : (
          <div className="radar-list">
            {references.map((reference) => (
              <div
                key={reference.id}
                className={`radar-row${reference.isStarred ? ' is-starred' : ''}`}
                data-testid={`radar-row-${reference.id}`}
                onClick={() => selectReference(reference)}
              >
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 26, height: 26 }}
                  title={reference.isStarred ? '取消收藏' : '收藏'}
                  onClick={(event) => {
                    event.stopPropagation();
                    void toggleStar(reference);
                  }}
                >
                  <Icon name="star" size={14} />
                </button>
                <div className="radar-row-main">
                  <div className="radar-row-title">{reference.title}</div>
                  <div className="radar-row-meta">
                    <span className="badge is-accent">{SOURCE_LABELS[reference.source]}</span>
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
        <div className="radar-drawer" data-testid="radar-drawer">
          <div className="radar-drawer-head">
            <div className="radar-drawer-title">{selected.title}</div>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setSelected(null)}
              aria-label="关闭详情"
            >
              <Icon name="x" />
            </button>
          </div>
          <div className="radar-drawer-body">
            <div className="radar-detail-meta">
              <span className="badge is-accent">{SOURCE_LABELS[selected.source]}</span>
              <span>播放 {metric(selected.views)}</span>
              <span>点赞 {metric(selected.likes)}</span>
              <span>粉丝 {metric(selected.fans)}</span>
            </div>

            <div className="radar-section">
              <div className="radar-section-head">
                <span className="card-title">爆款拆解</span>
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="radar-deconstruct"
                  disabled={busy === 'deconstruct'}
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
                    disabled={busy === 'deep'}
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
                  disabled={busy === 'playbook'}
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
                  value={viralProduct}
                  onChange={(event) => setViralProduct(event.target.value)}
                />
              </div>
              <div className="row" style={{ marginTop: 8 }}>
                <Button
                  variant="primary"
                  size="sm"
                  data-testid="radar-generate-viral"
                  disabled={
                    busy === 'viral' ||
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

            <div className="radar-section">
              <div className="radar-section-head">
                <span className="card-title">可复用角度</span>
                <span className="row">
                  <Button
                    variant="ghost"
                    size="sm"
                    data-testid="radar-extract-angles"
                    disabled={busy === 'angles'}
                    onClick={() => void extractAngles()}
                  >
                    {busy === 'angles' ? '提取中…' : 'AI 提取角度'}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setAngleDraft({ ...EMPTY_ANGLE_DRAFT })}
                  >
                    手动添加
                  </Button>
                </span>
              </div>
              {angles.length === 0 ? (
                <div className="text-xs muted">还没有角度。AI 提取后可一键基于角度新建项目。</div>
              ) : (
                <div className="angle-list">
                  {angles.map((angle) => (
                    <div key={angle.id} className="angle-card">
                      <div className="angle-statement">{angle.statement}</div>
                      {angle.audience.length > 0 ? (
                        <div className="text-xs muted">适用：{angle.audience}</div>
                      ) : null}
                      {angle.notes.length > 0 ? (
                        <div className="text-xs muted">备注：{angle.notes}</div>
                      ) : null}
                      <div className="row">
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={busy === `project-${angle.id}`}
                          onClick={() => void createProjectFromAngle(angle)}
                        >
                          基于此角度建项目
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setAngleDraft({
                              id: angle.id,
                              statement: angle.statement,
                              audience: angle.audience,
                              locatorText: angle.locatorText,
                              limitations: angle.limitations,
                              notes: angle.notes,
                            })
                          }
                        >
                          编辑
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => void deleteAngle(angle)}>
                          删除
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="radar-section">
              <div className="card-title">参考正文</div>
              <div className="radar-content">
                {selected.contentText.length === 0 ? '（没有正文）' : selected.contentText}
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
              value={urlInput}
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
              value={textTitle}
              onChange={(event) => setTextTitle(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="field-label">正文</label>
            <textarea
              className="textarea"
              rows={10}
              value={textBody}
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
              <Button variant="primary" onClick={() => void importPicked()}>
                导入所选（{searchPicked.length}）
              </Button>
            </>
          }
        >
          <div className="row">
            <input
              className="input"
              value={searchQuery}
              placeholder="如：餐饮门店 冬季引流 短视频"
              onChange={(event) => setSearchQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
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

      {angleDraft === null ? null : (
        <Modal
          title={angleDraft.id === null ? '手动添加角度' : '编辑角度'}
          onClose={() => setAngleDraft(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setAngleDraft(null)}>
                取消
              </Button>
              <Button
                variant="primary"
                disabled={busy === 'save-angle'}
                onClick={() => void saveAngle()}
              >
                保存角度
              </Button>
            </>
          }
        >
          <div className="field">
            <label className="field-label">表达角度 / 切入点</label>
            <textarea
              className="textarea"
              rows={3}
              value={angleDraft.statement}
              onChange={(event) => setAngleDraft({ ...angleDraft, statement: event.target.value })}
            />
          </div>
          <div className="form-grid">
            <div className="field">
              <label className="field-label">适用受众</label>
              <input
                className="input"
                value={angleDraft.audience}
                onChange={(event) => setAngleDraft({ ...angleDraft, audience: event.target.value })}
              />
            </div>
            <div className="field">
              <label className="field-label">来源定位</label>
              <input
                className="input"
                value={angleDraft.locatorText}
                placeholder="原句或时间码"
                onChange={(event) =>
                  setAngleDraft({ ...angleDraft, locatorText: event.target.value })
                }
              />
            </div>
          </div>
          <div className="field">
            <label className="field-label">局限与备注</label>
            <textarea
              className="textarea"
              rows={3}
              value={angleDraft.limitations}
              onChange={(event) =>
                setAngleDraft({ ...angleDraft, limitations: event.target.value })
              }
            />
          </div>
          <div className="field">
            <label className="field-label">个人备注</label>
            <input
              className="input"
              value={angleDraft.notes}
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
