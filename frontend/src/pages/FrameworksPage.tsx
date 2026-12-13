import type { ReactNode } from 'react';
import { useCallback, useEffect, useState, useRef } from 'react';
import type {
  CopyFrameworkDto,
  FrameworkDraftDto,
  FrameworkSlotDto,
  RequiredFactDto,
} from '../shared/types';
import { Icon } from '../components/Icons';
import { FrameworkJourney } from '../components/FrameworkJourney';
import { FrameworkCover } from '../components/FrameworkCover';
import { ScriptRhythm, ROLE_LABELS } from '../components/ScriptRhythm';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';

const CATEGORY_LABELS: Record<string, string> = {
  pain_reversal: '痛点反转',
  case_demo: '案例实操',
  checklist: '清单盘点',
  story_empathy: '故事共鸣',
  opinion_debate: '观点争议',
  store_local: '门店/同城引流',
  compare_review: '对比测评',
  long_article: '公众号深度长文',
};
const CATEGORIES = Object.keys(CATEGORY_LABELS);
const PLATFORMS = ['douyin', 'xiaohongshu', 'bilibili', 'channels', 'wechat', 'youtube', 'x'];
const PLATFORM_LABELS: Record<string, string> = {
  douyin: '抖音',
  xiaohongshu: '小红书',
  bilibili: 'B站',
  channels: '视频号',
  wechat: '公众号',
  youtube: 'YouTube',
  x: 'X',
};

function emptySlot(stepNo: number): FrameworkSlotDto {
  return {
    stepNo,
    name: '',
    pct: stepNo === 1 ? 30 : stepNo === 2 ? 40 : stepNo === 3 ? 30 : 10,
    roleTag: 'method',
    formula: '',
    writingTips: '',
    exampleSnippet: '',
  };
}

export function FrameworksPage(): ReactNode {
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<CopyFrameworkDto | null>(null);
  const [activeEdit, setActiveEdit] = useState(false);
  const [editFailure, setEditFailure] = useState('');
  const [origin, setOrigin] = useState<'all' | 'mine' | 'builtin'>('all');
  const submitting = useRef(false);
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const search = useRef<HTMLInputElement>(null);
  const listSeq = useRef(0);
  const toast = useToast();
  const [frameworks, setFrameworks] = useState<CopyFrameworkDto[]>([]);
  const [category, setCategory] = useState('all');
  const [platform, setPlatform] = useState('all');
  const [keyword, setKeyword] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [detail, setDetail] = useState<CopyFrameworkDto | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [generateTarget, setGenerateTarget] = useState<CopyFrameworkDto | null>(null);

  const [draft, setDraft] = useState<FrameworkDraftDto>({
    name: '',
    category: 'case_demo',
    summary: '',
    platformFit: ['douyin'],
    targetDurationSec: 60,
    slots: [emptySlot(1), emptySlot(2), emptySlot(3)],
    requiredFacts: [
      { key: 'case', label: '真实案例', placeholder: '填写你的真实案例', required: true },
      { key: 'numbers', label: '具体数字', placeholder: '填写真实数字', required: true },
    ],
    constraints: [],
  });
  const [constraintsText, setConstraintsText] = useState('');

  const load = useCallback(async () => {
    const seq = ++listSeq.current;
    setLoading(true);
    setFailure(null);
    try {
      const list = await unwrap(
        window.mediadesk.frameworks.list({
          ...(category === 'all' ? {} : { category }),
          ...(platform === 'all' ? {} : { platform }),
          ...(keyword.trim() ? { keyword: keyword.trim() } : {}),
        }),
      );
      if (seq === listSeq.current)
        setFrameworks(
          (list ?? []).filter(
            (f) => origin === 'all' || (origin === 'builtin' ? f.isBuiltin : !f.isBuiltin),
          ),
        );
    } catch (error) {
      if (seq === listSeq.current) setFailure(errorMessage(error));
    } finally {
      if (seq === listSeq.current) setLoading(false);
    }
  }, [category, platform, keyword, origin]);
  const currentLoad = useRef(load);
  currentLoad.current = load;
  const filtered =
    origin !== 'all' || category !== 'all' || platform !== 'all' || keyword.trim().length > 0;
  const resetFilters = (): void => {
    setOrigin('all');
    setCategory('all');
    setPlatform('all');
    setKeyword('');
    search.current?.focus();
  };
  useEffect(() => {
    void load();
    return () => {
      listSeq.current++;
    };
  }, [load]);

  const duplicate = async (framework: CopyFrameworkDto): Promise<void> => {
    if (submitting.current || busy) return;
    submitting.current = true;
    setBusy(`dup-${framework.id}`);
    try {
      const copy = await unwrap(window.mediadesk.frameworks.duplicate(framework.id));
      openEdit(copy);
      await currentLoad.current();
      toast.notify('已复制并打开副本。编辑不会影响原框架。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      submitting.current = false;
      setBusy(null);
    }
  };

  const remove = async (framework: CopyFrameworkDto): Promise<void> => {
    setBusy(`del-${framework.id}`);
    try {
      await unwrap(window.mediadesk.frameworks.delete(framework.id));
      await currentLoad.current();
      setDeleting(null);
      toast.notify('框架已删除。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const openGenerate = (f: CopyFrameworkDto): void => setGenerateTarget(f);
  const openCreate = (): void => {
    setEditFailure('');
    setActiveEdit(false);
    setEditingId(null);
    setDraft({
      name: '',
      category: 'case_demo',
      summary: '',
      platformFit: ['douyin'],
      targetDurationSec: 60,
      slots: [emptySlot(1), emptySlot(2), emptySlot(3)],
      requiredFacts: [
        { key: 'case', label: '真实案例', placeholder: '填写你的真实案例', required: true },
        { key: 'numbers', label: '具体数字', placeholder: '填写真实数字', required: true },
      ],
      constraints: [],
    });
    setConstraintsText('');
    setCreateOpen(true);
  };

  const openEdit = (framework: CopyFrameworkDto): void => {
    setEditFailure('');
    setActiveEdit(false);
    setEditingId(framework.id);
    setDraft({
      name: framework.name,
      category: framework.category,
      summary: framework.summary,
      platformFit: [...framework.platformFit],
      targetDurationSec: framework.targetDurationSec,
      slots: framework.slots.map((slot) => ({ ...slot })),
      requiredFacts: framework.requiredFacts.map((fact) => ({ ...fact })),
      constraints: [...framework.constraints],
    });
    setConstraintsText(framework.constraints.join('\n'));
    setCreateOpen(true);
  };

  const openDetail = async (framework: CopyFrameworkDto): Promise<void> => {
    setBusy(`view-${framework.id}`);
    try {
      setDetail(await unwrap(window.mediadesk.frameworks.get(framework.id)));
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const saveFramework = async (): Promise<void> => {
    if (draftProblem) {
      toast.notify(draftProblem, 'error');
      return;
    }
    if (submitting.current || busy) return;
    submitting.current = true;
    setEditFailure('');
    setBusy('create');
    try {
      const input: FrameworkDraftDto = {
        ...draft,
        requiredFacts: draft.requiredFacts.map((f) => ({
          ...f,
          key: f.key.trim(),
          label: f.label.trim(),
          placeholder: f.placeholder.trim(),
        })),
        slots: draft.slots.map((slot, index) => ({ ...slot, stepNo: index + 1 })),
        constraints: constraintsText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
      };
      if (editingId !== null) {
        await unwrap(window.mediadesk.frameworks.update(editingId, input));
        toast.notify('框架修改已保存。', 'success');
      } else {
        await unwrap(window.mediadesk.frameworks.create(input));
        toast.notify('框架已创建。', 'success');
      }
      setCreateOpen(false);
      setEditingId(null);
      setActiveEdit(false);
      setCategory('all');
      setPlatform('all');
      setOrigin('mine');
      setKeyword(draft.name.trim());
      if (
        keyword.trim() === draft.name.trim() &&
        origin === 'mine' &&
        category === 'all' &&
        platform === 'all'
      )
        await currentLoad.current();
    } catch (error) {
      setEditFailure(errorMessage(error));
    } finally {
      submitting.current = false;
      setBusy(null);
    }
  };

  const closeEditor = () => {
    if (!submitting.current && (!activeEdit || window.confirm('放弃未保存的框架修改？')))
      setCreateOpen(false);
  };
  const slotSum = draft.slots.reduce((sum, slot) => sum + (Number(slot.pct) || 0), 0);
  const updateSlot = (index: number, patch: Partial<FrameworkSlotDto>): void => {
    setDraft((prev) => ({
      ...prev,
      slots: prev.slots.map((slot, i) => (i === index ? { ...slot, ...patch } : slot)),
    }));
  };
  const updateFact = (index: number, patch: Partial<RequiredFactDto>): void => {
    setDraft((prev) => ({
      ...prev,
      requiredFacts: prev.requiredFacts.map((fact, i) =>
        i === index ? { ...fact, ...patch } : fact,
      ),
    }));
  };

  const draftProblem = (() => {
    if (Array.from(draft.name.trim()).length < 2) return '框架名称至少需要两个字。';
    if (!draft.summary.trim()) return '请补充简介，方便以后搜索。';
    if (!draft.platformFit.length) return '请至少勾选一个适配平台。';
    if (!Number.isInteger(draft.targetDurationSec) || draft.targetDurationSec <= 0)
      return '目标时长请填写正整数。';
    if (slotSum !== 100) return '当前占比合计 ' + slotSum + '%，请调整至 100%。';
    for (const [index, slot] of draft.slots.entries()) {
      const step = '第 ' + (index + 1) + ' 段';
      if (!slot.name.trim()) return step + '缺少名称。';
      if (!Number.isInteger(slot.pct) || slot.pct < 5 || slot.pct > 60)
        return step + '的占比须为 5–60 的整数。';
      if (Array.from(slot.formula.trim()).length < 4) return step + '的公式至少需要 4 个字。';
    }
    const keys = new Set<string>();
    for (const [index, fact] of draft.requiredFacts.entries()) {
      if (!fact.key.trim() || !fact.label.trim() || !fact.placeholder.trim())
        return '请补全第 ' + (index + 1) + ' 项事实的键、标签和占位提示。';
      if (['__proto__', 'constructor', 'prototype'].includes(fact.key.trim()))
        return '请使用其他事实字段键。';
      if (keys.has(fact.key.trim())) return '事实字段的键不可重复。';
      keys.add(fact.key.trim());
    }
    return '';
  })();
  return (
    <div data-testid="page-frameworks" className="framework-page">
      <PageHeader
        title="文案框架库"
        count={frameworks.length}
        subtitle="选择叙事结构，填写事实。先比稿，再决定是否写入项目。"
        actions={
          <>
            <div className="search-field">
              <Icon name="search" size={17} />
              <input
                className="input"
                type="search"
                ref={search}
                aria-label="搜索框架名称或用途"
                placeholder="搜索框架名称或用途"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
              />
            </div>
            <select
              className="select framework-platform"
              aria-label="筛选平台"
              value={platform}
              onChange={(e) => setPlatform(e.target.value)}
            >
              <option value="all">全部平台</option>
              {PLATFORMS.map((item) => (
                <option key={item} value={item}>
                  {PLATFORM_LABELS[item] ?? item}
                </option>
              ))}
            </select>
            <select
              aria-label="框架来源"
              className="select framework-platform"
              value={origin}
              onChange={(e) => setOrigin(e.target.value as typeof origin)}
            >
              <option value="all">全部来源</option>
              <option value="mine">我的框架</option>
              <option value="builtin">内置框架</option>
            </select>
            <Button variant="primary" data-testid="framework-create-open" onClick={openCreate}>
              <Icon name="plus" size={17} /> 新建框架
            </Button>
          </>
        }
      />
      <div className="page-canvas framework-canvas">
        <div className="framework-toolbar">
          <select
            className="select framework-category-select"
            aria-label="框架分类"
            value={category}
            onChange={(e) => setCategory(e.target.value as typeof category)}
          >
            <option value="all">全部分类</option>
            {CATEGORIES.map((item) => (
              <option key={item} value={item}>
                {CATEGORY_LABELS[item]}
              </option>
            ))}
          </select>
          <div className="framework-categories" role="group" aria-label="框架分类">
            {(['all', ...CATEGORIES] as const).map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={category === item}
                onClick={() => setCategory(item)}
              >
                {item === 'all' ? '全部' : CATEGORY_LABELS[item]}
              </button>
            ))}
          </div>
          <div className="view-toggle" role="group" aria-label="浏览方式">
            {(['grid', 'list'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                className={view === mode ? 'is-active' : ''}
                aria-label={mode === 'grid' ? '卡片视图' : '列表视图'}
                title={mode === 'grid' ? '卡片视图' : '列表视图'}
                aria-pressed={view === mode}
                onClick={() => setView(mode)}
              >
                <Icon name={mode} size={16} />
              </button>
            ))}
          </div>
        </div>
        {filtered && (
          <div className="framework-feedback">
            <span className="muted text-sm" role="status">
              {loading ? '正在筛选…' : '匹配 ' + frameworks.length + ' 套框架'}
            </span>
            {frameworks.length > 0 && (
              <Button size="sm" variant="ghost" onClick={resetFilters}>
                清空筛选
              </Button>
            )}
          </div>
        )}
        {failure !== null ? (
          <EmptyState
            icon="alert"
            title="暂时无法读取框架库"
            description={failure}
            action={<Button onClick={() => void load()}>重新加载</Button>}
          />
        ) : loading ? (
          <div className="framework-grid" role="status" aria-label="正在读取框架库">
            {[1, 2, 3].map((index) => (
              <div key={index} className="framework-loading" />
            ))}
          </div>
        ) : frameworks.length === 0 ? (
          <EmptyState
            icon="search"
            title={filtered ? '没有匹配的框架' : '还没有框架'}
            description={
              filtered
                ? '试试其他关键词，或清空分类和平台筛选。'
                : '新建框架，也可以从视频拆解报告中保存一套结构。'
            }
            action={
              filtered ? (
                <Button onClick={resetFilters}>清空筛选</Button>
              ) : (
                <Button onClick={openCreate}>新建框架</Button>
              )
            }
          />
        ) : (
          <div
            className={'framework-grid' + (view === 'list' ? ' is-list' : '')}
            data-testid="framework-grid"
          >
            {frameworks.map((framework) => (
              <article
                key={framework.id}
                className="framework-card"
                data-testid={`framework-${framework.id}`}
                aria-label={framework.name}
              >
                <header className="framework-cover" data-category={framework.category}>
                  <FrameworkCover category={framework.category} />
                  <div className="framework-cover-text">
                    <span className="framework-origin">
                      {framework.isBuiltin ? '内置' : framework.sourceRefId ? '拆解沉淀' : '自建'}
                    </span>
                    <strong>{CATEGORY_LABELS[framework.category]}</strong>
                  </div>
                </header>
                <div className="framework-card-body">
                  <h2 className="framework-card-title">
                    <button
                      type="button"
                      className="framework-title-link"
                      onClick={() => !busy && void openDetail(framework)}
                    >
                      {framework.name}
                    </button>
                  </h2>
                  <p className="framework-card-summary">{framework.summary}</p>
                  <div className="framework-card-meta">
                    <span>
                      <Icon name="clock" size={14} />
                      {framework.targetDurationSec} 秒
                    </span>
                    <span>
                      {framework.platformFit.map((p) => PLATFORM_LABELS[p] ?? p).join(' · ')}
                    </span>
                    <span>使用 {framework.usageCount} 次</span>
                  </div>
                  <ScriptRhythm slots={framework.slots} />
                </div>
                <footer className="framework-card-actions">
                  <button
                    type="button"
                    className="icon-btn"
                    title="查看结构"
                    aria-label={'查看结构：' + framework.name}
                    aria-disabled={busy !== null}
                    onClick={() => !busy && void openDetail(framework)}
                  >
                    <Icon name="file" size={17} />
                  </button>
                  {!framework.isBuiltin && (
                    <button
                      type="button"
                      className="icon-btn"
                      title="编辑"
                      aria-label={'编辑：' + framework.name}
                      onClick={() => openEdit(framework)}
                    >
                      <Icon name="pen" size={17} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="icon-btn"
                    title="复制并编辑副本"
                    aria-label={'复制：' + framework.name}
                    disabled={busy !== null}
                    onClick={() => void duplicate(framework)}
                  >
                    <Icon name="copy" size={17} />
                  </button>
                  {!framework.isBuiltin && (
                    <button
                      type="button"
                      className="icon-btn is-danger"
                      title="删除"
                      aria-label={'删除：' + framework.name}
                      disabled={busy === `del-${framework.id}`}
                      onClick={() => setDeleting(framework)}
                    >
                      <Icon name="trash" size={17} />
                    </button>
                  )}
                  <Button
                    variant="primary"
                    size="sm"
                    data-testid={`framework-use-${framework.id}`}
                    disabled={busy !== null}
                    onClick={() => openGenerate(framework)}
                  >
                    用此框架生成 <Icon name="arrow-right" size={15} />
                  </Button>
                </footer>
              </article>
            ))}
          </div>
        )}
      </div>
      {deleting !== null && (
        <Modal
          title="删除框架？"
          onClose={() => !busy && setDeleting(null)}
          footer={
            <>
              <Button onClick={() => setDeleting(null)}>取消</Button>
              <Button
                variant="danger"
                disabled={busy !== null}
                onClick={async () => {
                  await remove(deleting);
                }}
              >
                确认删除
              </Button>
            </>
          }
        >
          <p>将删除「{deleting.name}」。此操作无法撤销。</p>
        </Modal>
      )}

      {detail ? (
        <Modal
          title={`框架结构 · ${detail.name}`}
          onClose={() => setDetail(null)}
          footer={
            <Button
              variant="primary"
              onClick={() => {
                setDetail(null);
                openGenerate(detail);
              }}
            >
              用此框架生成
            </Button>
          }
        >
          <p className="text-sm">{detail.summary}</p>
          <div className="framework-table">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>槽位</th>
                  <th>占比</th>
                  <th>角色</th>
                  <th>公式</th>
                </tr>
              </thead>
              <tbody>
                {detail.slots.map((slot) => (
                  <tr key={slot.stepNo}>
                    <td>{slot.stepNo}</td>
                    <td>{slot.name}</td>
                    <td>{slot.pct}%</td>
                    <td>{ROLE_LABELS[slot.roleTag] ?? slot.roleTag}</td>
                    <td>
                      {slot.formula}
                      {slot.writingTips && <p className="muted">{slot.writingTips}</p>}
                      {slot.exampleSnippet && <p>示例：{slot.exampleSnippet}</p>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3>必填真实事实</h3>
          <ul>
            {detail.requiredFacts.map((fact) => (
              <li key={fact.key} className="text-sm">
                {fact.label}（{fact.key}）{fact.required ? ' · 必填' : ' · 可选'} —{' '}
                {fact.placeholder}
              </li>
            ))}
          </ul>
          {detail.constraints.length > 0 ? (
            <>
              <h3>硬约束</h3>
              <ul>
                {detail.constraints.map((c) => (
                  <li key={c} className="text-sm">
                    {c}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <p className="text-xs muted">
            适配平台：{detail.platformFit.map((p) => PLATFORM_LABELS[p] ?? p).join('、')} · 目标时长{' '}
            {detail.targetDurationSec} 秒{detail.sourceRefId ? ' · 由拆解报告沉淀' : ''}
          </p>
        </Modal>
      ) : null}

      {generateTarget && (
        <FrameworkJourney
          framework={generateTarget}
          onClose={() => setGenerateTarget(null)}
          onApplied={() => currentLoad.current()}
        />
      )}
      {createOpen ? (
        <Modal
          title={editingId !== null ? '编辑文案框架' : '新建文案框架'}
          testId="framework-editor"
          onClose={closeEditor}
          footer={
            <>
              <div style={{ marginRight: 'auto' }} className="text-xs" role="status">
                {draftProblem || '结构与事实字段已就绪'}
              </div>
              <Button variant="ghost" disabled={busy === 'create'} onClick={closeEditor}>
                取消
              </Button>
              <Button
                variant="primary"
                disabled={busy === 'create' || Boolean(draftProblem)}
                onClick={() => void saveFramework()}
              >
                {busy === 'create' ? '保存中…' : editingId !== null ? '保存修改' : '保存框架'}
              </Button>
            </>
          }
        >
          {editFailure && (
            <p role="alert" className="fw-failure">
              {editFailure} 输入内容仍在，请检查后重试。
            </p>
          )}
          <fieldset
            className="fw-edit-fields"
            disabled={busy === 'create'}
            onChange={() => setActiveEdit(true)}
            onClick={(e) => {
              if ((e.target as HTMLElement).closest('button')) setActiveEdit(true);
            }}
          >
            <div className="form-grid">
              <div className="field">
                <label className="field-label" htmlFor="fw-1">
                  框架名称
                </label>
                <input
                  id="fw-1"
                  className="input"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="fw-2">
                  分类
                </label>
                <select
                  id="fw-2"
                  className="select"
                  value={draft.category}
                  onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_LABELS[c]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="fw-3">
                简介
              </label>
              <input
                id="fw-3"
                className="input"
                value={draft.summary}
                onChange={(e) => setDraft({ ...draft, summary: e.target.value })}
              />
            </div>
            <div className="form-grid">
              <div className="field">
                <label className="field-label" htmlFor="fw-4">
                  目标时长（秒）
                </label>
                <input
                  id="fw-4"
                  className="input"
                  type="number"
                  min={1}
                  value={draft.targetDurationSec}
                  onChange={(e) =>
                    setDraft({ ...draft, targetDurationSec: Number(e.target.value) })
                  }
                />
              </div>
              <div className="field">
                <div className="field-label">适配平台</div>
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  {PLATFORMS.map((p) => (
                    <label key={p} className="text-sm">
                      <input
                        type="checkbox"
                        checked={draft.platformFit.includes(p)}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            platformFit: e.target.checked
                              ? [...prev.platformFit, p]
                              : prev.platformFit.filter((x) => x !== p),
                          }))
                        }
                      />{' '}
                      {PLATFORM_LABELS[p]}
                    </label>
                  ))}
                </div>
              </div>
            </div>
            <div className="fw-distribute">
              <h3>分段占比 {slotSum}% / 100%</h3>
              <Button
                size="sm"
                onClick={() => {
                  setActiveEdit(true);
                  setDraft((prev) => ({
                    ...prev,
                    slots: prev.slots.map((slot, i) => ({
                      ...slot,
                      pct:
                        Math.floor(100 / prev.slots.length) + (i < 100 % prev.slots.length ? 1 : 0),
                    })),
                  }));
                }}
              >
                均分占比
              </Button>
            </div>
            {draft.slots.map((slot, index) => (
              <div key={index} className="framework-editor-slot">
                <div className="form-grid">
                  <div className="field">
                    <label className="field-label" htmlFor={'fw-5-' + index}>
                      名称
                    </label>
                    <input
                      id={'fw-5-' + index}
                      className="input"
                      value={slot.name}
                      onChange={(e) => updateSlot(index, { name: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor={'fw-6-' + index}>
                      占比 %
                    </label>
                    <input
                      id={'fw-6-' + index}
                      className="input"
                      type="number"
                      min={5}
                      max={60}
                      value={slot.pct}
                      onChange={(e) => updateSlot(index, { pct: Number(e.target.value) })}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor={'fw-7-' + index}>
                      角色
                    </label>
                    <select
                      id={'fw-7-' + index}
                      className="select"
                      value={slot.roleTag}
                      onChange={(e) => updateSlot(index, { roleTag: e.target.value })}
                    >
                      {Object.keys(ROLE_LABELS).map((role) => (
                        <option key={role} value={role}>
                          {ROLE_LABELS[role]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor={'fw-8-' + index}>
                      公式（用 {'{事实}'} 占位）
                    </label>
                    <input
                      id={'fw-8-' + index}
                      className="input"
                      value={slot.formula}
                      onChange={(e) => updateSlot(index, { formula: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor={'fw-9-' + index}>
                      写作要点
                    </label>
                    <input
                      id={'fw-9-' + index}
                      className="input"
                      value={slot.writingTips}
                      onChange={(e) => updateSlot(index, { writingTips: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor={'fw-10-' + index}>
                      简短示例
                    </label>
                    <input
                      id={'fw-10-' + index}
                      className="input"
                      value={slot.exampleSnippet}
                      onChange={(e) => updateSlot(index, { exampleSnippet: e.target.value })}
                    />
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={draft.slots.length <= 3}
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      slots: prev.slots.filter((_, i) => i !== index),
                    }))
                  }
                >
                  删除槽位
                </Button>
              </div>
            ))}
            <Button
              variant="secondary"
              size="sm"
              disabled={draft.slots.length >= 7}
              onClick={() =>
                setDraft((prev) => ({
                  ...prev,
                  slots: [...prev.slots, emptySlot(prev.slots.length + 1)],
                }))
              }
            >
              + 加槽位
            </Button>
            <h3>事实字段（至少 2 项，按需设为必填）</h3>
            {draft.requiredFacts.map((fact, index) => (
              <div key={index} className="framework-editor-slot">
                <div className="form-grid">
                  <div className="field">
                    <label className="field-label" htmlFor={'fw-11-' + index}>
                      键
                    </label>
                    <input
                      id={'fw-11-' + index}
                      className="input"
                      value={fact.key}
                      onChange={(e) => updateFact(index, { key: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor={'fw-12-' + index}>
                      标签
                    </label>
                    <input
                      id={'fw-12-' + index}
                      className="input"
                      value={fact.label}
                      onChange={(e) => updateFact(index, { label: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor={'fw-13-' + index}>
                      占位提示
                    </label>
                    <input
                      id={'fw-13-' + index}
                      className="input"
                      value={fact.placeholder}
                      onChange={(e) => updateFact(index, { placeholder: e.target.value })}
                    />
                  </div>
                  <label className="text-sm">
                    <input
                      type="checkbox"
                      checked={fact.required}
                      onChange={(e) => updateFact(index, { required: e.target.checked })}
                    />{' '}
                    必填
                  </label>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={draft.requiredFacts.length <= 2}
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      requiredFacts: prev.requiredFacts.filter((_, i) => i !== index),
                    }))
                  }
                >
                  删除
                </Button>
              </div>
            ))}
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                setDraft((prev) => ({
                  ...prev,
                  requiredFacts: [
                    ...prev.requiredFacts,
                    {
                      key: Array.from(
                        { length: prev.requiredFacts.length + 1 },
                        (_, i) => 'fact_' + (i + 1),
                      ).find((k) => !prev.requiredFacts.some((f) => f.key === k))!,
                      label: '',
                      placeholder: '',
                      required: false,
                    },
                  ],
                }))
              }
            >
              + 加事实项
            </Button>
            <div className="field" style={{ marginTop: 12 }}>
              <label className="field-label" htmlFor="fw-14">
                硬约束（每行一条）
              </label>
              <textarea
                id="fw-14"
                className="input"
                rows={3}
                value={constraintsText}
                onChange={(e) => setConstraintsText(e.target.value)}
              />
            </div>
          </fieldset>
        </Modal>
      ) : null}
    </div>
  );
}
