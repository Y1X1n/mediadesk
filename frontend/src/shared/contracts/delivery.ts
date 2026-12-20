export interface FaststartDto {
  atomOrder: string[];
  moovBeforeMdat: boolean;
  isFaststart: boolean;
}

export interface MaitianExportResultDto {
  dirRelPath: string;
  absoluteDir: string;
  files: string[];
  warnings: string[];
  publishJson: Record<string, unknown>;
  faststart: FaststartDto | null;
  videoPath: string | null;
}

export interface EpisodeReviewDto {
  id: string;
  projectId: string | null;
  milestoneDay: number;
  summary: {
    milestoneDay: number;
    generatedAt: string;
    workCount: number;
    totalViews: number;
    platforms: Array<{
      platform: string;
      label: string;
      views: number;
      sharePct: number;
      engagementRate: number | null;
      deltaPct: number | null;
    }>;
    topWorks: Array<{ platform: string; title: string; views: number | null }>;
    previousTotalViews: number;
    deltaPct: number | null;
    diagnosis?: {
      stage: string;
      stageLabel: string;
      bottlenecks: string[];
      advice: string[];
      decayRatio: number | null;
    } | null;
  };
  aiInsight: { conclusion: string; insights: string[]; actions: string[] } | null;
  aiError?: string | null;
  notifiedFeishu: boolean;
  createdAt: string;
  rootCause: string;
  nextAction: string;
  closedAt: string | null;
}

export interface WechatThemeDto {
  id: string;
  label: string;
}

export interface WechatInfoDto {
  appIdMasked: string;
  appIdConfigured: boolean;
  secretConfigured: boolean;
}

export interface WechatRenderDto {
  title: string;
  digest: string;
  html: string;
  htmlBody: string;
  themeId: string;
  plainText: string;
}

export interface WechatExportDto {
  htmlRelPath: string;
  zipRelPath: string;
  title: string;
}

export interface WechatDraftResultDto {
  mediaId: string;
}

export interface PlatformDto {
  id: string;
  label: string;
  titleLimit: number;
  summaryLimit: number;
}

export interface PlatformAdaptationDto {
  title: string;
  summary: string;
  tags: string[];
  coverSuggestion: string;
  notes: string;
}

export interface PlatformExportResultDto {
  recordId: string;
  exportRelPath: string;
  zipRelPath: string;
  adaptation: PlatformAdaptationDto;
  manifest: {
    platform: string;
    label: string;
    generatedAt: string;
    files: Array<{ name: string; bytes: number; sha256: string }>;
    checksum: string;
  };
}

export interface PublishMetricsDto {
  views?: number;
  likes?: number;
  favorites?: number;
  comments?: number;
  shares?: number;
  followersGained?: number;
}

export interface PublishRecordDto {
  id: string;
  reviewVersion: string;
  projectId: string;
  projectTitle: string;
  platform: string;
  status: string;
  exportRelPath: string | null;
  externalId: string | null;
  publishedUrl: string | null;
  publishedAt: string | null;
  metrics: PublishMetricsDto;
  reviewNotes: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewAnalysisDto {
  recordId: string;
  accountId: string;
  contextVersion: string;
  summary: string;
  insights: string[];
  rules: string[];
}
