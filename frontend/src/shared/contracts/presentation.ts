import type { AccountMode, ProjectStage, ScriptOrigin } from './core';

export const CHANNEL_PLATFORM_LABELS: Record<string, string> = {
  wechat: '公众号',
  xiaohongshu: '小红书',
  douyin: '抖音',
  channels: '视频号',
  bilibili: 'B站',
  youtube: 'YouTube',
  x: 'X',
  tiktok: 'TikTok',
};

export const STAGE_LABELS: Record<ProjectStage, string> = {
  idea: '灵感',
  drafting: '写稿中',
  shooting: '拍摄筹备',
  editing: '剪辑中',
  published: '已发布',
};

export const MODE_LABELS: Record<AccountMode, string> = {
  store_ip: '门店/老板 IP',
  creator: '个人博主',
  matrix: '多号矩阵',
  general: '通用',
};

export const ORIGIN_LABELS: Record<ScriptOrigin, string> = {
  ai: 'AI 生成',
  human: '人工',
  deai: '去 AI 味',
  import: '导入',
};

export function formatClock(iso: string | null): string {
  if (iso === null || iso.length === 0) {
    return '未保存';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatDateTime(iso: string | null): string {
  if (iso === null || iso.length === 0) {
    return '未有记录';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

export interface CollectionRow {
  title: string;
  id: string | null;
  url: string | null;
  publishedAt?: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  favorites?: number | null;
  shares: number | null;
  extra?: Record<string, unknown>;
}
