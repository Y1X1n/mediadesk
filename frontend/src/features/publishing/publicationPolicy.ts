import type { MediaAssetDto,PlatformDto,PlatformExportResultDto,ProjectDto,PublishRecordDto } from '../../shared/types';

export type PublishTab = 'wechat' | 'platform' | 'review';

export interface MetricsForm {
  views: string;
  likes: string;
  favorites: string;
  comments: string;
  shares: string;
  followersGained: string;
}

export const EMPTY_METRICS: MetricsForm = {
  views: '',
  likes: '',
  favorites: '',
  comments: '',
  shares: '',
  followersGained: '',
};

export function toNumberOrUndefined(value: string): number | undefined {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : undefined;
}

export function publicationTime(input?: string | null): string {
  const original = input ? new Date(input) : new Date();
  if (!Number.isFinite(original.getTime())) return '';
  return new Date(original.getTime() - original.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function validPostLink(value: string): boolean {
  if (!value.trim()) return true;
  try {
    const url = new URL(value.trim());
    return ['https:', 'http:'].includes(url.protocol) && !!url.hostname;
  } catch {
    return false;
  }
}

export function metricsToForm(record: PublishRecordDto): MetricsForm {
  return {
    views: record.metrics.views?.toString() ?? '',
    likes: record.metrics.likes?.toString() ?? '',
    favorites: record.metrics.favorites?.toString() ?? '',
    comments: record.metrics.comments?.toString() ?? '',
    shares: record.metrics.shares?.toString() ?? '',
    followersGained: record.metrics.followersGained?.toString() ?? '',
  };
}

export function publicationPreflight({tab,platformId,wechatTitle,activeProject,platforms,coverAssetId,platformResult,imageAssets,scanHitCount,preflightChecks,previewReady}:{
  tab:PublishTab;
  platformId:string;
  wechatTitle:string;
  activeProject:ProjectDto | null;
  platforms:PlatformDto[];
  coverAssetId:string | null;
  platformResult:PlatformExportResultDto | null;
  imageAssets:MediaAssetDto[];
  scanHitCount:number | null;
  preflightChecks:Record<string,boolean>;
  previewReady:boolean;
}): Array<{ key: string; label: string; status: 'ok' | 'warn' | 'none'; hint: string }> {
    const platformWindows: Record<string, { label: string; hours: [number, number][] }> = {
      douyin: { label: '抖音', hours: [[12, 13], [19, 21]] },
      xiaohongshu: { label: '小红书', hours: [[10, 11], [21, 23]] },
      wechat: { label: '公众号', hours: [[18, 20]] },
      channels: { label: '视频号', hours: [[18, 22]] },
      bilibili: { label: 'B站', hours: [[18, 22]] },
    };
    const currentPlatform = tab === 'wechat' ? 'wechat' : platformId;
    const win = platformWindows[currentPlatform];
    const hourNow = new Date().getHours();
    const inWindow = win ? win.hours.some(([a, b]) => hourNow >= a && hourNow < b) : false;
    const titleText = tab === 'wechat' ? wechatTitle : (activeProject?.title ?? '');
    const titleLimit = tab === 'wechat' ? 64 : platforms.find((p) => p.id === platformId)?.titleLimit;
    const titleLen = [...titleText].length;
    const coverReady = tab === 'wechat' ? !!coverAssetId :
      platformResult ? platformResult.manifest.files.some((file) => file.name.startsWith('cover')) : imageAssets.length > 0;
    return [
      {
        key: 'title',
        label: `标题（${titleLen}/${titleLimit ?? '—'} 字）`,
        status: !titleLen || !titleLimit ? 'none' : titleLen <= titleLimit ? 'ok' : 'warn',
        hint: !titleLen ? '还没拟标题' : !titleLimit ? '等待读取平台规则' : titleLen <= titleLimit ? '长度在平台建议内' :
          tab === 'wechat' ? '超出建议长度，容易被截断' : `导出时将截到 ${titleLimit} 字`,
      },
      {
        key: 'cover',
        label: '封面图',
        status: coverReady ? 'ok' : 'none',
        hint: coverReady ? '封面已备好' : '还没选封面图',
      },
      {
        key: 'window',
        label: `发布时间窗口（${win?.label ?? currentPlatform}）`,
        status: inWindow ? 'ok' : 'warn',
        hint: inWindow
          ? '现在处于高峰时段'
          : `建议 ${win ? win.hours.map(([a, b]) => `${a}:00-${b}:00`).join('、') : '按粉丝活跃时段'}`,
      },
      {
        key: 'scan',
        label: '合规扫描',
        status: scanHitCount === null ? 'none' : scanHitCount === 0 ? 'ok' : 'warn',
        hint:
          scanHitCount === null
            ? '点右侧按钮扫描当前文案'
            : scanHitCount === 0
              ? '未发现风险词'
              : `发现 ${scanHitCount} 处风险`,
      },
      {
        key: 'ai-label',
        label: 'AI 生成标注（如适用）',
        status: preflightChecks['ai-label'] ? 'ok' : 'none',
        hint: '小红书等平台要求 AI 生成内容主动标注，发布前确认文案/封面已标注',
      },
      {
        key: 'preview',
        label: '预览确认',
        status: previewReady && preflightChecks['preview'] ? 'ok' : 'none',
        hint: previewReady && preflightChecks['preview'] ? '已人工核对' : previewReady ? '已生成，请核对后勾选确认' : '请预览版式与封面裁剪',
      },
    ];
}
