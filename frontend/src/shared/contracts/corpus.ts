import type { IpcResult } from './core';

export type CorpusCategory =
  | 'hook'
  | 'structure'
  | 'proof'
  | 'pain_quote'
  | 'transition_cta'
  | 'anti_pattern';

export interface CorpusCardDto {
  id: string;
  productId: string | null;
  category: CorpusCategory;
  categoryLabel: string;
  title: string;
  content: string;
  meta: Record<string, unknown>;
  tags: string[];
  sourceType: string;
  sourceId: string;
  usageCount: number;
  winCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CorpusListDto {
  items: CorpusCardDto[];
  categories: Array<{ id: CorpusCategory; label: string }>;
}

export interface CorpusApi {
  list(filter?: { productId?: string; category?: string; query?: string }): Promise<IpcResult<CorpusListDto>>;
  save(input: {
    id?: string;
    productId?: string | null;
    category: CorpusCategory;
    title?: string;
    content: string;
    meta?: Record<string, unknown>;
    tags?: string[];
    sourceType?: string;
    sourceId?: string;
  }): Promise<IpcResult<{ corpus: CorpusCardDto }>>;
  importFromBreakdown(
    refId: string,
    input?: { productId?: string },
  ): Promise<IpcResult<{ created: number; skipped: number; items: CorpusCardDto[] }>>;
  delete(id: string): Promise<IpcResult<{ deletedId: string; trashKind: string }>>;
}
