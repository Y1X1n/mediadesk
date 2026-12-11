import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import type {
  CopyFrameworkDto,
  FrameworkDraftDto,
  FrameworkSlotDto,
  RequiredFactDto,
} from '../shared/types';
import { useApp } from '../state/AppContext';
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
const ROLE_LABELS: Record<string, string> = {
  hook: '钩子', pain: '痛点', proof: '证据', method: '方法', turn: '转折', cta: '行动收口',
};
const PLATFORMS = ['douyin', 'xiaohongshu', 'bilibili', 'channels', 'wechat', 'youtube', 'x'];
const PLATFORM_LABELS: Record<string, string> = {
  douyin: '抖音', xiaohongshu: '小红书', bilibili: 'B站', channels: '视频号',
  wechat: '公众号', youtube: 'YouTube', x: 'X',
};

function emptySlot(stepNo: number): FrameworkSlotDto {
  return { stepNo, name: '', pct: 20, roleTag: 'method', formula: '', writingTips: '', exampleSnippet: '' };
}

export function FrameworksPage(): ReactNode {
  const { projects, refreshProjects } = useApp();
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
  const [generateProjectId, setGenerateProjectId] = useState('');
  const [generateFacts, setGenerateFacts] = useState<Record<string, string>>({});
  const [generateResult, setGenerateResult] = useState<string>('');

  const [draft, setDraft] = useState<FrameworkDraftDto>({
    name: '', category: 'case_demo', summary: '', platformFit: ['douyin'],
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
    try {
      const list = await unwrap(
        window.mediadesk.frameworks.list({
          ...(category === 'all' ? {} : { category }),
          ...(platform === 'all' ? {} : { platform }),
          ...(keyword.trim() ? { keyword: keyword.trim() } : {}),
        }),
      );
      setFrameworks(list);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  }, [category, platform, keyword, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const duplicate = async (framework: CopyFrameworkDto): Promise<void> => {
    setBusy(`dup-${framework.id}`);
    try {
      await unwrap(window.mediadesk.frameworks.duplicate(framework.id));
      await load();
      toast.notify('已复制为新框架，可在副本上修改。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const remove = async (framework: CopyFrameworkDto): Promise<void> => {
    setBusy(`del-${framework.id}`);
    try {
      await unwrap(window.mediadesk.frameworks.delete(framework.id));
      await load();
      toast.notify('框架已删除。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const openGenerate = (framework: CopyFrameworkDto): void => {
    setGenerateTarget(framework);
    setGenerateProjectId(projects[0]?.id ?? '');
    const facts: Record<string, string> = {};
    for (const fact of framework.requiredFacts) facts[fact.key] = '';
    setGenerateFacts(facts);
    setGenerateResult('');
  };

  const runGenerate = async (): Promise<void> => {
    if (!generateTarget) return;
    if (!generateProjectId) {
      toast.notify('请选择目标项目（先在项目工作台新建项目）。', 'error');
      return;
    }
    setBusy('generate');
    try {
      const result = await unwrap(
        window.mediadesk.frameworks.generate({
          projectId: generateProjectId,
          frameworkId: generateTarget.id,
          facts: generateFacts,
        }),
      );
      await refreshProjects();
      await load();
      setGenerateResult(
        `已生成 3 版并保存到项目「${result.project.title}」：${result.versions
          .map((v) => `${v.label}（${v.charCount} 字）`)
          .join('、')}。全文主稿已设为第 1 版，可到创作室继续修改。`,
      );
      toast.notify('框架脚本已生成。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const openCreate = (): void => {
    setEditingId(null);
    setDraft({
      name: '', category: 'case_demo', summary: '', platformFit: ['douyin'],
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
    setEditingId(framework.id);
    setDraft({
      name: framework.name, category: framework.category, summary: framework.summary,
      platformFit: [...framework.platformFit], targetDurationSec: framework.targetDurationSec,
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
    setBusy('create');
    try {
      const input: FrameworkDraftDto = {
        ...draft,
        slots: draft.slots.map((slot, index) => ({ ...slot, stepNo: index + 1 })),
        constraints: constraintsText.split('\n').map((s) => s.trim()).filter(Boolean),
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
      await load();
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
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
      requiredFacts: prev.requiredFacts.map((fact, i) => (i === index ? { ...fact, ...patch } : fact)),
    }));
  };

  return (
    <div data-testid="page-frameworks" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <PageHeader
        title="文案框架库"
        subtitle="编导框架 = 槽位占比 + 公式 + 必填真实事实；生成时只用你提供的事实填空"
        actions={
          <Button variant="primary" size="sm" data-testid="framework-create-open" onClick={openCreate}>
            新建框架
          </Button>
        }
      />
      <div className="page-canvas" style={{ padding: '4px 24px 24px', overflowY: 'auto' }}>
        <div className="discover-tabs">
          <button type="button" className={`chip${category === 'all' ? ' is-on' : ''}`} onClick={() => setCategory('all')}>
            全部
          </button>
          {CATEGORIES.map((entry) => (
            <button
              key={entry}
              type="button"
              className={`chip${category === entry ? ' is-on' : ''}`}
              onClick={() => setCategory(entry)}
            >
              {CATEGORY_LABELS[entry]}
            </button>
          ))}
        </div>
        <div className="row" style={{ marginBottom: 12 }}>
          <input
            className="input"
            placeholder="搜索框架名称 / 简介…"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
          <select className="select" value={platform} onChange={(e) => setPlatform(e.target.value)}>
            <option value="all">全部平台</option>
            {PLATFORMS.map((p) => (
              <option key={p} value={p}>{PLATFORM_LABELS[p]}</option>
            ))}
          </select>
          <span className="text-xs muted">共 {frameworks.length} 个框架（内置 {frameworks.filter((f) => f.isBuiltin).length} 个）</span>
        </div>
        {frameworks.length === 0 ? (
          <EmptyState icon="pen" title="暂无框架" description="内置 8 个编导框架首次打开自动播种；也可新建自己的框架。" />
        ) : (
          <div className="channel-grid">
            {frameworks.map((framework) => (
              <div key={framework.id} className="channel-card">
                <div className="channel-head">
                  <span className="platform-name">{CATEGORY_LABELS[framework.category] ?? framework.category}</span>
                  <span className="badge is-accent">{framework.isBuiltin ? '内置' : '自建'}</span>
                </div>
                <div className="channel-name">{framework.name}</div>
                <p className="text-sm">{framework.summary}</p>
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  {framework.platformFit.map((p) => (
                    <span key={p} className="chip">{PLATFORM_LABELS[p] ?? p}</span>
                  ))}
                  <span className="text-xs muted">目标 {framework.targetDurationSec} 秒 · 用过 {framework.usageCount} 次</span>
                </div>
                <div className="text-xs muted">
                  {framework.slots.map((slot) => `${slot.name} ${slot.pct}%`).join(' → ')}
                </div>
                <div className="channel-actions">
                  <Button variant="ghost" size="sm" disabled={busy === `view-${framework.id}`} onClick={() => void openDetail(framework)}>查看结构</Button>
                  {!framework.isBuiltin ? (
                    <Button variant="ghost" size="sm" onClick={() => openEdit(framework)}>编辑</Button>
                  ) : null}
                  <Button variant="ghost" size="sm" disabled={busy === `dup-${framework.id}`} onClick={() => void duplicate(framework)}>
                    复制副本
                  </Button>
                  <Button variant="primary" size="sm" onClick={() => openGenerate(framework)}>用此框架生成</Button>
                  {!framework.isBuiltin ? (
                    <Button variant="ghost" size="sm" disabled={busy === `del-${framework.id}`} onClick={() => void remove(framework)}>
                      删除
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {detail ? (
        <Modal title={`框架结构 · ${detail.name}`} onClose={() => setDetail(null)}>
          <p className="text-sm">{detail.summary}</p>
          <table>
            <thead>
              <tr><th>#</th><th>槽位</th><th>占比</th><th>角色</th><th>公式</th></tr>
            </thead>
            <tbody>
              {detail.slots.map((slot) => (
                <tr key={slot.stepNo}>
                  <td>{slot.stepNo}</td>
                  <td>{slot.name}</td>
                  <td>{slot.pct}%</td>
                  <td>{ROLE_LABELS[slot.roleTag] ?? slot.roleTag}</td>
                  <td>{slot.formula}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3>必填真实事实</h3>
          <ul>
            {detail.requiredFacts.map((fact) => (
              <li key={fact.key} className="text-sm">
                {fact.label}（{fact.key}）{fact.required ? ' · 必填' : ' · 可选'} — {fact.placeholder}
              </li>
            ))}
          </ul>
          {detail.constraints.length > 0 ? (
            <>
              <h3>硬约束</h3>
              <ul>
                {detail.constraints.map((c) => (
                  <li key={c} className="text-sm">{c}</li>
                ))}
              </ul>
            </>
          ) : null}
          <p className="text-xs muted">
            适配平台：{detail.platformFit.map((p) => PLATFORM_LABELS[p] ?? p).join('、')} · 目标时长 {detail.targetDurationSec} 秒
            {detail.sourceRefId ? ' · 由拆解报告沉淀' : ''}
          </p>
        </Modal>
      ) : null}

      {generateTarget ? (
        <Modal
          title={`用框架生成 · ${generateTarget.name}`}
          onClose={() => setGenerateTarget(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setGenerateTarget(null)}>关闭</Button>
              <Button variant="primary" disabled={busy === 'generate'} onClick={() => void runGenerate()}>
                {busy === 'generate' ? '生成中（调模型）…' : '生成 3 版脚本'}
              </Button>
            </>
          }
        >
          <div className="field">
            <label className="field-label">目标项目</label>
            <select className="select" value={generateProjectId} onChange={(e) => setGenerateProjectId(e.target.value)}>
              <option value="">请选择项目</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>{project.title}</option>
              ))}
            </select>
          </div>
          <p className="text-sm muted">生成规则：只能用下面你填写的真实事实填框架，绝不编造数字与案例；3 版同框架不同切入角。</p>
          {generateTarget.requiredFacts.map((fact) => (
            <div className="field" key={fact.key}>
              <label className="field-label">
                {fact.label}（{fact.key}）{fact.required ? ' · 必填' : ' · 可选'}
              </label>
              <input
                className="input"
                placeholder={fact.placeholder}
                value={generateFacts[fact.key] ?? ''}
                onChange={(e) => setGenerateFacts((prev) => ({ ...prev, [fact.key]: e.target.value }))}
              />
            </div>
          ))}
          {generateResult ? <p role="status">{generateResult}</p> : null}
        </Modal>
      ) : null}

      {createOpen ? (
        <Modal
          title={editingId !== null ? "编辑文案框架" : "新建文案框架"}
          onClose={() => setCreateOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setCreateOpen(false)}>取消</Button>
              <Button variant="primary" disabled={busy === 'create'} onClick={() => void saveFramework()}>
                {busy === 'create' ? '保存中…' : editingId !== null ? '保存修改' : '保存框架'}
              </Button>
            </>
          }
        >
          <div className="form-grid">
            <div className="field">
              <label className="field-label">框架名称</label>
              <input className="input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </div>
            <div className="field">
              <label className="field-label">分类</label>
              <select className="select" value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })}>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="field">
            <label className="field-label">简介</label>
            <input className="input" value={draft.summary} onChange={(e) => setDraft({ ...draft, summary: e.target.value })} />
          </div>
          <div className="form-grid">
            <div className="field">
              <label className="field-label">目标时长（秒）</label>
              <input
                className="input" type="number" min={5}
                value={draft.targetDurationSec}
                onChange={(e) => setDraft({ ...draft, targetDurationSec: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label className="field-label">适配平台</label>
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
          <h3>槽位（占比合计须为 100，当前 {slotSum}）</h3>
          {draft.slots.map((slot, index) => (
            <div key={index} className="row" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <div className="field">
                <label className="field-label">名称</label>
                <input className="input" value={slot.name} onChange={(e) => updateSlot(index, { name: e.target.value })} />
              </div>
              <div className="field">
                <label className="field-label">占比 %</label>
                <input className="input" type="number" min={5} max={60} value={slot.pct} onChange={(e) => updateSlot(index, { pct: Number(e.target.value) })} />
              </div>
              <div className="field">
                <label className="field-label">角色</label>
                <select className="select" value={slot.roleTag} onChange={(e) => updateSlot(index, { roleTag: e.target.value })}>
                  {Object.keys(ROLE_LABELS).map((role) => (
                    <option key={role} value={role}>{ROLE_LABELS[role]}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label className="field-label">公式（用 {'{事实}'} 占位）</label>
                <input className="input" value={slot.formula} onChange={(e) => updateSlot(index, { formula: e.target.value })} />
              </div>
              <Button
                variant="ghost" size="sm"
                disabled={draft.slots.length <= 3}
                onClick={() => setDraft((prev) => ({ ...prev, slots: prev.slots.filter((_, i) => i !== index) }))}
              >
                删除槽位
              </Button>
            </div>
          ))}
          <Button
            variant="secondary" size="sm"
            disabled={draft.slots.length >= 7}
            onClick={() => setDraft((prev) => ({ ...prev, slots: [...prev.slots, emptySlot(prev.slots.length + 1)] }))}
          >
            + 加槽位
          </Button>
          <h3>必填真实事实（至少 2 项）</h3>
          {draft.requiredFacts.map((fact, index) => (
            <div key={index} className="row" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <div className="field">
                <label className="field-label">键</label>
                <input className="input" value={fact.key} onChange={(e) => updateFact(index, { key: e.target.value })} />
              </div>
              <div className="field">
                <label className="field-label">标签</label>
                <input className="input" value={fact.label} onChange={(e) => updateFact(index, { label: e.target.value })} />
              </div>
              <div className="field">
                <label className="field-label">占位提示</label>
                <input className="input" value={fact.placeholder} onChange={(e) => updateFact(index, { placeholder: e.target.value })} />
              </div>
              <label className="text-sm">
                <input type="checkbox" checked={fact.required} onChange={(e) => updateFact(index, { required: e.target.checked })} /> 必填
              </label>
              <Button
                variant="ghost" size="sm"
                disabled={draft.requiredFacts.length <= 2}
                onClick={() => setDraft((prev) => ({ ...prev, requiredFacts: prev.requiredFacts.filter((_, i) => i !== index) }))}
              >
                删除
              </Button>
            </div>
          ))}
          <Button
            variant="secondary" size="sm"
            onClick={() =>
              setDraft((prev) => ({
                ...prev,
                requiredFacts: [
                  ...prev.requiredFacts,
                  { key: `fact_${prev.requiredFacts.length + 1}`, label: '', placeholder: '', required: false },
                ],
              }))
            }
          >
            + 加事实项
          </Button>
          <div className="field" style={{ marginTop: 12 }}>
            <label className="field-label">硬约束（每行一条）</label>
            <textarea className="input" rows={3} value={constraintsText} onChange={(e) => setConstraintsText(e.target.value)} />
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
