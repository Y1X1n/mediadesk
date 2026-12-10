import type { ReactNode } from 'react';
import { useEffect, useMemo, useState } from 'react';
import type { CopyFrameworkDto, FrameworkCategoryDto } from '../shared/types';
import { CHANNEL_PLATFORM_LABELS } from '../shared/types';
import { api, errorMessage, unwrap } from '../lib/api';
import { apiV6 } from '../lib/api-v6';
import { useApp } from '../state/AppContext';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import { useToast } from './ui/Toast';

export const FRAMEWORK_CATEGORY_LABELS: Record<FrameworkCategoryDto, string> = {
  pain_reversal: '痛点反转',
  case_demo: '案例实操',
  checklist: '清单盘点',
  story_empathy: '故事共鸣',
  opinion_debate: '观点争议',
  store_local: '门店/同城引流',
  compare_review: '对比测评',
  long_article: '公众号深度长文',
};

const ROLE_COLORS: Record<string, string> = {
  hook: '#EA580C',
  pain: '#DC2626',
  proof: '#2563EB',
  method: '#047857',
  turn: '#7C3AED',
  cta: '#0F172A',
};

interface FrameworkComposerProps {
  frameworks: CopyFrameworkDto[];
  projectId?: string | null;
  projectTitle?: string;
  initialFrameworkId?: string;
  initialFacts?: Record<string, string>;
  onClose: () => void;
  onDone: (projectId: string) => void;
}

export function FrameworkComposer({
  frameworks,
  projectId = null,
  projectTitle = '',
  initialFrameworkId,
  initialFacts,
  onClose,
  onDone,
}: FrameworkComposerProps): ReactNode {
  const { accounts, activeAccountId, refreshProjects } = useApp();
  const toast = useToast();
  const [selectedId, setSelectedId] = useState<string>(
    initialFrameworkId ?? frameworks[0]?.id ?? '',
  );
  const [facts, setFacts] = useState<Record<string, string>>(initialFacts ?? {});
  const [title, setTitle] = useState(projectTitle);
  const [accountId, setAccountId] = useState<string>(
    activeAccountId === 'all' ? (accounts[0]?.id ?? '') : activeAccountId,
  );
  const [busy, setBusy] = useState<'attach' | 'generate' | null>(null);

  const selected = useMemo(
    () => frameworks.find((framework) => framework.id === selectedId) ?? null,
    [frameworks, selectedId],
  );

  useEffect(() => {
    if (selectedId.length === 0 && frameworks[0] !== undefined) {
      setSelectedId(frameworks[0].id);
    }
  }, [frameworks, selectedId]);

  useEffect(() => {
    if (initialFacts !== undefined && Object.keys(initialFacts).length > 0) {
      setFacts(initialFacts);
    } else {
      setFacts({});
    }
  }, [selectedId, initialFacts]);

  const missing = (selected?.requiredFacts ?? []).filter(
    (fact) => fact.required && (facts[fact.key] ?? '').trim().length === 0,
  );

  const ensureProject = async (): Promise<string> => {
    if (!selected) {
      throw new Error('请先选择一套文案框架。');
    }
    if (missing.length > 0) {
      throw new Error(`请先填写必填真实事实：${missing.map((fact) => fact.label).join('、')}`);
    }
    let id = projectId;
    if (id === null) {
      const project = await unwrap(
        api.projects.create({
          title: title.trim().length > 0 ? title.trim() : selected.name,
          ...(accountId.length > 0 ? { accountId } : {}),
        }),
      );
      id = project.id;
    }
    await unwrap(apiV6.projects.attachFramework(id, selected.id, facts));
    return id;
  };

  const attachOnly = async (): Promise<void> => {
    if (!selected) {
      toast.notify('请先选择一套文案框架。', 'error');
      return;
    }
    setBusy('attach');
    try {
      const id = await ensureProject();
      await refreshProjects();
      toast.notify('已创建项目并带入创作台，可继续填写或生成。', 'success');
      onDone(id);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const generate = async (): Promise<void> => {
    if (!selected) {
      toast.notify('请先选择一套文案框架。', 'error');
      return;
    }
    setBusy('generate');
    try {
      const id = await ensureProject();
      const result = await unwrap(
        apiV6.frameworks.generate(selected.id, {
          projectId: id,
          facts,
          accountId: accountId.length > 0 ? accountId : null,
        }),
      );
      await refreshProjects();
      toast.notify(`已按框架生成 ${result.versions.length} 版脚本并进入创作台。`, 'success');
      onDone(id);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal
      title={selected === null ? '选择文案框架' : `用「${selected.name}」写稿`}
      onClose={onClose}
      testId="framework-composer"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button
            variant="secondary"
            disabled={busy !== null || selected === null}
            onClick={() => void attachOnly()}
          >
            {busy === 'attach' ? '带入中…' : '仅带入创作台'}
          </Button>
          <Button
            variant="primary"
            data-testid="framework-generate"
            disabled={busy !== null || selected === null || missing.length > 0}
            onClick={() => void generate()}
          >
            {busy === 'generate' ? 'pi 生成中…' : '按框架生成 3 版脚本'}
          </Button>
        </>
      }
    >
      <div className="framework-composer">
        <div className="field">
          <label className="field-label">选择框架</label>
          <select
            className="select"
            data-testid="framework-select"
            value={selectedId}
            onChange={(event) => setSelectedId(event.target.value)}
          >
            {frameworks.map((framework) => (
              <option key={framework.id} value={framework.id}>
                {framework.name} · {FRAMEWORK_CATEGORY_LABELS[framework.category]}
              </option>
            ))}
          </select>
        </div>

        {selected === null ? null : (
          <>
            <div className="framework-structure" aria-label="框架结构占比">
              {selected.slots.map((slot) => (
                <span
                  key={slot.stepNo}
                  className="framework-structure-seg"
                  style={{
                    width: `${slot.pct}%`,
                    background: ROLE_COLORS[slot.roleTag] ?? '#475569',
                  }}
                  title={`${slot.name} ${slot.pct}%`}
                >
                  {slot.pct}%
                </span>
              ))}
            </div>
            <div className="framework-meta-line">
              {selected.platformFit
                .map((platform) => CHANNEL_PLATFORM_LABELS[platform] ?? platform)
                .join(' / ')}{' '}
              · 目标 {selected.targetDurationSec} 秒 · 已使用 {selected.usageCount} 次
            </div>
            <div className="framework-constraints">
              {selected.constraints.map((constraint) => (
                <span key={constraint} className="badge is-neutral">
                  {constraint}
                </span>
              ))}
            </div>

            {projectId === null ? (
              <div className="form-grid">
                <div className="field">
                  <label className="field-label">新项目标题</label>
                  <input
                    className="input"
                    data-testid="framework-project-title"
                    value={title}
                    placeholder={selected.name}
                    onChange={(event) => setTitle(event.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="field-label">账号人设（可选）</label>
                  <select
                    className="select"
                    value={accountId}
                    onChange={(event) => setAccountId(event.target.value)}
                  >
                    <option value="">不绑定账号</option>
                    {accounts.map((account) => (
                      <option key={account.id} value={account.id}>
                        {account.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : null}

            <div className="section-title">填写真实事实（AI 绝不替你编造）</div>
            {selected.requiredFacts.map((fact) => (
              <div key={fact.key} className="field">
                <label className="field-label">
                  {fact.label}
                  {fact.required ? <span className="required-dot"> *</span> : null}
                </label>
                <textarea
                  className="textarea"
                  rows={2}
                  data-testid={`fact-${fact.key}`}
                  value={facts[fact.key] ?? ''}
                  placeholder={fact.placeholder}
                  onChange={(event) => {
                    const value = event.target.value;
                    setFacts((current) => ({ ...current, [fact.key]: value }));
                  }}
                />
              </div>
            ))}
            {missing.length > 0 ? (
              <div className="field-hint is-warning">
                还需填写：{missing.map((fact) => fact.label).join('、')}
              </div>
            ) : null}
          </>
        )}
      </div>
    </Modal>
  );
}
