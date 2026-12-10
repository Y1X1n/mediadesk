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
    key: 'director',
    label: '编导核心',
    entries: [
      { key: 'frameworks', label: '文案框架库', icon: 'folder' },
      { key: 'benchmark', label: '对标账号分析', icon: 'users' },
      { key: 'breakdown', label: '视频深度拆解', icon: 'film' },
      { key: 'shortcopy', label: '短视频创作台', icon: 'pen' },
    ],
  },
  {
    key: 'topics',
    label: '热点与选题',
    entries: [
      { key: 'hotspots', label: '全网自动热点', icon: 'radar' },
      { key: 'research', label: '资料检索与素材', icon: 'file' },
    ],
  },
  {
    key: 'visual',
    label: '多模态与图文',
    entries: [
      { key: 'wechat', label: '公众号与贴图', icon: 'grid' },
      { key: 'media', label: '剪辑与剪映', icon: 'film' },
    ],
  },
  {
    key: 'channels',
    label: '渠道与复盘',
    entries: [
      { key: 'channels', label: '渠道总览与复盘', icon: 'chart' },
      { key: 'platforms', label: '平台登录与发布', icon: 'share' },
    ],
  },
];

const PAGE_META: Record<PageKey, { label: string; group: string }> = {
  frameworks: { label: '文案框架库', group: '编导核心' },
  benchmark: { label: '对标账号分析', group: '编导核心' },
  breakdown: { label: '视频深度拆解', group: '编导核心' },
  shortcopy: { label: '短视频创作台', group: '编导核心' },
  hotspots: { label: '全网自动热点', group: '热点与选题' },
  research: { label: '资料检索与素材', group: '热点与选题' },
  wechat: { label: '公众号与贴图', group: '多模态与图文' },
  media: { label: '剪辑与剪映', group: '多模态与图文' },
  channels: { label: '渠道总览与复盘', group: '渠道与复盘' },
  platforms: { label: '平台登录与发布', group: '渠道与复盘' },
  accounts: { label: '账号人设', group: '底座' },
  settings: { label: '设置', group: '底座' },
};

export function pageMeta(key: string): { label: string; group: string } {
  return PAGE_META[key as PageKey] ?? { label: key, group: '工作空间' };
}

export function breadcrumb(key: string): string {
  const meta = pageMeta(key);
  return `工作空间 / ${meta.group} / ${meta.label}`;
}
