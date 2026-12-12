import type { IconName } from './components/Icons';
import type { PageKey } from './state/AppContext';

export interface NavEntry {
  key: PageKey;
  label: string;
  icon: IconName;
}

export interface NavGroup {
  key: string;
  label: string;
  entries: NavEntry[];
}

export const NAV_GROUPS: ReadonlyArray<NavGroup> = [
  {
    key: 'data',
    label: '数据中心',
    entries: [
      { key: 'home', label: '数据总览', icon: 'grid' },
      { key: 'discover', label: '超爆选题', icon: 'pulse' },
      { key: 'news', label: '热门资讯', icon: 'file' },
      { key: 'selfmedia', label: '账号数据', icon: 'chart' },
    ],
  },
  {
    key: 'breakdown',
    label: '拆解中心',
    entries: [
      { key: 'radar', label: '选题与拆解', icon: 'radar' },
      { key: 'creators', label: '跟踪对标博主', icon: 'users' },
    ],
  },
  {
    key: 'copy',
    label: '文案中心',
    entries: [
      { key: 'workspace', label: '项目工作台', icon: 'folder' },
      { key: 'topics', label: '我的选题', icon: 'star' },
      { key: 'shortcopy', label: '短视频文案', icon: 'pen' },
      { key: 'frameworks', label: '文案框架库', icon: 'library' },
      { key: 'research', label: '资料搜索', icon: 'search' },
      { key: 'cards', label: '贴图制作', icon: 'copy' },
    ],
  },
  {
    key: 'publish',
    label: '制作与发布',
    entries: [
      { key: 'media', label: '剪辑与素材', icon: 'scissors' },
      { key: 'publish', label: '发布与复盘', icon: 'share' },
    ],
  },
];

export const SYSTEM_NAV: NavGroup = {
  key: 'system',
  label: '账号与设置',
  entries: [
    { key: 'accounts', label: '账号与人设', icon: 'profile' },
    { key: 'settings', label: '设置', icon: 'settings' },
  ],
};

export const NAV_PAGES = [...NAV_GROUPS, SYSTEM_NAV].flatMap((group) =>
  group.entries.map((item) => ({ ...item, group: group.label })),
);

const CONTEXT_PAGES: Record<string, { label: string; group: string }> = {
  works: { label: '作品明细', group: '数据中心' },
  studio: { label: '创作室', group: '文案中心' },
  breakdown: { label: '视频深度拆解', group: '拆解中心' },
  wechat: { label: '公众号文案', group: '文案中心' },
};

export function pageMeta(key: string): { label: string; group: string } {
  return (
    NAV_PAGES.find((entry) => entry.key === key) ??
    CONTEXT_PAGES[key] ?? { label: key, group: '工作空间' }
  );
}

export function breadcrumb(key: string): string {
  const meta = pageMeta(key);
  return `工作空间 / ${meta.group} / ${meta.label}`;
}
