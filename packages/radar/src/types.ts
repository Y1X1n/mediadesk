import type {
  RadarForm,
  RadarItem,
  RadarSourceKind,
  RadarTopic,
} from '@mediadesk/core';

export type { RadarForm, RadarItem, RadarSourceKind, RadarTopic };

export type RadarLicense = RadarItem['license'];

export interface RadarRateLimit {
  perMinute: number;
  daily: number;
}

export interface RadarSourceConfig {
  id: string;
  enabled: boolean;
  sourceKind: RadarSourceKind;
  license: RadarLicense;
  rateLimit: RadarRateLimit;
  requiresUserKey: boolean;
}

export interface RadarConfig {
  enabled: boolean;
  lowFanThreshold: number;
  sources: RadarSourceConfig[];
}

export interface RadarRawItem {
  url: string;
  title: string;
  author?: string;
  excerpt?: string;
  followers?: number | null;
  likes?: number | null;
  saves?: number | null;
  plays?: number | null;
  publishedAt?: string | null;
  tags?: string[];
  license?: RadarLicense;
  form?: RadarForm;
  rawHash?: string;
  evidencePath?: string;
  accountId?: string;
}

export interface RadarAdapterQuery {
  keyword?: string;
  url?: string;
  limit: number;
}

export interface RadarFetchContext {
  actor: string;
  purpose: string;
  now: Date;
  env: NodeJS.ProcessEnv;
  /** 雷达只读取元数据，不下载正文/成片。 */
  metadataOnly: true;
  signal?: AbortSignal;
}

export interface RadarSourceAdapter {
  id: string;
  sourceKind: RadarSourceKind;
  license: RadarLicense;
  rateLimit: RadarRateLimit;
  requiresUserKey: boolean;
  fetch(query: RadarAdapterQuery, ctx: RadarFetchContext): Promise<RadarRawItem[]>;
}

export interface RadarCollectOptions {
  sourceId: string;
  query: RadarAdapterQuery;
  actor: string;
  purpose: string;
  apiKey?: string;
  signal?: AbortSignal;
}

export interface RadarCollectResult {
  sourceId: string;
  collected: number;
  duplicates: number;
  items: RadarItem[];
}

export type RadarSort =
  | 'imported_at_desc'
  | 'published_at_desc'
  | 'likes_desc'
  | 'followers_desc'
  | 'like_fan_ratio_desc'
  | 'likes'
  | 'followers'
  | 'like_fan_ratio'
  | 'published_at'
  | 'imported_at';

export interface RadarFilter {
  keyword?: string;
  source?: string;
  sourceKind?: RadarSourceKind;
  form?: RadarForm;
  publishedFrom?: string;
  publishedTo?: string;
  lowFanOnly?: boolean;
  lowFan?: boolean;
  lowFanThreshold?: number;
  dateFrom?: string;
  dateTo?: string;
  sort?: RadarSort;
  page?: number;
  pageSize?: number;
  todayOnly?: boolean;
  today?: boolean;
  includeExpired?: boolean;
}

export interface RadarSearchResult {
  items: RadarItem[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  emptyReason: string | null;
}

export interface ShortlistOptions {
  radarItemId: string;
  accountId: string;
  note?: string;
  now?: () => Date;
}
