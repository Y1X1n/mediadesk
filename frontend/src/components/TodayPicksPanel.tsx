import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import type { ReferenceDto, TodayPickKind, TodayPickLinkDto, TodayPicksDto } from '../shared/types';
import { useApp } from '../state/AppContext';
import { errorMessage, outlierTier, unwrap } from '../lib/api';
import { rememberScript } from '../lib/scriptDraft';
import { Icon } from './Icons';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import { useToast } from './ui/Toast';

interface Props {
  picks: TodayPicksDto | null;
  error: boolean;
  refreshing: boolean;
  refresh: () => void;
  onLink: (key: string, link: TodayPickLinkDto) => void;
}

type Action = 'library' | 'pool' | 'breakdown' | 'project';
type Pick = { kind: TodayPickKind; id: string; title: string; meta: string };
const number = (value: number | null) => (value == null ? '—' : value.toLocaleString('zh-CN'));

export function TodayPicksPanel({ picks, error, refreshing, refresh, onLink }: Props): ReactNode {
  const {
    setPage,
    openShortCopy,
    navigateToBreakdown,
    visibleProjects,
    scriptDrafts,
    accounts,
    activeAccountId,
    refreshProjects,
  } = useApp();
  const toast = useToast();
  const alive = useRef(false);
  const lock = useRef(false);
  const [busy, setBusy] = useState('');
  const [failure, setFailure] = useState('');
  const [source, setSource] = useState<ReferenceDto | null>(null);
  const [title, setTitle] = useState('');
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const disabled = busy !== '' || refreshing;

  const run = async (item: Pick, action: Action) => {
    if (lock.current || refreshing) return;
    lock.current = true;
    const key = item.kind + ':' + item.id;
    setBusy(key);
    setFailure('');
    try {
      const link =
        action === 'project'
          ? picks?.links?.[key]
          : await unwrap(
              window.mediadesk.topics.useTodayPick({
                kind: item.kind,
                id: item.id,
                toPool: action === 'pool',
              }),
            );
      if (!link) throw Error('选题不可用，请刷新。');
      if (!alive.current) return;
      onLink(key, link);
      if (action === 'breakdown') {
        navigateToBreakdown(link.referenceId);
      } else if (action === 'project') {
        const reference = await unwrap(window.mediadesk.radar.get(link.referenceId));
        if (!alive.current) return;
        setTitle(Array.from(reference.title).slice(0, 60).join(''));
        setSource(reference);
      } else {
        const message =
          action === 'pool'
            ? link.added
              ? '已加入「今日选题池」。'
              : '已在「今日选题池」，无需重复添加。'
            : link.imported
              ? '已加入选题库。'
              : '已在选题库，沿用原条目。';
        toast.notify(message, 'success');
      }
    } catch (err) {
      if (alive.current) setFailure(item.title + '：' + errorMessage(err));
    } finally {
      lock.current = false;
      if (alive.current) setBusy('');
    }
  };

  const create = async () => {
    if (!source || !title.trim() || lock.current) return;
    lock.current = true;
    setBusy('create');
    let createdId = '';
    try {
      const [recent, current] = await Promise.all([
        unwrap(window.mediadesk.projects.list()),
        unwrap(window.mediadesk.radar.get(source.id)),
      ]);
      if (!alive.current) return;
      const existing = recent.find(
        (project) =>
          project.sourceRefId === source.id &&
          (activeAccountId === 'all' || project.accountId === activeAccountId),
      );
      if (existing) {
        await refreshProjects();
        if (alive.current) {
          setSource(null);
          toast.notify('该选题已有项目，请从卡片打开。', 'success');
        }
        return;
      }
      if (
        current.updatedAt !== source.updatedAt ||
        current.contentText !== source.contentText ||
        current.transcript !== source.transcript ||
        current.title !== source.title
      ) {
        setSource(null);
        setFailure('选题在预览后有改动，未创建项目。请刷新后重新查看。');
        return;
      }
      const project = await unwrap(
        window.mediadesk.projects.create({
          title: title.trim(),
          sourceRefId: source.id,
          accountId: activeAccountId === 'all' ? null : activeAccountId,
          goal: '根据选题「' + source.title + '」写稿',
        }),
      );
      createdId = project.id;
      // Only seed the empty project created by this click. Never write or replace a main script.
      const disk = await unwrap(window.mediadesk.script.read(project.id));
      if (!disk.content && !scriptDrafts.current.has(project.id)) {
        rememberScript(
          scriptDrafts.current,
          project.id,
          source.transcript?.trim() || source.contentText.trim() || source.title,
          disk.content,
          disk.updatedAt,
          [],
          true,
        );
      }
      await refreshProjects();
      if (alive.current) {
        setSource(null);
        openShortCopy(project.id);
      }
    } catch (err) {
      if (!alive.current) return;
      if (createdId) {
        setSource(null);
        setFailure('项目已经创建，请在工作台打开，不要重复创建。' + errorMessage(err));
        void refreshProjects().catch(() => undefined);
      } else {
        toast.notify(errorMessage(err), 'error');
      }
    } finally {
      lock.current = false;
      if (alive.current) setBusy('');
    }
  };

  const group = (heading: string, items: Pick[]) =>
    items.length === 0 ? null : (
      <section className="pick-group" aria-label={heading}>
        <h3 className="section-title">{heading}</h3>
        {items.map((item) => {
          const key = item.kind + ':' + item.id;
          const link = picks?.links?.[key];
          const projects = link
            ? visibleProjects.filter((p) => p.sourceRefId === link.referenceId)
            : [];
          return (
            <article
              key={key}
              className="overview-pick"
              aria-label={item.title}
              data-testid={'pick-' + key}
            >
              <div>
                <strong>{item.title}</strong>
                <div className="text-xs muted">{item.meta}</div>
              </div>
              <div className="row">
                {link ? (
                  <span className="text-xs muted">已入库</span>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={disabled}
                    onClick={() => void run(item, 'library')}
                  >
                    加入选题库
                  </Button>
                )}
                {link?.inPool ? (
                  <span className="badge is-success">已在今日池</span>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={disabled}
                    onClick={() => void run(item, 'pool')}
                  >
                    加入今日池
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  onClick={() => void run(item, 'breakdown')}
                >
                  {link ? '去拆解' : '导入拆解'}
                </Button>
                {link && !projects.length ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={disabled}
                    onClick={() => void run(item, 'project')}
                  >
                    用它建项目
                  </Button>
                ) : null}
                {projects.map((p) => (
                  <Button
                    key={p.id}
                    variant="secondary"
                    size="sm"
                    disabled={disabled}
                    title={p.title}
                    aria-label={'打开项目：' + p.title}
                    onClick={() => openShortCopy(p.id)}
                  >
                    {projects.length === 1 ? '打开项目' : '打开：' + p.title}
                  </Button>
                ))}
                {busy === key ? (
                  <span role="status" className="text-xs muted">
                    处理中…
                  </span>
                ) : null}
              </div>
            </article>
          );
        })}
      </section>
    );
  return (
    <section className="card overview-picks" data-testid="today-picks">
      <div className="card-header">
        <h2 className="card-title" id="overview-candidates" tabIndex={-1}>
          今日值得跟
        </h2>
        <Button
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={() => {
            setFailure('');
            refresh();
          }}
        >
          <Icon name="refresh" size={14} />
          {refreshing ? '刷新中…' : '刷新'}
        </Button>
      </div>
      {failure ? (
        <div role="alert" className="pick-error">
          {failure}
        </div>
      ) : null}
      <div className="card-body" aria-busy={refreshing}>
        {error ? (
          <div role="alert" className="overview-placeholder">
            候选加载失败，请刷新重试。
          </div>
        ) : !picks ? (
          <div role="status" className="overview-placeholder">
            正在汇总今日候选…
          </div>
        ) : !picks.hotspots.length && !picks.lowFanRefs.length && !picks.outlierWorks.length ? (
          <div className="picks-start">
            {(
              [
                ['news', 'file', '持续热点', '近 48 小时出现的资讯'],
                ['discover', 'radar', '低粉爆款', '发现高互动素材'],
                ['creators', 'users', '博主新作', '追踪对标账号的表现'],
              ] as const
            ).map(([target, icon, name, hint]) => (
              <button type="button" key={target} onClick={() => setPage(target)}>
                <span>
                  <Icon name={icon} size={18} />
                </span>
                <strong>{name}</strong>
                <span>{hint}</span>
                <Icon name="chevron-right" size={15} />
              </button>
            ))}
          </div>
        ) : (
          <>
            {group(
              '持续热点 · 近 48 小时',
              picks.hotspots.map((item) => ({
                kind: 'hotspot',
                id: item.id,
                title: item.title,
                meta: item.sourceName + ' · 出现 ' + number(item.appearCount) + ' 次',
              })),
            )}
            {group(
              '低粉爆款素材',
              picks.lowFanRefs.map((item) => ({
                kind: 'reference',
                id: item.id,
                title: item.title,
                meta:
                  (item.lowFanScore != null
                    ? '低粉分 ' + Math.round(item.lowFanScore) + ' · '
                    : '') +
                  '播放 ' +
                  number(item.views) +
                  ' · 粉丝 ' +
                  number(item.fans),
              })),
            )}
            {group(
              '博主新爆款 · ≥ 1.5 倍基线',
              picks.outlierWorks.map((item) => ({
                kind: 'work',
                id: item.id,
                title: item.title,
                meta:
                  item.creatorName +
                  ' · 播放 ' +
                  number(item.views) +
                  ' · ' +
                  (outlierTier(item.outlierScore)?.label ?? '高于基线'),
              })),
            )}
          </>
        )}
      </div>
      {source ? (
        <Modal
          title="从选题新建项目"
          testId="today-project"
          onClose={() => {
            if (!lock.current) setSource(null);
          }}
          footer={
            <>
              <Button disabled={disabled} onClick={() => setSource(null)}>
                取消
              </Button>
              <Button
                variant="primary"
                disabled={disabled || !title.trim()}
                onClick={() => void create()}
              >
                {busy ? '正在创建…' : '创建并写稿'}
              </Button>
            </>
          }
        >
          <label htmlFor="pick-project-title">项目标题</label>
          <input
            id="pick-project-title"
            className="input"
            required
            value={title}
            maxLength={80}
            disabled={disabled}
            onChange={(event) => setTitle(event.target.value)}
          />
          <p className="text-sm">
            关联账号：{accounts.find((account) => account.id === activeAccountId)?.name ?? '未关联'}
          </p>
          <p className="text-sm">将以下内容带入新项目，作为未保存的文案。不会改动已有主稿。</p>
          <div className="pick-excerpt">
            {source.transcript?.trim() || source.contentText.trim() || source.title}
          </div>
        </Modal>
      ) : null}
    </section>
  );
}
