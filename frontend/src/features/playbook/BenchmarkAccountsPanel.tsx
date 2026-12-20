import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import type {
  AccountCtosDto,
  BenchmarkAccountDto,
  BenchmarkAccountListDto,
  PlaybookTargetDto,
} from '../../shared/types';
import { errorMessage, unwrap } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { useToast } from '../../components/ui/Toast';
import { platformLabel } from './labels';

interface Props {
  productId: string;
  target: PlaybookTargetDto | null;
  targetHint: string;
  onOpenSettings: () => void;
}

const GROUPS: ReadonlyArray<{ id: string; label: string; quota: number }> = [
  { id: 'core_peer', label: '5 · 同品类标杆', quota: 5 },
  { id: 'adjacent', label: '3 · 相邻场景', quota: 3 },
  { id: 'dark_horse', label: '2 · 低粉黑马', quota: 2 },
];

const PLATFORMS = ['douyin', 'tiktok', 'channels', 'x'];

function groupLabel(id: string): string {
  return GROUPS.find((g) => g.id === id)?.label ?? id;
}

const EMPTY_LIST: BenchmarkAccountListDto = {
  items: [], counts: {}, poolPlan: { core_peer: 5, adjacent: 3, dark_horse: 2 }, eliminationRules: [],
};

export function BenchmarkAccountsPanel({ productId, target, targetHint, onOpenSettings }: Props): ReactNode {
  const toast = useToast();
  const [data, setData] = useState<BenchmarkAccountListDto>(EMPTY_LIST);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<BenchmarkAccountDto | null>(null);
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [platform, setPlatform] = useState('douyin');
  const [group, setGroup] = useState('core_peer');
  const [followers, setFollowers] = useState('');
  const [notes, setNotes] = useState('');
  const [worksText, setWorksText] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await unwrap(window.mediadesk.playbook.listAccounts({ productId }));
      setData(res);
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [productId, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const parseWorks = (): unknown[] => {
    return worksText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line, idx) => {
        const parts = line.split('|').map((p) => p.trim());
        const title = parts[0] ?? '';
        const views = Number(parts[1] ?? 0) || 0;
        const likes = Number(parts[2] ?? 0) || 0;
        return {
          externalId: `manual-${idx + 1}-${title.slice(0, 16)}`,
          title,
          views,
          likes,
          url: parts[3] ?? '',
        };
      });
  };

  const saveAccount = async (): Promise<void> => {
    if (!name.trim() && !handle.trim()) {
      toast.notify('请填写账号名称或账号 ID', 'error');
      return;
    }
    setBusy(true);
    try {
      await unwrap(
        window.mediadesk.playbook.saveAccount(productId, {
          platform,
          poolGroup: group,
          handle: handle.trim(),
          displayName: name.trim() || handle.trim(),
          followerCount: Number(followers) || 0,
          notes: notes.trim(),
          recentWorks: parseWorks(),
        }),
      );
      setFormOpen(false);
      setName('');
      setHandle('');
      setFollowers('');
      setNotes('');
      setWorksText('');
      await load();
      toast.notify('已加入对标账号池', 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const analyze = async (acc: BenchmarkAccountDto): Promise<void> => {
    if (!target) {
      onOpenSettings();
      return;
    }
    setBusy(true);
    try {
      const res = await unwrap(window.mediadesk.playbook.analyzeAccount(acc.id, { destination: target.proof }));
      await load();
      setDetail(res.account);
      toast.notify(
        `7 维 CT 拆解完成：评级 ${res.grade}${res.exportPath ? '，已导出拆解档案 .md' : ''}`,
        'success',
      );
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (acc: BenchmarkAccountDto): Promise<void> => {
    setBusy(true);
    try {
      await unwrap(window.mediadesk.playbook.deleteAccount(acc.id));
      if (detail?.id === acc.id) setDetail(null);
      await load();
      toast.notify('已移入 30 天回收站', 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const ct = (detail?.ct ?? {}) as Partial<AccountCtosDto>;

  return (
    <section className="v21-accounts" data-testid="accounts-panel">
      <div className="pb-section v21-policy-strip">
        <div>
          <strong>「5 + 3 + 2」对标账号池</strong>
          <span className="pb-hint" style={{ marginLeft: 10 }}>
            先拆账号近 30 天 20–50 条作品，再决定拆单条；每商品维护 8–10 个高质量内容号。
          </span>
          <div className="v21-chip-row" style={{ marginTop: 8 }}>
            {GROUPS.map((g) => (
              <span key={g.id} className="pb-chip tabular-nums">
                {g.label}：{data.counts[g.id] ?? 0}/{g.quota}
              </span>
            ))}
            <span className="pb-chip">A 级 {data.counts.A ?? 0}</span>
            <span className="pb-chip">B 级 {data.counts.B ?? 0}</span>
            <span className="pb-chip">C 级淘汰 {data.counts.C ?? 0}</span>
          </div>
        </div>
        <Button variant="primary" size="sm" data-testid="account-new-toggle" onClick={() => setFormOpen((v) => !v)}>
          ＋ 新增对标账号
        </Button>
      </div>

      <div className="v21-elimination-note">
        <strong>5 条一票淘汰红线：</strong>
        {(data.eliminationRules.length ? data.eliminationRules : [
          '强人设颜值/明星号', '重剧情大制作号', '纯低价叫卖无结构号', '单条偶然脉冲号', '近 21 天停更僵尸号',
        ]).map((rule) => (
          <span key={rule} className="v21-rule-pill">{rule}</span>
        ))}
      </div>

      {formOpen && (
        <div className="pb-section" data-testid="account-create-form">
          <div className="v21-inline-fields">
            <label className="v21-field">
              <span>账号名称</span>
              <input data-testid="account-name-input" value={name} placeholder="例：家居实测研究所" onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="v21-field">
              <span>账号 ID / 唯一标识</span>
              <input data-testid="account-handle-input" value={handle} placeholder="例：home_lab" onChange={(e) => setHandle(e.target.value)} />
            </label>
            <label className="v21-field">
              <span>平台</span>
              <select data-testid="account-platform-select" value={platform} onChange={(e) => setPlatform(e.target.value)}>
                {PLATFORMS.map((p) => (
                  <option key={p} value={p}>{platformLabel(p)}</option>
                ))}
              </select>
            </label>
            <label className="v21-field">
              <span>分组</span>
              <select data-testid="account-group-select" value={group} onChange={(e) => setGroup(e.target.value)}>
                {GROUPS.map((g) => (
                  <option key={g.id} value={g.id}>{g.label}</option>
                ))}
              </select>
            </label>
            <label className="v21-field">
              <span>粉丝数（低粉黑马必填）</span>
              <input data-testid="account-followers-input" type="number" value={followers} onChange={(e) => setFollowers(e.target.value)} />
            </label>
          </div>
          <div className="v21-inline-fields" style={{ marginTop: 10 }}>
            <label className="v21-field" style={{ flex: 1 }}>
              <span>近 30 天作品样本（每行：标题 | 播放 | 点赞 | 链接，可选）</span>
              <textarea
                data-testid="account-works-input"
                rows={4}
                value={worksText}
                placeholder={'玄关松手立球实测 | 120000 | 9800 | https://www.douyin.com/video/1\n门厅多场景快切 | 86000 | 5200'}
                onChange={(e) => setWorksText(e.target.value)}
              />
            </label>
            <label className="v21-field" style={{ flex: 1 }}>
              <span>账号观察 / 热评缺口备注</span>
              <textarea data-testid="account-notes-input" rows={4} value={notes} placeholder="近 30 天高频结构、评论区追问、是否同中后段换前3秒……" onChange={(e) => setNotes(e.target.value)} />
            </label>
          </div>
          <div className="pb-fact-actions" style={{ marginTop: 10 }}>
            <Button variant="primary" size="sm" disabled={busy} data-testid="account-save-btn" onClick={() => void saveAccount()}>
              保存账号到池
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setFormOpen(false)}>取消</Button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="pb-empty-val" style={{ padding: 20 }}>正在读取对标账号池…</div>
      ) : data.items.length === 0 ? (
        <div className="pb-section pb-empty-val" data-testid="accounts-empty">
          还没有对标账号。先添加 5 个同品类标杆、3 个相邻场景号与 2 个低粉黑马号，再让 AI 做 7 维账号内容 CT。
        </div>
      ) : (
        <div className="v21-account-grid">
          {data.items.map((acc) => {
            const key = acc.handle || acc.id;
            const act = (acc.ct ?? {}) as Partial<AccountCtosDto>;
            const dist = act.structureDist ?? [];
            return (
              <article key={acc.id} className="v21-account-card" data-testid={`account-card-${key}`}>
                <div className="v21-account-head">
                  <div>
                    <strong>{acc.displayName}</strong>
                    <div className="pb-hint" style={{ margin: '2px 0 0' }}>
                      @{acc.handle || '—'} · {platformLabel(acc.platform)} · 粉丝 {(acc.followerCount ?? 0).toLocaleString()}
                    </div>
                  </div>
                  <span className={`pb-badge tone-${acc.grade === 'A' ? 'ok' : acc.grade === 'C' ? 'err' : acc.grade === 'B' ? 'warn' : 'muted'}`}>
                    评级 {acc.grade === 'pending' ? '待拆解' : acc.grade}
                  </span>
                </div>
                <div className="v21-chip-row">
                  <span className="pb-chip">{groupLabel(acc.poolGroup)}</span>
                  <span className="pb-chip">样本 {(acc.recentWorks ?? []).length} 条</span>
                  {act.hitPattern?.hitRate ? <span className="pb-chip">高表现 {Math.round(act.hitPattern.hitRate)}%</span> : null}
                  {act.presenceMode?.form ? <span className="pb-chip">{act.presenceMode.form}</span> : null}
                </div>
                <div className="v21-bar-block" data-testid={`account-structure-${key}`}>
                  <div className="v21-mini-label">高频视频结构占比</div>
                  {dist.length === 0 ? (
                    <div className="pb-hint">尚未拆账号 CT</div>
                  ) : (
                    dist.map((item) => (
                      <div key={item.name} className="v21-bar-row">
                        <span className="v21-bar-name">{item.name}</span>
                        <div className="v21-bar-track">
                          <div className="v21-bar-fill" style={{ width: `${Math.max(2, Math.min(100, item.share))}%` }} />
                        </div>
                        <span className="tabular-nums v21-bar-val">{Math.round(item.share)}%</span>
                      </div>
                    ))
                  )}
                </div>
                {(act.shellDist?.length ?? 0) > 0 && (
                  <div className="v21-chip-row">
                    {(act.shellDist ?? []).slice(0, 4).map((s) => (
                      <span key={s.name} className="pb-chip">{s.name} {Math.round(s.share)}%</span>
                    ))}
                  </div>
                )}
                <div className="v21-card-actions">
                  <Button variant="primary" size="sm" disabled={busy} data-testid={`account-analyze-${key}`} onClick={() => void analyze(acc)}>
                    AI 7 维 CT 拆解
                  </Button>
                  <Button variant="secondary" size="sm" data-testid={`account-detail-${key}`} onClick={() => setDetail(acc)}>
                    7 维详情
                  </Button>
                  <Button variant="ghost" size="sm" data-testid={`account-delete-${key}`} onClick={() => void remove(acc)}>
                    移出
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {!target && (
        <div className="pb-hint" style={{ marginTop: 10 }}>
          {targetHint || '尚未配置在线模型。'}{' '}
          <button type="button" className="pb-link-btn" onClick={onOpenSettings}>前往模型设置</button>
        </div>
      )}

      {detail && (
        <div className="v21-modal-scrim" data-testid="account-ct-drawer">
          <div className="v21-modal" role="dialog" aria-modal="true" aria-label="账号 7 维 CT 详情">
            <div className="v21-modal-head">
              <div>
                <h3>{detail.displayName} · 7 维内容 CT</h3>
                <div className="pb-hint">{ct.summary ?? ''}</div>
              </div>
              <button type="button" className="pb-close-btn" aria-label="关闭" onClick={() => setDetail(null)}>✕</button>
            </div>
            <div className="v21-modal-body">
              <div className="v21-ct-grid">
                <div className="sr-kv"><span>① 出镜形态与去人设</span><b>{ct.presenceMode?.form || '—'} · 可复刻分 {ct.presenceMode?.replicabilityScore ?? '—'}</b><small>{ct.presenceMode?.note}</small></div>
                <div className="sr-kv"><span>② 高频痛点与卖点切口</span><b>{(ct.topicAngles ?? []).map((x) => `${x.name} ${Math.round(x.share)}%`).join('；') || '—'}</b></div>
                <div className="sr-kv"><span>③ 高频视频结构分布</span><b>{(ct.structureDist ?? []).map((x) => `${x.name} ${Math.round(x.share)}%`).join('；') || '—'}</b></div>
                <div className="sr-kv"><span>④ 高频外壳分布</span><b>{(ct.shellDist ?? []).map((x) => `${x.name} ${Math.round(x.share)}%`).join('；') || '—'}</b></div>
                <div className="sr-kv"><span>⑤ 爆款命中模式</span><b>发布 {ct.hitPattern?.publishedCount ?? 0} · 高表现 {ct.hitPattern?.hitCount ?? 0} · 赛马：{ct.hitPattern?.isRacing ? '是' : '否'}</b><small>{ct.hitPattern?.raceNote}</small></div>
                <div className="sr-kv"><span>⑥ 视觉锤与开头句式</span><b>{(ct.visualAndCopyBank?.visualHooks ?? []).join('；') || '—'}</b><small>{(ct.visualAndCopyBank?.openingPatterns ?? []).join('；')}</small></div>
                <div className="sr-kv"><span>⑦ 热评追问与差评缺口</span><b>{(ct.commentPainGaps ?? []).join('；') || '—'}</b></div>
                <div className="sr-kv"><span>可复刻评级</span><b>{detail.grade}（A 整套可复刻 / B 仅借钩子句式 / C 淘汰出池）</b></div>
              </div>
            </div>
            <div className="v21-modal-foot">
              <Button variant="primary" size="sm" onClick={() => setDetail(null)}>关闭</Button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
