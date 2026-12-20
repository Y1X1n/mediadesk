export interface CreatorMatrixRowDto {
  creatorId: string;
  name: string;
  platform: string;
  followers: number | null;
  sampleSize: number;
  monthlyCount: number | null;
  medianLikes: number | null;
  hitCount: number;
  hitRate: number | null;
  commentLikeRatio: number | null;
  topHitTitle: string | null;
}

export interface ComparisonMatrixDto {
  rows: CreatorMatrixRowDto[];
  best: Record<string, string | null>;
}

export interface ComparisonReportDto {
  commonPatterns: string[];
  eachCreatorEdge: Array<{
    creatorId: string;
    name: string;
    moat: string;
    copyable: string[];
    notCopyable: string[];
  }>;
  blueOceanGaps: Array<{ gap: string; evidence: string; angle: string }>;
  actionableTopics: Array<{
    title: string;
    angle: string;
    whyItWorks: string;
    frameworkId: string;
    factHints: string[];
  }>;
}

export interface BenchmarkComparisonDto {
  id: string;
  title: string;
  creatorIds: string[];
  accountId: string | null;
  matrix: ComparisonMatrixDto;
  report: ComparisonReportDto;
  createdAt: string;
}

export interface BenchmarkCompareResultDto {
  comparisonId: string;
  title: string;
  matrix: ComparisonMatrixDto;
  report: ComparisonReportDto;
  accountId: string | null;
  createdAt: string;
}

export interface CreatorDto {
  hidden?: boolean;
  category: string;
  starred: boolean;
  id: string;
  platform: string;
  uid: string | null;
  name: string;
  profileUrl: string | null;
  avatarUrl: string | null;
  ipLocation: string | null;
  bio: string;
  tags: string[];
  followers: number | null;
  totalLikes: number | null;
  totalWorks: number | null;
  lastSyncedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreatorDetailDto {
  creator: CreatorDto;
  works: CreatorWorkDto[];
  overview: CreatorOverviewDto;
  workAccess: 'history' | 'hidden' | 'import' | 'needs-profile' | 'sync';
}

export interface CreatorWorkDto {
  hidden?: boolean;
  transcript?: string | null;
  id: string;
  creatorId: string;
  platformItemId: string | null;
  title: string;
  url: string | null;
  coverUrl: string | null;
  publishedAt: string | null;
  durationSec: number | null;
  views: number | null;
  likes: number | null;
  collects: number | null;
  shares: number | null;
  comments: number | null;
  outlierScore: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreatorOverviewDto {
  metric: string;
  sampleSize: number;
  median: number | null;
  hitThreshold: number | null;
  hitCount: number;
  hits: Array<{ workId: string; title: string; value: number; ratio: number | null }>;
  commentLikeRatio: number | null;
  last30Count: number | null;
  series: Array<{ date: string; value: number | null }>;
}
