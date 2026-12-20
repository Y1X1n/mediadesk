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

// 主导航：研究总览 → 我的账号 → 达人库 → 作品发现 → 选题与拆解 → 素材与文案 → 选题工作台 → 任务中心 → 数据源设置
export const PRIMARY_NAV: readonly NavEntry[] = [
  { key: 'home', label: '数据总览', icon: 'grid' },
  { key: 'selfmedia', label: '我的账号', icon: 'chart' },
  { key: 'creators', label: '对标账号', icon: 'users' },
  { key: 'discover', label: '作品发现', icon: 'pulse' },
  { key: 'radar', label: '选题与拆解', icon: 'radar' },
  { key: 'assets', label: '素材与文案', icon: 'folder' },
  { key: 'topics', label: '选题工作台', icon: 'spark' },
  { key: 'tasks', label: '采集任务', icon: 'tasks' },
  { key: 'sources', label: '数据抓取', icon: 'radar' },
];

export const SYSTEM_NAV: NavGroup = {
  key: 'system',
  label: '账号与设置',
  entries: [
    { key: 'system', label: '系统', icon: 'grid' },
    { key: 'accounts', label: '账号与人设', icon: 'profile' },
    { key: 'settings', label: '模型与设置', icon: 'settings' },
  ],
};

// 旧工具页不再占主导航：保留交叉链接，并可在页面查找器（Ctrl+K）里搜到
export const LEGACY_NAV: readonly NavEntry[] = [
  { key: 'inbox', label: '决策收件箱', icon: 'spark' },
  { key: 'playbook', label: '商品与矩阵', icon: 'library' },
  { key: 'sourcing', label: '找片与拆片', icon: 'pulse' },
  { key: 'scripts', label: '分镜脚本台', icon: 'pen' },
  { key: 'review', label: '审片验收', icon: 'film' },
  { key: 'performance', label: '回收与复盘', icon: 'chart' },
  { key: 'workspace', label: '项目工作台', icon: 'folder' },
  { key: 'shortcopy', label: '短视频文案', icon: 'pen' },
  { key: 'breakdown', label: '视频深度拆解', icon: 'film' },
  { key: 'news', label: '热门资讯', icon: 'file' },
  { key: 'works', label: '作品明细', icon: 'film' },
  { key: 'publish', label: '发布与复盘', icon: 'share' },
  { key: 'wechat', label: '公众号文案', icon: 'pen' },
  { key: 'media', label: '独立剪辑', icon: 'scissors' },
  { key: 'cards', label: '贴图制作', icon: 'copy' },
  { key: 'frameworks', label: '文案框架库', icon: 'library' },
  { key: 'research', label: '资料搜索', icon: 'search' },
];

export const TOOL_GROUPS = [
  {label:'数据与采集', keys:['home','sources','tasks','news','discover','research']},
  {label:'账号管理', keys:['selfmedia','creators','accounts','works']},
  {label:'选题与素材', keys:['radar','topics','assets','breakdown','sourcing','playbook','inbox']},
  {label:'项目与创作', keys:['workspace','shortcopy','frameworks','scripts','review','media','cards']},
  {label:'发布与复盘', keys:['publish','wechat','performance']},
  {label:'工作台设置', keys:['settings','system']},
] satisfies {label: string; keys: PageKey[]}[];

const tools = [...PRIMARY_NAV, ...SYSTEM_NAV.entries, ...LEGACY_NAV];

export const NAV_PAGES = [
  { key: 'desk' as const, label: '今日选题', group: '编导工作台', icon: 'grid' as const },
  ...TOOL_GROUPS.flatMap(group => group.keys.map(key => ({
    ...tools.find(entry => entry.key === key)!, group: group.label,
  }))),
];

const CONTEXT_PAGES: Record<string, { label: string; group: string }> = {
  studio: { label: '创作室', group: '更多工具' },
};

export function pageMeta(key: string): { label: string; group: string } {
  const found = NAV_PAGES.find((entry) => entry.key === key);
  if (found) return { label: found.label, group: found.group };
  return CONTEXT_PAGES[key] ?? { label: key, group: '工作空间' };
}

export function breadcrumb(key: string): string {
  const meta = pageMeta(key);
  return `工作空间 / ${meta.group} / ${meta.label}`;
}
