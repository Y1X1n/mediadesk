import { randomUUID } from 'node:crypto';
import type { Db } from '../storage/db.js';
import { MediaDeskError, nowIso } from '../infra/errors.js';
import type { ReferenceItem } from '../radar/service.js';
import type { DiscoverRadarService } from '../radar/discover-service.js';

export interface TopicCollection {
  id: string;
  name: string;
  description: string;
  sortOrder: number;
  itemCount: number;
  createdAt: string;
}

export type TopicAnalysisFilter = 'all' | 'both' | 'comments' | 'breakdown' | 'pending';

export interface TopicFilter {
  collectionId?: string;
  analysis?: TopicAnalysisFilter;
  keyword?: string;
}

interface CollectionRow {
  id: string;
  name: string;
  description: string;
  sort_order: number;
  created_at: string;
  item_count?: number;
}

export class TopicsService {
  constructor(
    private readonly db: Db,
    private readonly radar: DiscoverRadarService,
  ) {}

  listCollections(): TopicCollection[] {
    return this.db
      .prepare(
        `SELECT topic_collections.*, COUNT(topic_collection_items.reference_id) AS item_count
         FROM topic_collections
         LEFT JOIN topic_collection_items ON topic_collection_items.collection_id = topic_collections.id
         GROUP BY topic_collections.id ORDER BY sort_order ASC, created_at ASC`,
      )
      .all<CollectionRow>()
      .map((row) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        sortOrder: row.sort_order,
        itemCount: row.item_count ?? 0,
        createdAt: row.created_at,
      }));
  }

  createCollection(name: string, description = ''): TopicCollection {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '分组名称不能为空。');
    }
    const id = randomUUID();
    this.db
      .prepare(
        'INSERT INTO topic_collections (id, name, description, sort_order, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(id, trimmed, description.trim(), this.listCollections().length, nowIso());
    return this.listCollections().find((collection) => collection.id === id) as TopicCollection;
  }

  updateCollection(id: string, patch: { name?: string; description?: string }): TopicCollection {
    const current = this.listCollections().find((collection) => collection.id === id);
    if (current === undefined) {
      throw new MediaDeskError('ERR_NOT_FOUND', `选题分组不存在：${id}`);
    }
    this.db
      .prepare('UPDATE topic_collections SET name = ?, description = ? WHERE id = ?')
      .run(patch.name?.trim() || current.name, patch.description ?? current.description, id);
    return this.listCollections().find((collection) => collection.id === id) as TopicCollection;
  }

  deleteCollection(id: string): void {
    this.db.prepare('DELETE FROM topic_collections WHERE id = ?').run(id);
  }

  listTopics(filter: TopicFilter = {}): Array<ReferenceItem & { collectionIds: string[] }> {
    let rows = this.radar.listMaterials({ limit: 500 });
    if (filter.keyword !== undefined && filter.keyword.trim().length > 0) {
      const keyword = filter.keyword.trim().toLowerCase();
      rows = rows.filter((row) => `${row.title} ${row.author}`.toLowerCase().includes(keyword));
    }
    const analysis = filter.analysis ?? 'all';
    rows = rows.filter((row) => {
      const hasComments = row.commentAnalysis !== null;
      const hasBreakdown = row.deepBreakdown !== null;
      if (analysis === 'both') return hasComments && hasBreakdown;
      if (analysis === 'comments') return hasComments;
      if (analysis === 'breakdown') return hasBreakdown;
      if (analysis === 'pending') return !hasComments || !hasBreakdown;
      return true;
    });
    const membership = this.collectionMembership();
    if (filter.collectionId !== undefined) {
      rows = rows.filter((row) =>
        (membership.get(row.id) ?? []).includes(filter.collectionId as string),
      );
    }
    return rows.map((row) => ({ ...row, collectionIds: membership.get(row.id) ?? [] }));
  }

  private collectionMembership(): Map<string, string[]> {
    const rows = this.db
      .prepare('SELECT collection_id, reference_id FROM topic_collection_items')
      .all<{ collection_id: string; reference_id: string }>();
    const map = new Map<string, string[]>();
    for (const row of rows) {
      map.set(row.reference_id, [...(map.get(row.reference_id) ?? []), row.collection_id]);
    }
    return map;
  }

  assignToCollection(refId: string, collectionId: string): void {
    this.radar.get(refId);
    this.db
      .prepare(
        'INSERT OR IGNORE INTO topic_collection_items (collection_id, reference_id, added_at) VALUES (?, ?, ?)',
      )
      .run(collectionId, refId, nowIso());
  }

  removeFromCollection(refId: string, collectionId: string): void {
    this.db
      .prepare('DELETE FROM topic_collection_items WHERE collection_id = ? AND reference_id = ?')
      .run(collectionId, refId);
  }
}
