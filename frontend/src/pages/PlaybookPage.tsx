import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import type { PlaybookDetailDto, PlaybookProductDto } from '../shared/types';
import { errorMessage, unwrap } from '../lib/api';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { useToast } from '../components/ui/Toast';
import { FactRegisterPanel } from '../features/playbook/FactRegisterPanel';
import { IdeaMatrixPanel } from '../features/playbook/IdeaMatrixPanel';
import { BenchmarkAccountsPanel } from '../features/playbook/BenchmarkAccountsPanel';
import { RulesEditorPanel } from '../features/playbook/RulesEditorPanel';
import { GlobalSopPanel } from '../features/playbook/GlobalSopPanel';
import { FactExtractDialog } from '../features/playbook/FactExtractDialog';
import {
  BLOCKED_FORMAT_PRESETS,
  FORMAT_PRESETS,
  PLATFORM_OPTIONS,
  platformLabel,
} from '../features/playbook/labels';

export function PlaybookPage(): ReactNode {
  const toast = useToast();
  const { activeAccountId, setPage, setActiveProjectId, refreshProjects } = useApp();
  const [products, setProducts] = useState<PlaybookProductDto[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<PlaybookDetailDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newMarket, setNewMarket] = useState('');
  const [newPlatform, setNewPlatform] = useState('tiktok');
  const [tab, setTab] = useState<'matrix' | 'facts' | 'accounts' | 'rules'>('facts');
  const [audienceDraft, setAudienceDraft] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [extractOpen, setExtractOpen] = useState(false);

  const loadList = useCallback(
    async (preferId?: string | null) => {
      try {
        const list = await unwrap(
          window.mediadesk.playbook.list(
            activeAccountId === 'all' ? undefined : { accountId: activeAccountId },
          ),
        );
        setProducts(list);
        const nextId = preferId ?? (list.some((p) => p.id === selectedId) ? selectedId : list[0]?.id ?? null);
        setSelectedId(nextId);
        if (nextId) {
          const d = await unwrap(window.mediadesk.playbook.get(nextId));
          setDetail(d);
          setAudienceDraft(d.product.audienceNote);
        } else {
          setDetail(null);
        }
      } catch (err) {
        toast.notify(errorMessage(err), 'error');
      } finally {
        setLoading(false);
      }
    },
    [activeAccountId, selectedId, toast],
  );

  useEffect(() => {
    void loadList();
  }, [activeAccountId]);

  const selectProduct = async (id: string): Promise<void> => {
    setSelectedId(id);
    try {
      const d = await unwrap(window.mediadesk.playbook.get(id));
      setDetail(d);
      setAudienceDraft(d.product.audienceNote);
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    }
  };

  const syncDetail = (next: PlaybookDetailDto): void => {
    setDetail(next);
    setAudienceDraft(next.product.audienceNote);
    setProducts((list) => {
      const exists = list.some((p) => p.id === next.product.id);
      return exists
        ? list.map((p) => (p.id === next.product.id ? next.product : p))
        : [next.product, ...list];
    });
  };

  const createProduct = async (): Promise<void> => {
    if (!newName.trim()) return;
    try {
      const d = await unwrap(
        window.mediadesk.playbook.createProduct({
          name: newName.trim(),
          market: newMarket.trim(),
          platform: newPlatform,
          accountId: activeAccountId === 'all' ? null : activeAccountId,
          allowedFormats: ['产品实测', '对比实验', '真人口播'],
          blockedFormats: ['明星背书', '街头访谈'],
        }),
      );
      setCreating(false);
      setNewName('');
      setNewMarket('');
      setSelectedId(d.product.id);
      syncDetail(d);
      setTab('facts');
      toast.notify('已建立商品档案，请先录入关键事实', 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    }
  };

  const updateProductMeta = async (patch: {
    audienceNote?: string;
    allowedFormats?: string[];
    blockedFormats?: string[];
    platform?: string;
  }): Promise<void> => {
    if (!detail) return;
    setSavingProfile(true);
    try {
      const next = await unwrap(window.mediadesk.playbook.updateProduct(detail.product.id, patch));
      syncDetail(next);
      toast.notify('策略边界已更新', 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const toggleFormat = (listKey: 'allowedFormats' | 'blockedFormats', label: string): void => {
    if (!detail) return;
    const cur = detail.product[listKey];
    const next = cur.includes(label) ? cur.filter((x) => x !== label) : [...cur, label];
    void updateProductMeta({ [listKey]: next });
  };

  const handlePromoted = (projectId: string, next: PlaybookDetailDto): void => {
    syncDetail(next);
    void refreshProjects();
    setActiveProjectId(projectId);
    setPage('workspace');
  };

  return (
    <div className="pb-page" data-testid="page-playbook">
      <PageHeader
        title="商品档案与创意矩阵"
        count={products.length}
        actions={
          <div className="pb-head-actions">
            <Button variant="secondary" size="sm" data-testid="playbook-extract-facts" onClick={() => setExtractOpen(true)}>
              丢资料一键建事实
            </Button>
            <Button variant="primary" size="sm" data-testid="playbook-new-product" onClick={() => setCreating((v) => !v)}>
              ＋ 新建商品档案
            </Button>
          </div>
        }
      />

      <GlobalSopPanel />

      {creating && (
        <div className="pb-create-card" data-testid="playbook-create-form">
          <input
            type="text"
            value={newName}
            placeholder="商品 / 业务主题名称（例：40cm 充气圣诞装饰球）"
            onChange={(e) => setNewName(e.target.value)}
          />
          <input
            type="text"
            value={newMarket}
            placeholder="目标市场与语言（例：美国 / 英语 或 国内 / 中文）"
            onChange={(e) => setNewMarket(e.target.value)}
          />
          <select value={newPlatform} onChange={(e) => setNewPlatform(e.target.value)}>
            {PLATFORM_OPTIONS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
          <Button variant="primary" size="sm" data-testid="playbook-create-submit" onClick={() => void createProduct()}>
            建立档案
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setCreating(false)}>
            取消
          </Button>
        </div>
      )}

      {products.length > 0 && (
        <div className="pb-product-strip" role="tablist" aria-label="商品档案列表">
          {products.map((p) => (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={p.id === selectedId}
              className={`pb-product-tab${p.id === selectedId ? ' is-on' : ''}`}
              onClick={() => void selectProduct(p.id)}
            >
              <span className="pb-product-name">{p.name}</span>
              <span className="pb-product-meta tabular-nums">
                {platformLabel(p.platform)} · v{p.factRevision} · {p.ideaCount} 条
                {p.staleCount > 0 ? ` · ${p.staleCount} 待复核` : ''}
              </span>
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <div className="pb-empty-val" style={{ padding: 24 }}>
          正在读取商品档案…
        </div>
      ) : !detail ? (
        <EmptyState
          icon="library"
          title="还没有周期性商品与人群档案"
          description="新建档案后填入商品事实，即可按 SOP 生成创意矩阵。"
          action={
            <Button variant="primary" onClick={() => setCreating(true)}>
              建立第一个商品档案
            </Button>
          }
        />
      ) : (
        <>
          <section className="pb-overview-card">
            <div className="pb-overview-grid">
              <div className="pb-kpi">
                <span>事实档案版本</span>
                <strong className="tabular-nums">v{detail.product.factRevision}</strong>
                <small>已录入 {detail.product.factCount} 项事实</small>
              </div>
              <div className="pb-kpi">
                <span>矩阵创意总数</span>
                <strong className="tabular-nums">{detail.product.ideaCount}</strong>
                <small>
                  P1 优先 {detail.ideas.filter((i) => i.verdict.priority === 'P1').length} 条
                </small>
              </div>
              <div className="pb-kpi">
                <span>事实变更待复核</span>
                <strong className={`tabular-nums${detail.product.staleCount > 0 ? ' is-warn' : ''}`}>
                  {detail.product.staleCount}
                </strong>
                <small>{detail.product.staleCount > 0 ? '请核对受影响创意' : '与当前事实一致'}</small>
              </div>
              <div className="pb-kpi">
                <span>主发平台 / 市场</span>
                <strong>{platformLabel(detail.product.platform)}</strong>
                <small>{detail.product.market || '未填目标市场'}</small>
              </div>
            </div>

            <div className="pb-audience-box">
              <div className="pb-audience-col">
                <label className="pb-field-label" htmlFor="pb-audience-note">
                  七层人群情境洞察（写到可拍摄的人物状态、使用场景与购买障碍）
                </label>
                <div className="pb-audience-input-row">
                  <textarea
                    id="pb-audience-note"
                    rows={2}
                    value={audienceDraft}
                    placeholder="例：周末布置玄关和客厅的家庭用户，嫌树枝挂不下、怕便宜塑料显廉价，需要一镜实拍稳立与质感特写"
                    onChange={(e) => setAudienceDraft(e.target.value)}
                  />
                  <Button
                    size="sm"
                    disabled={savingProfile || audienceDraft === detail.product.audienceNote}
                    onClick={() => void updateProductMeta({ audienceNote: audienceDraft })}
                  >
                    保存洞察
                  </Button>
                </div>
              </div>
              <div className="pb-shell-col">
                <div className="pb-field-label">可拍外壳白名单（AI 优先推荐）</div>
                <div className="pb-pill-wrap">
                  {FORMAT_PRESETS.map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      className={`pb-pill${detail.product.allowedFormats.includes(fmt) ? ' is-on' : ''}`}
                      onClick={() => toggleFormat('allowedFormats', fmt)}
                    >
                      {fmt}
                    </button>
                  ))}
                </div>
                <div className="pb-field-label" style={{ marginTop: 8 }}>
                  不可拍外壳黑名单（筛选爆款时自动排除）
                </div>
                <div className="pb-pill-wrap">
                  {BLOCKED_FORMAT_PRESETS.map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      className={`pb-pill is-block${detail.product.blockedFormats.includes(fmt) ? ' is-on' : ''}`}
                      onClick={() => toggleFormat('blockedFormats', fmt)}
                    >
                      {fmt}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          <div className="pb-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'facts'}
              className={tab === 'facts' ? 'is-on' : ''}
              data-testid="playbook-tab-facts"
              onClick={() => setTab('facts')}
            >
              ① 商品事实档案（v{detail.product.factRevision}）
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'matrix'}
              className={tab === 'matrix' ? 'is-on' : ''}
              data-testid="playbook-tab-matrix"
              onClick={() => setTab('matrix')}
            >
              ② 内容创意矩阵（{detail.ideas.length}）
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'accounts'}
              className={tab === 'accounts' ? 'is-on' : ''}
              data-testid="playbook-tab-accounts"
              onClick={() => setTab('accounts')}
            >
              ③ 对标账号池（5+3+2）
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'rules'}
              className={tab === 'rules' ? 'is-on' : ''}
              data-testid="playbook-tab-rules"
              onClick={() => setTab('rules')}
            >
              ④ SOP 规则中心
            </button>
          </div>

          {tab === 'facts' ? (
            <FactRegisterPanel detail={detail} onUpdated={syncDetail} />
          ) : tab === 'matrix' ? (
            <IdeaMatrixPanel
              detail={detail}
              onUpdated={syncDetail}
              onPromoted={handlePromoted}
              onOpenSettings={() => setPage('settings')}
            />
          ) : tab === 'accounts' ? (
            <BenchmarkAccountsPanel
              productId={detail.product.id}
              target={detail.analysisTarget}
              targetHint={detail.analysisHint}
              onOpenSettings={() => setPage('settings')}
            />
          ) : (
            <RulesEditorPanel
              productId={detail.product.id}
              detail={detail}
              onExtracted={(next) => {
                setSelectedId(next.product.id);
                syncDetail(next);
                setTab('facts');
              }}
              onOpenSettings={() => setPage('settings')}
            />
          )}
        </>
      )}
      <FactExtractDialog
        open={extractOpen}
        productId={detail?.product.id}
        target={detail?.analysisTarget ?? null}
        targetHint={detail?.analysisHint ?? ''}
        onClose={() => setExtractOpen(false)}
        onDone={(next) => {
          setExtractOpen(false);
          setCreating(false);
          setSelectedId(next.product.id);
          syncDetail(next);
          setTab('facts');
        }}
        onOpenSettings={() => {
          setExtractOpen(false);
          setPage('settings');
        }}
      />
    </div>
  );
}
