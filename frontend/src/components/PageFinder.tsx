import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { NAV_PAGES, pageMeta, type NavEntry } from '../navigation';
import { pages, useDesk, type Page } from '../features/editorial/shared';
import { useApp } from '../state/AppContext';
import { Icon } from './Icons';
import { Modal } from './ui/Modal';

type DeskKey = `desk-${Page}`;
export type FinderKey = NavEntry['key'] | DeskKey;
type Destination = Omit<NavEntry, 'key'> & { key: FinderKey; group: string };
const sections = (Object.keys(pages) as Page[]).filter(k => k !== 'today').map((k): Destination => ({
  key: `desk-${k}`, label: pages[k], group: '编导工作台', icon: 'grid',
}));
const aliases: Partial<Record<FinderKey, string[]>> = {
  home: ['研究总览', '数据看板', '数据分析'],
  sources: ['数据源设置', '数据采集', '抖音工具', '采集面板', '抓取面板', '采集中心'],
  tasks: ['任务中心', '任务队列'],
  creators: ['达人库', '博主', '管理对标账号'],
  'desk-intel': ['行业热点', '爆款视频', '账号对比', '账号新作'],
  media: ['chatcut', '字幕', '转写', '剪视频'],
  studio: ['写稿', '项目主稿'],
  selfmedia: ['账号面板', '登录', '平台登录', '账号数据', '我的账号', '绑定账号', '渠道', '抖音登录'],
  inbox: ['收件箱', '待办', '审批', '今天做什么'],
  playbook: ['商品', '事实', '规则', '对标账号池', 'sop'],
  assets: ['素材', '语料', '回收站'],
  scripts: ['脚本', '写稿', '分镜'],
};
const normalize = (value: string): string => value.normalize('NFKC').trim().toLowerCase();

function matchRank(entry: Destination, term: string): number {
  if (!term) return 0;
  const label = normalize(entry.label);
  if (label === term || entry.key === term) return 0;
  if (label.includes(term) || (aliases[entry.key] ?? []).some((alias) => alias.includes(term))) return 1;
  // An exact page title (e.g. 设置) must beat another page's group (账号与设置).
  return normalize(entry.group).includes(term) ? 2 : -1;
}

export function PageFinder({ onClose }: { onClose: (page?: FinderKey) => void }): ReactNode {
  const { page, activeProjectId, visibleProjects } = useApp();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const project = visibleProjects.find((entry) => entry.id === activeProjectId);
  const { page: section } = useDesk();
  const active = page === 'desk' && section !== 'today' ? 'desk-' + section : page;
  const destinations: Destination[] = [NAV_PAGES[0], ...sections, ...NAV_PAGES.slice(1)];
  if (project) destinations.push({ key: 'studio', icon: 'pen', ...pageMeta('studio') });
  const term = normalize(query);
  const needsProject = !project && ['创作室', '项目主稿', '写稿', 'studio'].includes(term);
  const matches = destinations
    .map((entry) => ({ entry, rank: matchRank(entry, term) }))
    .filter(({ rank }) => rank >= 0)
    .sort((a, b) => a.rank - b.rank)
    .map(({ entry }) => entry);

  useEffect(() => {
    list.current?.children[selected]?.scrollIntoView({ block: 'nearest' });
  }, [selected, query]);

  return (
    <Modal title="跳转页面" testId="page-finder" onClose={() => onClose()}>
      <div className="search-field">
        <Icon name="search" size={18} />
        <input
          className="input"
          aria-label="搜索页面"
          placeholder="搜索页面或分组"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls="finder-results"
          aria-activedescendant={matches[selected] ? 'finder-' + matches[selected].key : undefined}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected(0);
          }}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={() => { composing.current = false; }}
          onKeyDown={(event) => {
            if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !matches.length) return;
            if (event.key === 'Enter' && matches[selected]) {
              event.preventDefault();
              if (!event.repeat) onClose(matches[selected].key);
              return;
            }
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
            event.preventDefault();
            const step = event.key === 'ArrowDown' ? 1 : -1;
            setSelected((i) => (i + step + matches.length) % matches.length);
          }}
        />
      </div>
      <div
        className={'finder-results' + (term ? '' : ' finder-catalog')}
        id="finder-results"
        ref={list}
        role="listbox"
        aria-label="页面"
      >
        {matches.map((entry, index) => (
          <button
            key={entry.key}
            type="button"
            id={'finder-' + entry.key}
            role="option"
            tabIndex={-1}
            data-group={entry.group}
            data-start={!term && matches[index-1]?.group !== entry.group ? entry.group : undefined}
            aria-selected={index === selected}
            onClick={() => onClose(entry.key)}
          >
            <Icon name={entry.icon} size={18} />
            {entry.label}
            {entry.key === 'media' && <span className="badge">ChatCut</span>}
            {entry.key === active && <span className="badge">当前页</span>}
            {entry.key === 'studio' && project ? (
              <span className="finder-group" title={project.title}
                style={{ minWidth: 0, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>
                {project.title}
              </span>
            ) : <span className="finder-group">{entry.group}</span>}
          </button>
        ))}
      </div>
      {matches.length === 0 && (
        <p role="status" className="muted">
          {needsProject ? (
            <>先选择一个项目，再进入创作室。{' '}
              <button type="button" className="chip" onClick={() => onClose('workspace')}>打开项目工作台</button>
            </>
          ) : '没有匹配的页面，换个词试试。'}
        </p>
      )}
    </Modal>
  );
}
