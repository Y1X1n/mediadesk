export const MATERIALS_DISABLED_ENV = 'MEDIADESK_MATERIALS_DISABLED';

export type AdapterCapability = 'hotspot' | 'benchmark' | 'metadata';

export type AdapterLicense = 'public' | 'commercial_api' | 'user_authorized' | 'unknown';

export interface MaterialRateLimit {
  perMinute: number;
  daily: number;
}

export interface MaterialQuery {
  keyword?: string | undefined;
  url?: string | undefined;
  limit: number;
}

export interface FetchContext {
  actor: string;
  purpose: string;
  now: Date;
  env: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  /** 本框架默认只允许元数据，适配器不得发起下载。 */
  metadataOnly: true;
}

/** 默认仅元数据；不含正文/二进制/成片。 */
export interface RawMaterial {
  canonical_url?: string;
  title: string;
  summary: string;
  content_hash?: string;
  captured_at?: string;
  license?: string;
}

export interface MaterialSourceAdapter {
  id: string;
  capabilities: readonly AdapterCapability[];
  license: AdapterLicense;
  rateLimit: MaterialRateLimit;
  requiresUserKey: boolean;
  requiresAuthorization: boolean;
  allowsDownload: boolean;
  fetch(query: MaterialQuery, ctx: FetchContext): Promise<RawMaterial[]>;
}

export interface MaterialSourceConfig {
  id: string;
  enabled: boolean;
  capabilities: readonly AdapterCapability[];
  license: AdapterLicense;
  rateLimit: MaterialRateLimit;
  requiresUserKey: boolean;
  requiresAuthorization: boolean;
  allowsDownload: boolean;
}

export interface MaterialsConfig {
  enabled: boolean;
  downloadAuthorizedOnly: boolean;
  sources: MaterialSourceConfig[];
}

export interface MaterialsAuditRecord {
  ts: string;
  actor: string;
  source_id: string;
  url: string | null;
  purpose: string;
  license: AdapterLicense;
  authorization: 'not_required' | 'required' | 'denied';
  result: 'success' | 'failure' | 'denied' | 'disabled';
  error_code: string | null;
}