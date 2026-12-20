import type { IpcResult } from './core';

export interface PlaybookAssetDto {
  id: string;
  productId: string | null;
  kind: 'ref_video' | 'product_media' | 'broll_proof' | 'review_cut' | 'comment_shot';
  title: string;
  relPath: string;
  sha256: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  tags: string[];
  sourceRefId: string;
  notes: string;
  usageCount: number;
  previewUrl: string;
  createdAt: string;
  updatedAt: string;
}

export interface AssetListDto {
  items: PlaybookAssetDto[];
  kinds: string[];
}

export interface TrashItemDto {
  kind: 'script' | 'idea' | 'reference' | 'account' | 'asset' | 'corpus';
  id: string;
  productId: string | null;
  title: string;
  subtitle: string;
  deletedAt: string;
  expiresAt: string;
}

export interface TrashListDto {
  items: TrashItemDto[];
  retentionDays: number;
}

export interface AssetApi {
  list(filter?: { productId?: string; kind?: string; query?: string }): Promise<IpcResult<AssetListDto>>;
  importLocal(input: {
    productId?: string;
    kind: string;
    path: string;
    title?: string;
    slug?: string;
    tags?: string[];
    durationSec?: number;
    notes?: string;
    sourceRefId?: string;
  }): Promise<IpcResult<{ asset: PlaybookAssetDto; deduped: boolean }>>;
  update(input: {
    id: string;
    title?: string;
    kind?: string;
    tags?: string[];
    notes?: string;
    durationSec?: number;
  }): Promise<IpcResult<{ asset: PlaybookAssetDto }>>;
  delete(id: string): Promise<IpcResult<{ deletedId: string; trashKind: string }>>;
}

export interface TrashApi {
  list(filter?: { productId?: string }): Promise<IpcResult<TrashListDto>>;
  restore(input: { kind: string; id: string }): Promise<IpcResult<Record<string, unknown>>>;
  purge(input: { kind: string; id: string }): Promise<IpcResult<Record<string, unknown>>>;
  empty(filter?: { productId?: string }): Promise<IpcResult<{ purged: number }>>;
}
