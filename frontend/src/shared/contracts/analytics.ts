export interface ChannelPlatformDto {
  id: string;
  label: string;
}

export interface ChannelAccountDto {
  id: string;
  accountId: string | null;
  platform: string;
  handleName: string;
  platformUid: string | null;
  profileUrl: string | null;
  avatarUrl: string | null;
  authMode: 'oauth' | 'douyin_open' | 'official_api' | 'public_profile' | 'portal_manual' | 'manual';
  oauthExpiresAt: string | null;
  followers: number | null;
  totalReads: number | null;
  totalPlays: number | null;
  totalLikes: number | null;
  diagnosis: unknown | null;
  lastSyncedAt: string | null;
  worksCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChannelProfileDto {
  platform: string;
  platformUid: string;
  handleName: string;
  avatarUrl: string | null;
  followers: number | null;
  totalReads: number | null;
  totalPlays: number | null;
  totalLikes: number | null;
}

export interface ChannelSnapshotDto {
  id: string;
  channelAccountId: string;
  statDate: string;
  followers: number | null;
  newFollowers: number | null;
  reads: number | null;
  plays: number | null;
  createdAt: string;
}

export interface TrendPointDto {
  date: string;
  value: number | null;
}

export interface AnalyticsOverviewDto {
  metric: 'followers' | 'reads' | 'plays' | 'new_followers';
  rangeDays: number;
  totalFollowers: number | null;
  series: TrendPointDto[];
  channels: Array<ChannelAccountDto & { latest: ChannelSnapshotDto | null }>;
  recentProjects: Array<{ id: string; title: string; stage: string; updatedAt: string }>;
  recentPublishes: Array<{
    id: string;
    projectId: string;
    title: string;
    platform: string;
    status: string;
    updatedAt: string;
  }>;
}

export interface SnapshotImportResultDto {
  rows: number;
  snapshots: number;
  createdChannels: number;
  failed: Array<{ row: number; message: string }>;
}

export interface ChannelDiagnosisDto {
  summary: string;
  strengths: string[];
  risks: string[];
  actions: string[];
}

export interface ChannelWorkDto {
  id: string;
  channelAccountId: string;
  platformItemId: string | null;
  title: string;
  url: string | null;
  publishedAt: string | null;
  views: number | null;
  likes: number | null;
  collects: number | null;
  shares: number | null;
  comments: number | null;
  extra: Record<string, unknown>;
  outlierScore: number | null;
  collectedAt: string;
  active: boolean;
}

export interface WorkSnapshotDto {
  channelAccountId: string;
  platformItemId: string;
  statDate: string;
  views: number | null;
  likes: number | null;
  collects: number | null;
  shares: number | null;
  comments: number | null;
  collectedAt: string;
}

export interface PlatformDoctorDto {
  platform: string;
  loggedIn: boolean;
  state: string;
  reason: string;
  at: string;
}

export interface SyncAllDto {
  state: string;
  worksCount: number;
  followers: number | null;
  at: string;
  platform: string;
  handleName: string;
}

export interface WorksExportHeaderDto {
  schema: string;
  schemaVersion: number;
  exportedAt: string;
  appVersion: string;
  scope: string;
  sampleSize: number;
  sampleScope: string;
  metricBasis: string;
  provenance: string;
}

export interface WorkExportRowDto {
  scope: 'creator' | 'channel';
  id: string;
  title: string;
  url: string;
  platformItemId: string;
  publishedAt: string;
  views: number | null;
  likes: number | null;
  collects: number | null;
  shares: number | null;
  comments: number | null;
  durationSec: number | null;
  sourceId: string;
  collectedAt: string;
  fieldProvenance: unknown;
  missingFields: unknown;
  creatorId?: string;
  channelAccountId?: string;
  transcript?: string | null;
}

export interface WorksExportDto {
  header: WorksExportHeaderDto;
  works: WorkExportRowDto[];
}

export interface ResearchOverviewCountsDto {
  creators: number;
  creatorWorks: number;
  channelWorks: number;
  references: number;
  analyzed: number;
  pending: number;
  jobsRunning: number;
  jobsFailed: number;
  jobsDone: number;
  sourcesReady: number;
  sourcesTotal: number;
}

export interface ResearchWorkDto {
  id: string;
  title: string;
  creatorId?: string;
  creatorName?: string;
  platform?: string;
  views: number | null;
  likes: number | null;
  collects: number | null;
  publishedAt?: string | null;
  collectedAt?: string | null;
  sourceId?: string | null;
  url?: string | null;
}

export interface ResearchCreatorDto {
  id: string;
  name: string;
  platform: string;
  category: string;
  starred: boolean;
  followers: number | null;
  totalLikes: number | null;
  worksCount: number;
}

export interface ResearchPendingDto {
  id: string;
  title: string;
  source: string;
  platform: string;
  views: number | null;
  likes: number | null;
  collects: number | null;
  createdAt: string;
}

export interface ResearchTopWorkDto {
  id: string;
  title: string;
  creatorName: string;
  views: number | null;
  likes: number | null;
  collects: number | null;
}

export interface ResearchCategoryDto {
  name: string;
  count: number;
}

export interface ResearchJobDto {
  id: string;
  type: string;
  state: string;
  total: number;
  done: number;
  errorText: string;
  updatedAt: string;
}

export interface ResearchSourceDto {
  id: string;
  platform: string;
  provider: string;
  authStatus: string;
  healthOk: boolean;
  detail: string;
  checkedAt: string;
}

export interface ResearchOverviewDto {
  counts: ResearchOverviewCountsDto;
  recentWorks: ResearchWorkDto[];
  keyCreators: ResearchCreatorDto[];
  pendingMaterials: ResearchPendingDto[];
  topWorks: ResearchTopWorkDto[];
  categories: ResearchCategoryDto[];
  recentJobs: ResearchJobDto[];
  sources: ResearchSourceDto[];
}
