import type { FactStatus, IdeaPriority, IdeaState, PlaybookIdeaDataDto, PlaybookScoresDto } from '../../shared/types';

export const FACT_STATUS_META: Record<FactStatus, { label: string; tone: 'ok' | 'warn' | 'muted' }> = {
  confirmed: { label: '用户确认', tone: 'ok' },
  tested: { label: '实测验证', tone: 'ok' },
  provided: { label: '用户提供', tone: 'muted' },
  supplier: { label: '供应商声明', tone: 'muted' },
  external: { label: '外部来源', tone: 'muted' },
  assumed: { label: '推导假设', tone: 'warn' },
  unknown: { label: '未知待确认', tone: 'warn' },
};

export const PRIORITY_META: Record<IdeaPriority, { label: string; tone: 'ok' | 'warn' | 'err' | 'muted' }> = {
  P1: { label: 'P1 优先测试', tone: 'ok' },
  P2: { label: 'P2 补充测试', tone: 'warn' },
  redo: { label: '低分重做', tone: 'err' },
  vetoed: { label: '冲突否决', tone: 'err' },
  unscored: { label: '待评分', tone: 'muted' },
};

export const IDEA_STATE_LABELS: Record<IdeaState, string> = {
  active: '待测',
  promoted: '已立项',
  paused: '暂停',
  retired: '淘汰',
};

export const PLATFORM_OPTIONS = [
  { id: 'tiktok', label: 'TikTok' },
  { id: 'douyin', label: '抖音' },
  { id: 'channels', label: '视频号' },
  { id: 'x', label: 'X' },
] as const;

export const FORMAT_PRESETS = [
  '真人口播',
  'UGC 体验',
  '产品实测',
  '对比实验',
  '开箱测评',
  '场景改造',
  'POV 视角',
  '知识教程',
  '快速混剪',
] as const;

export const BLOCKED_FORMAT_PRESETS = [
  '明星背书',
  '街头访谈',
  '重剧情短剧',
  '强达人 IP',
  '纯低价破价',
] as const;

export const HOOK_PRESETS = [
  '视觉异常',
  '结果前置',
  '信息缺口',
  '痛点共鸣',
  '认知冲突',
  '强烈反差',
  '细节揭示',
  '真实反应',
] as const;

export const EMPTY_IDEA: PlaybookIdeaDataDto = {
  audience: '',
  scene: '',
  need: '',
  motive: '',
  sellingPoint: '',
  angle: '',
  hookType: '痛点共鸣',
  firstFrame: '',
  stayReason: '',
  curiosity: '',
  payoff: '',
  proof: '',
  format: '产品实测',
  cta: '',
  difficulty: '低',
  testGoal: '',
  risk: '',
  factKeys: [],
};

export const EMPTY_SCORES: PlaybookScoresDto = {
  audience: null,
  hook: null,
  proof: null,
  purchase: null,
  feasibility: null,
};

export function platformLabel(id: string): string {
  return PLATFORM_OPTIONS.find((item) => item.id === id)?.label ?? id;
}
