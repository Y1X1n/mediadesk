import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import type {
  CorpusCardDto,
  CorpusCategory,
  PlaybookAssetDto,
  PlaybookProductDto,
  TrashItemDto,
} from '../shared/types';
import { errorMessage, unwrap } from '../lib/api';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { useToast } from '../components/ui/Toast';
import { platformLabel } from '../features/playbook/labels';
import { addToBasket } from '../features/scripts/citationBasketStore';
import { BarList } from '../components/charts/BarList';
import { Icon } from '../components/Icons';
import '../styles/dashboard-kit.css';

type LibTab = 'assets' | 'corpus' | 'trash';

const ASSET_KINDS: ReadonlyArray<{ id: string; label: string }> = [
  { id: '', label: '全部素材' },
  { id: 'ref_video', label: '参考片' },
  { id: 'product_media', label: '商品素材' },
  { id: 'broll_proof', label: '实拍证明' },
  { id: 'review_cut', label: '审片成片' },
  { id: 'comment_shot', label: '热评截图' },
];

const CORPUS_CATS: ReadonlyArray<{ id: string; label: string }> = [
  { id: '', label: '全部积木' },
  { id: 'hook', label: '开头钩子' },
  { id: 'structure', label: '视频结构' },
  { id: 'proof', label: '画面证明' },
  { id: 'pain_quote', label: '痛点原话' },
  { id: 'transition_cta', label: '转折收口' },
  { id: 'anti_pattern', label: '避坑反例' },
];

const KIND_LABEL: Record<string, string> = {
  script: '脚本', idea: '创意', reference: '参考片/拆片', account: '对标账号', asset: '素材', corpus: '语料',
  ref_video: '参考片', product_media: '商品素材', broll_proof: '实拍证明', review_cut: '审片成片', comment_shot: '热评截图',
};

function formatBytes(n: number): string {
  if (!n) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function AssetsLibraryPage(): ReactNode {
  const toast = useToast();
  const { activeAccountId, setPage } = useApp();
  const [products, setProducts] = useState<PlaybookProductDto[]>([]);
  const [productId, setProductId] = useState('');
  const [tab, setTab] = useState<LibTab>('assets');

  const [assetKind, setAssetKind] = useState('');
  const [assetQuery, setAssetQuery] = useState('');
  const [assets, setAssets] = useState<PlaybookAssetDto[]>([]);
  const [importOpen, setImportOpen] = useState(false);
  const [srcPath, setSrcPath] = useState('');
  const [srcTitle, setSrcTitle] = useState('');
  const [srcKind, setSrcKind] = useState('broll_proof');
  const [srcDuration, setSrcDuration] = useState('');

  const [corpusCat, setCorpusCat] = useState('');
  const [corpusQuery, setCorpusQuery] = useState('');
  const [corpus, setCorpus] = useState<CorpusCardDto[]>([]);
  const [cardOpen, setCardOpen] = useState(false);
  const [cardCat, setCardCat] = useState<CorpusCategory>('hook');
  const [cardTitle, setCardTitle] = useState('');
  const [cardContent, setCardContent] = useState('');
  const [cardTags, setCardTags] = useState('');

  const [trash, setTrash] = useState<TrashItemDto[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void unwrap(window.mediadesk.playbook.list(activeAccountId === 'all' ? undefined : { accountId: activeAccountId })).then((list) => {
      setProducts(list);
      setProductId(list[0]?.id ?? '');
    });
  }, [activeAccountId]);

  const loadAssets = useCallback(async () => {
    try {
      const res = await unwrap(window.mediadesk.asset.list({
        productId: productId || undefined, kind: assetKind || undefined, query: assetQuery.trim() || undefined,
      }));
      setAssets(res.items);
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    }
  }, [productId, assetKind, assetQuery, toast]);

  const loadCorpus = useCallback(async () => {
    try {
      const res = await unwrap(window.mediadesk.corpus.list({
        productId: productId || undefined, category: corpusCat || undefined, query: corpusQuery.trim() || undefined,
      }));
      setCorpus(res.items);
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    }
  }, [productId, corpusCat, corpusQuery, toast]);

  const loadTrash = useCallback(async () => {
    try {
      const res = await unwrap(window.mediadesk.trash.list({ productId: productId || undefined }));
      setTrash(res.items);
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    }
  }, [productId, toast]);

  useEffect(() => {
    if (tab === 'assets') void loadAssets();
    else if (tab === 'corpus') void loadCorpus();
    else void loadTrash();
  }, [tab, loadAssets, loadCorpus, loadTrash]);

  const importAsset = async (): Promise<void> => {
    if (!srcPath.trim()) {
      toast.notify('请填写本地素材文件路径', 'error');
      return;
    }
    setBusy(true);
    try {
      const res = await unwrap(window.mediadesk.asset.importLocal({
        productId: productId || undefined,
        kind: srcKind,
        path: srcPath.trim(),
        title: srcTitle.trim() || undefined,
        durationSec: Number(srcDuration) || undefined,
      }));
      setImportOpen(false);
      setSrcPath('');
      setSrcTitle('');
      setSrcDuration('');
      await loadAssets();
      toast.notify(res.deduped ? '相同内容素材已去重，无需重复入库' : `已按规范命名拷贝入库：${res.asset.relPath}`, 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const citeAsset = (a: PlaybookAssetDto): void => {
    addToBasket({
      kind: 'asset', id: a.id, title: a.title,
      content: `${KIND_LABEL[a.kind] ?? a.kind} · ${a.relPath}`,
      meta: { kind: a.kind, relPath: a.relPath, previewUrl: a.previewUrl, usageCount: a.usageCount },
    });
    toast.notify(`已加入引用篮：${a.title}`, 'success');
  };

  const deleteAsset = async (a: PlaybookAssetDto): Promise<void> => {
    try {
      await unwrap(window.mediadesk.asset.delete(a.id));
      await loadAssets();
      toast.notify('素材已移入回收站（30 天内可还原）', 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    }
  };

  const saveCorpus = async (): Promise<void> => {
    if (!cardContent.trim()) {
      toast.notify('请填写语料内容', 'error');
      return;
    }
    setBusy(true);
    try {
      await unwrap(window.mediadesk.corpus.save({
        productId: productId || null,
        category: cardCat,
        title: cardTitle.trim(),
        content: cardContent.trim(),
        tags: cardTags.split(/[、,，\s]+/).map((t) => t.trim()).filter(Boolean),
      }));
      setCardOpen(false);
      setCardTitle('');
      setCardContent('');
      setCardTags('');
      await loadCorpus();
      toast.notify('语料卡片已入库', 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const citeCorpus = (c: CorpusCardDto): void => {
    addToBasket({
      kind: 'corpus', id: c.id, title: c.title, content: c.content,
      meta: { category: c.category, categoryLabel: c.categoryLabel, usageCount: c.usageCount, winCount: c.winCount },
    });
    toast.notify(`已加入引用篮：${c.title}`, 'success');
  };

  const deleteCorpus = async (c: CorpusCardDto): Promise<void> => {
    try {
      await unwrap(window.mediadesk.corpus.delete(c.id));
      await loadCorpus();
      toast.notify('语料已移入回收站，已保存脚本的引用快照不受影响', 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    }
  };

  const restore = async (it: TrashItemDto): Promise<void> => {
    try {
      await unwrap(window.mediadesk.trash.restore({ kind: it.kind, id: it.id }));
      await loadTrash();
      toast.notify(`已还原：${it.title}`, 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    }
  };

  const purge = async (it: TrashItemDto): Promise<void> => {
    try {
      await unwrap(window.mediadesk.trash.purge({ kind: it.kind, id: it.id }));
      await loadTrash();
      toast.notify('已彻底物理清除', 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    }
  };

  const emptyTrash = async (): Promise<void> => {
    try {
      const res = await unwrap(window.mediadesk.trash.empty({ productId: productId || undefined }));
      await loadTrash();
      toast.notify(`已清空回收站（清除 ${res.purged} 条）`, 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    }
  };

  return (
    <div className="pb-page" data-testid="page-assets">
      <PageHeader
        title="素材与文案"
        actions={
          <div className="pb-head-actions assets-head-actions">
            <select
              className="pb-select-inline"
              aria-label="选择商品档案"
              data-testid="lib-product-select"
              value={productId}
              onChange={(e) => setProductId(e.target.value)}
            >
              <option value="">全部商品</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <Button variant="secondary" size="sm" onClick={() => setPage('breakdown')}>
              视频深度拆解
            </Button>
            <Button variant="primary" size="sm" onClick={() => setPage('frameworks')}>
              选框架写文案
            </Button>
          </div>
        }
      />

      <div className="v21-tab-bar assets-tab-bar" role="tablist">
        <button type="button" data-testid="lib-tab-assets" className={tab === 'assets' ? 'is-on' : ''} onClick={() => setTab('assets')}>素材库（{assets.length}）</button>
        <button type="button" data-testid="lib-tab-corpus" className={tab === 'corpus' ? 'is-on' : ''} onClick={() => setTab('corpus')}>语料库{tab === 'corpus' ? `（${corpus.length}）` : ''}</button>
        <button type="button" data-testid="lib-tab-trash" className={tab === 'trash' ? 'is-on' : ''} onClick={() => setTab('trash')}>回收站{tab === 'trash' ? `（${trash.length}）` : ''}</button>
      </div>

      {tab === 'assets' && (
        <section className="pb-section">
          <div className="v21-toolbar">
            <div className="pb-pill-wrap">
              {ASSET_KINDS.map((k) => (
                <button key={k.id} type="button" className={`pb-pill${assetKind === k.id ? ' is-on' : ''}`} onClick={() => setAssetKind(k.id)}>
                  {k.label}
                </button>
              ))}
            </div>
            <div className="pb-head-actions">
              <input type="search" className="pb-search" placeholder="搜索标题/标签/路径…" value={assetQuery} onChange={(e) => setAssetQuery(e.target.value)} />
              <Button variant="secondary" size="sm" onClick={() => void loadAssets()}>检索</Button>
              <Button variant="primary" size="sm" data-testid="asset-import-toggle" onClick={() => setImportOpen((v) => !v)}>＋ 导入本地素材</Button>
            </div>
          </div>

          {importOpen && (
            <div className="v21-import-form" style={{ marginTop: 12 }} data-testid="asset-import-form">
              <label className="v21-field"><span>本地文件绝对路径</span><input data-testid="asset-path-input" value={srcPath} placeholder="/path/to/clip.mp4" onChange={(e) => setSrcPath(e.target.value)} /></label>
              <label className="v21-field"><span>素材标题</span><input data-testid="asset-title-input" value={srcTitle} placeholder="例：卷尺实测证明镜头" onChange={(e) => setSrcTitle(e.target.value)} /></label>
              <label className="v21-field"><span>类型</span>
                <select data-testid="asset-kind-select" value={srcKind} onChange={(e) => setSrcKind(e.target.value)}>
                  {ASSET_KINDS.filter((k) => k.id).map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
                </select>
              </label>
              <label className="v21-field"><span>时长（秒，可选）</span><input data-testid="asset-duration-input" type="number" value={srcDuration} onChange={(e) => setSrcDuration(e.target.value)} /></label>
              <Button variant="primary" size="sm" disabled={busy} data-testid="asset-import-submit" onClick={() => void importAsset()}>{busy ? '导入中…' : '去重并入库'}</Button>
            </div>
          )}

          <div className="v21-asset-grid" style={{ marginTop: 14 }}>
            {assets.length === 0 ? (
              <div className="pb-empty-val" style={{ padding: 20 }}>还没有素材 · 点右上「导入本地素材」，或把文件放进 radar-drop 目录</div>
            ) : assets.map((a) => (
              <article key={a.id} className="v21-asset-card" data-testid={`asset-card-${a.id}`}>
                <div className="v21-asset-preview">
                  {a.mimeType.startsWith('image/') ? (
                    <img src={a.previewUrl} alt={a.title} />
                  ) : a.mimeType.startsWith('video/') ? (
                    <video src={a.previewUrl} controls preload="metadata" />
                  ) : (
                    <span>{KIND_LABEL[a.kind] ?? a.kind} · {a.mimeType || '文件'}</span>
                  )}
                </div>
                <h4>{a.title}</h4>
                <div className="v21-asset-meta tabular-nums">
                  <span className="pb-chip">{KIND_LABEL[a.kind] ?? a.kind}</span>
                  <span>引用 {a.usageCount} 次</span>
                  <span>{formatBytes(a.sizeBytes)}</span>
                  {a.durationSec > 0 && <span>{a.durationSec}s</span>}
                  <span title={a.sha256}>SHA {a.sha256.slice(0, 8) || '—'}</span>
                </div>
                <div className="pb-hint">{a.relPath}</div>
                <div className="v21-card-actions">
                  <Button variant="primary" size="sm" data-testid={`asset-cite-${a.id}`} onClick={() => citeAsset(a)}>＋ 加入引用篮</Button>
                  <Button variant="ghost" size="sm" onClick={() => void deleteAsset(a)}>移入回收站</Button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {tab === 'corpus' && (
        <section className="pb-section">
          <div className="v21-toolbar">
            <div className="pb-pill-wrap">
              {CORPUS_CATS.map((c) => (
                <button key={c.id} type="button" className={`pb-pill${corpusCat === c.id ? ' is-on' : ''}`} onClick={() => setCorpusCat(c.id)}>
                  {c.label}
                </button>
              ))}
            </div>
            <div className="pb-head-actions">
              <input type="search" className="pb-search" placeholder="搜索标题/内容/标签…" value={corpusQuery} onChange={(e) => setCorpusQuery(e.target.value)} />
              <Button variant="secondary" size="sm" onClick={() => void loadCorpus()}>检索</Button>
              <Button variant="primary" size="sm" data-testid="corpus-new-toggle" onClick={() => setCardOpen((v) => !v)}>＋ 新增语料卡</Button>
            </div>
          </div>

          {cardOpen && (
            <div className="v21-edit-card" style={{ marginTop: 12 }} data-testid="corpus-form">
              <div className="v21-inline-fields">
                <label className="v21-field"><span>分类积木</span>
                  <select data-testid="corpus-category-select" value={cardCat} onChange={(e) => setCardCat(e.target.value as CorpusCategory)}>
                    {CORPUS_CATS.filter((c) => c.id).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                  </select>
                </label>
                <label className="v21-field" style={{ flex: 2 }}><span>标题</span><input data-testid="corpus-title-input" value={cardTitle} placeholder="例：松手稳立钩子" onChange={(e) => setCardTitle(e.target.value)} /></label>
                <label className="v21-field" style={{ flex: 2 }}><span>标签（空格或逗号分隔）</span><input data-testid="corpus-tags-input" value={cardTags} onChange={(e) => setCardTags(e.target.value)} /></label>
              </div>
              <label className="v21-field"><span>语料正文（可直接复用的原子句 / 结构 / 痛点原话）</span><textarea data-testid="corpus-content-input" rows={3} value={cardContent} onChange={(e) => setCardContent(e.target.value)} /></label>
              <div className="pb-fact-actions">
                <Button variant="primary" size="sm" disabled={busy} data-testid="corpus-save-submit" onClick={() => void saveCorpus()}>保存语料卡</Button>
                <Button variant="ghost" size="sm" onClick={() => setCardOpen(false)}>取消</Button>
              </div>
            </div>
          )}

          {corpus.length > 0 && (
            <div className="research-grid" style={{ marginTop: 14 }}>
              <section className="research-panel">
                <div className="research-panel-head">
                  <div className="research-panel-title">
                    <span className="stat-tile-icon" aria-hidden="true"><Icon name="spark" size={14} /></span>
                    高频语料 Top 5
                  </div>
                  <span className="research-panel-note">按引用次数</span>
                </div>
                <BarList
                  ariaLabel="高频语料"
                  unit=" 次"
                  emptyText="还没有语料引用记录。"
                  items={[...corpus]
                    .sort((a, b) => b.usageCount - a.usageCount || b.winCount - a.winCount)
                    .slice(0, 5)
                    .map((c) => ({ key: c.id, label: c.title, value: c.usageCount, hint: `胜出 ${c.winCount} 次` }))}
                />
              </section>
              <section className="research-panel">
                <div className="research-panel-head">
                  <div className="research-panel-title">
                    <span className="stat-tile-icon" aria-hidden="true"><Icon name="grid" size={14} /></span>
                    语料分类分布
                  </div>
                  <span className="research-panel-note">当前列表</span>
                </div>
                <BarList
                  ariaLabel="语料分类分布"
                  unit=" 条"
                  emptyText="暂无分类数据。"
                  items={CORPUS_CATS.filter((c) => c.id)
                    .map((c) => ({ key: c.id, label: c.label, value: corpus.filter((item) => item.category === c.id).length }))
                    .filter((row) => row.value > 0)}
                />
              </section>
            </div>
          )}
          <div className="v21-queue-list" style={{ marginTop: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
            {corpus.length === 0 ? (
              <div className="pb-empty-val" style={{ padding: 20 }}>还没有语料积木。可手动新增，或完成拆片后到拆片卡点「收入语料库」。</div>
            ) : corpus.map((c) => (
              <article key={c.id} className="v21-queue-item" data-testid={`corpus-card-${c.id}`}>
                <div className="v21-queue-top">
                  <strong>{c.title}</strong>
                  <span className="pb-chip">{c.categoryLabel || CORPUS_CATS.find((x) => x.id === c.category)?.label || c.category}</span>
                </div>
                <div className="v21-queue-sub">{c.content}</div>
                <div className="v21-chip-row tabular-nums">
                  <span className="pb-chip">胜出 {c.winCount}</span>
                  <span className="pb-chip">引用 {c.usageCount}</span>
                  {c.tags.map((t) => <span key={t} className="pb-chip">#{t}</span>)}
                </div>
                <div className="v21-card-actions">
                  <Button variant="primary" size="sm" data-testid={`corpus-cite-${c.id}`} onClick={() => citeCorpus(c)}>＋ 加入引用篮</Button>
                  <Button variant="ghost" size="sm" data-testid={`corpus-delete-${c.id}`} onClick={() => void deleteCorpus(c)}>删除</Button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {tab === 'trash' && (
        <section className="pb-section">
          <div className="v21-toolbar">
            <span className="pb-hint">回收站保留 30 天；还原后文件与记录恢复，彻底删除会物理清理素材原件与导出文件。</span>
            <Button variant="danger" size="sm" disabled={trash.length === 0} data-testid="trash-empty-btn" onClick={() => void emptyTrash()}>清空回收站</Button>
          </div>
          <div className="v21-queue-list" style={{ marginTop: 12 }}>
            {trash.length === 0 ? (
              <div className="pb-empty-val" style={{ padding: 20 }} data-testid="trash-empty">回收站是空的。删除的草稿、语料、素材、账号、参考片和创意会先来这里。</div>
            ) : trash.map((it) => (
              <div key={`${it.kind}:${it.id}`} className="v21-queue-item" data-testid={`trash-item-${it.kind}-${it.id}`}>
                <div className="v21-queue-top">
                  <strong>[{KIND_LABEL[it.kind] ?? it.kind}] {it.title}</strong>
                  <span className="pb-chip">{it.subtitle}</span>
                </div>
                <div className="v21-queue-sub tabular-nums">删除于 {it.deletedAt} · 过期 {it.expiresAt || '30天后'}</div>
                <div className="v21-queue-actions">
                  <Button variant="primary" size="sm" data-testid={`trash-restore-${it.kind}-${it.id}`} onClick={() => void restore(it)}>还原</Button>
                  <Button variant="danger" size="sm" data-testid={`trash-purge-${it.kind}-${it.id}`} onClick={() => void purge(it)}>彻底删除</Button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
      <span style={{ display: 'none' }}>{platformLabel('douyin')}</span>
    </div>
  );
}
