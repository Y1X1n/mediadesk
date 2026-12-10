import { MediaDeskError, type DiscoverColumnKey, type ResolvedContentItem } from '../../index.js';
import type { AppContext } from '../context.js';
import {
  asRecord,
  readBoolean,
  readOptionalNumber,
  readOptionalString,
  readString,
} from './util.js';
import type { LegacyHandler } from './settings.js';

const COLUMNS = new Set([
  'douyin',
  'xiaohongshu',
  'github',
  'youtube',
  'checklist',
  'aigc',
  'zhishi',
  'lowfan',
]);

function filterOf(raw: unknown): Record<string, unknown> {
  if (raw === undefined || raw === null) {
    return {};
  }
  const record = asRecord(raw);
  const column = readOptionalString(record, 'column');
  const sort = readOptionalString(record, 'sort');
  const keyword = readOptionalString(record, 'keyword');
  const status = readOptionalString(record, 'status');
  const starredOnly = readBoolean(record, 'starredOnly');
  const lowFansOnly = readBoolean(record, 'lowFansOnly');
  return {
    ...(column === undefined ? {} : { column: column as DiscoverColumnKey }),
    ...(keyword === undefined ? {} : { keyword }),
    ...(status === undefined ? {} : { status }),
    ...(starredOnly === undefined ? {} : { starredOnly }),
    ...(lowFansOnly === undefined ? {} : { lowFansOnly }),
    ...(sort === 'likes' || sort === 'collects' || sort === 'fans' ? { sort } : {}),
  };
}

function resolveItemOf(raw: unknown): ResolvedContentItem {
  const record = asRecord(raw);
  const metrics = asRecord(record['metrics']);
  return {
    platform: readString(record, 'platform') as ResolvedContentItem['platform'],
    kind: 'item',
    canonicalUrl:
      readOptionalString(record, 'canonicalUrl') ?? `manual://${readString(record, 'platform')}`,
    itemId: readOptionalString(record, 'itemId') ?? null,
    title: readString(record, 'title'),
    author: readOptionalString(record, 'author') ?? '',
    authorId: readOptionalString(record, 'authorId') ?? null,
    authorAvatar: readOptionalString(record, 'authorAvatar') ?? null,
    coverUrl: readOptionalString(record, 'coverUrl') ?? null,
    durationSec: readOptionalNumber(record, 'durationSec') ?? null,
    metrics: {
      views: readOptionalNumber(metrics, 'views') ?? null,
      likes: readOptionalNumber(metrics, 'likes') ?? null,
      collects: readOptionalNumber(metrics, 'collects') ?? null,
      comments: readOptionalNumber(metrics, 'comments') ?? null,
      shares: readOptionalNumber(metrics, 'shares') ?? null,
      fans: readOptionalNumber(metrics, 'fans') ?? null,
    },
    description: readOptionalString(record, 'description') ?? '',
    transcript: readOptionalString(record, 'transcript') ?? null,
    transcriptSource: null,
    audioUrl: readOptionalString(record, 'audioUrl') ?? null,
    status: record['status'] === 'partial' ? 'partial' : 'ok',
    missingHints: [],
    sourceLayer: readOptionalString(record, 'sourceLayer') ?? 'manual',
  };
}

export function createResearchHandlers(ctx: AppContext): Map<string, LegacyHandler> {
  const handlers = new Map<string, LegacyHandler>();

  handlers.set('resolver.parse', async (payload) =>
    ctx.engine.resolver.parseShareText(readString(asRecord(payload), 'rawInput')),
  );
  handlers.set('resolver.resolve', async (payload) => {
    const record = asRecord(payload);
    return ctx.engine.resolver.resolve(readString(record, 'rawInput'), {
      extractTranscript: record['extractTranscript'] === true,
    });
  });
  handlers.set('resolver.creator', async (payload) =>
    ctx.engine.resolver.resolveCreator(readString(asRecord(payload), 'rawInput')),
  );

  handlers.set('discover.columns', async () => ctx.engine.listDiscoverColumns());
  handlers.set('discover.list', async (payload) =>
    ctx.engine.radar.listMaterials(
      filterOf(payload) as Parameters<AppContext['engine']['radar']['listMaterials']>[0],
    ),
  );
  handlers.set('discover.sync', async (payload) => {
    const record = asRecord(payload);
    const column = readString(record, 'column');
    if (!COLUMNS.has(column)) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知栏目：${column}`);
    }
    const query = readOptionalString(record, 'query');
    return ctx.engine.radar.syncColumn(column as DiscoverColumnKey, {
      ...(query === undefined ? {} : { query }),
    });
  });
  handlers.set('discover.setStatus', async (payload) => {
    const record = asRecord(payload);
    return ctx.engine.radar.setMaterialStatus(
      readString(record, 'id'),
      readString(record, 'status'),
    );
  });
  handlers.set('discover.importResolved', async (payload) =>
    ctx.engine.radar.insertResolvedItem(resolveItemOf(payload)),
  );
  handlers.set('discover.exportCsv', async (payload) => ({
    csv: ctx.engine.radar.exportMaterialsCsv(
      filterOf(payload) as Parameters<AppContext['engine']['radar']['exportMaterialsCsv']>[0],
    ),
  }));

  handlers.set('news.feeds', async () => {
    ctx.engine.news.ensureDefaultFeeds();
    return ctx.engine.news.listFeeds();
  });
  handlers.set('news.upsertFeed', async (payload) => {
    const record = asRecord(payload);
    const id = readOptionalString(record, 'id');
    const category = readOptionalString(record, 'category');
    const enabled = readBoolean(record, 'enabled');
    return ctx.engine.news.upsertFeed({
      name: readString(record, 'name'),
      url: readString(record, 'url'),
      ...(id === undefined ? {} : { id }),
      ...(category === undefined ? {} : { category }),
      ...(enabled === undefined ? {} : { enabled }),
    });
  });
  handlers.set('news.deleteFeed', async (payload) => {
    ctx.engine.news.deleteFeed(readString(asRecord(payload), 'id'));
    return { deleted: true };
  });
  handlers.set('news.refresh', async (payload) => {
    if (payload === undefined || payload === null) {
      return ctx.engine.news.refreshFeeds();
    }
    const ids = asRecord(payload)['feedIds'];
    return ctx.engine.news.refreshFeeds(
      Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : undefined,
    );
  });
  handlers.set('news.items', async (payload) => {
    if (payload === undefined || payload === null) {
      return ctx.engine.news.listItems();
    }
    const record = asRecord(payload);
    const category = readOptionalString(record, 'category');
    const keyword = readOptionalString(record, 'keyword');
    const bookmarkedOnly = readBoolean(record, 'bookmarkedOnly');
    return ctx.engine.news.listItems({
      ...(category === undefined ? {} : { category }),
      ...(keyword === undefined ? {} : { keyword }),
      ...(bookmarkedOnly === undefined ? {} : { bookmarkedOnly }),
    });
  });
  handlers.set('news.searchHot', async (payload) =>
    ctx.engine.news.searchHotNews(readString(asRecord(payload), 'query')),
  );
  handlers.set('news.toggleBookmark', async (payload) =>
    ctx.engine.news.toggleBookmark(readString(asRecord(payload), 'id')),
  );
  handlers.set('news.sendToTopic', async (payload) =>
    ctx.engine.news.sendToTopic(readString(asRecord(payload), 'id')),
  );
  handlers.set('news.sendToShortCopy', async (payload) =>
    ctx.engine.news.sendToShortCopy(readString(asRecord(payload), 'id')),
  );

  return handlers;
}
