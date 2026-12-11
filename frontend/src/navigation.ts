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
      { key: 'discover', label: '超爆选题', icon: 'radar' },
      { key: 'news', label: '热门资讯', icon: 'file' },
      { key: 'selfmedia', label: '账号数据', icon: 'chart' },
    ],
  },
  {
    key: 'breakdown',
    label: '拆解中心',
    entries: [
      { key: 'radar', label: '选题与拆解', icon: 'radar' },
      { key: 'breakdown', label: '视频深度拆解', icon: 'film' },
      { key: 'creators', label: '跟踪对标博主', icon: 'users' },
    ],
  },
  {
    key: 'copy',
    label: '文案中心',
    entries: [
      { key: 'workspace', label: '项目工作台', icon: 'folder' },
      { key: 'studio', label: '创作室', icon: 'pen' },
      { key: 'topics', label: '我的选题', icon: 'star' },
      { key: 'shortcopy', label: '短视频文案', icon: 'pen' },
      { key: 'frameworks', label: '文案框架库', icon: 'star' },
      { key: 'research', label: '资料搜索', icon: 'radar' },
      { key: 'wechat', label: '公众号文案', icon: 'file' },
      { key: 'cards', label: '贴图制作', icon: 'grid' },
    ],
  },
  {
    key: 'publish',
    label: '制作与发布',
    entries: [
      { key: 'media', label: '剪辑与素材', icon: 'film' },
      { key: 'publish', label: '发布与复盘', icon: 'share' },
    ],
  },
];

const PAGE_META: Record<string, { label: string; group: string }> = {
  home: { label: '数据总览', group: '数据中心' },
  selfmedia: { label: '账号数据', group: '数据中心' },
  works: { label: '作品明细', group: '数据中心' },
  radar: { label: '选题与拆解', group: '拆解中心' },
  workspace: { label: '项目工作台', group: '文案中心' },
  studio: { label: '创作室', group: '文案中心' },
  media: { label: '剪辑与素材', group: '制作与发布' },
  publish: { label: '发布与复盘', group: '制作与发布' },
  discover: { label: '超爆选题', group: '数据中心' },
  news: { label: '热门资讯', group: '数据中心' },
  creators: { label: '跟踪对标博主', group: '拆解中心' },
  breakdown: { label: '视频深度拆解', group: '拆解中心' },
  topics: { label: '我的选题', group: '文案中心' },
  shortcopy: { label: '短视频文案', group: '文案中心' },
  frameworks: { label: '文案框架库', group: '文案中心' },
  research: { label: '资料搜索', group: '文案中心' },
  wechat: { label: '公众号文案', group: '文案中心' },
  cards: { label: '贴图制作', group: '文案中心' },
  accounts: { label: '账号与人设', group: '底座' },
  settings: { label: '设置', group: '底座' },
};

export function pageMeta(key: string): { label: string; group: string } {
  return PAGE_META[key] ?? { label: key, group: '工作空间' };
}

export function breadcrumb(key: string): string {
  const meta = pageMeta(key);
  return `工作空间 / ${meta.group} / ${meta.label}`;
}
