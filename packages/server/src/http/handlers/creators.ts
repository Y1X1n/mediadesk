import { readFile } from 'node:fs/promises';
import { MediaDeskError } from '../../infra/errors.js';
import type { AppContext } from '../context.js';
import { asRecord, readOptionalNumber, readOptionalString, readString } from './util.js';
import type { LegacyHandler } from './settings.js';

export function createCreatorHandlers(ctx: AppContext): Map<string, LegacyHandler> {
  const handlers = new Map<string, LegacyHandler>();

  handlers.set('creators.list', async (payload) => {
    if (payload === undefined || payload === null) {
      return ctx.engine.creators.list();
    }
    const platform = readOptionalString(asRecord(payload), 'platform');
    return ctx.engine.creators.list(platform === undefined ? {} : { platform });
  });
  handlers.set('creators.detail', async (payload) => {
    const record = asRecord(payload);
    const metric = readOptionalString(record, 'metric');
    return ctx.engine.creators.getDetail(
      readString(record, 'id'),
      metric === 'likes' || metric === 'collects' || metric === 'comments' ? metric : 'views',
    );
  });
  handlers.set('creators.addFromUrl', async (payload) =>
    ctx.engine.benchmark.addFromUrl(readString(asRecord(payload), 'url')),
  );
  handlers.set('creators.addManual', async (payload) => {
    const record = asRecord(payload);
    const uid = readOptionalString(record, 'uid');
    const profileUrl = readOptionalString(record, 'profileUrl');
    const followers = readOptionalNumber(record, 'followers');
    return ctx.engine.creators.addManual({
      platform: readString(record, 'platform'),
      name: readString(record, 'name'),
      ...(uid === undefined ? {} : { uid }),
      ...(profileUrl === undefined ? {} : { profileUrl }),
      ...(followers === undefined ? {} : { followers: Math.round(followers) }),
    });
  });
  handlers.set('creators.update', async (payload) => {
    const record = asRecord(payload);
    const patch = asRecord(record['patch']);
    return ctx.engine.creators.update(readString(record, 'id'), {
      ...(readOptionalString(patch, 'name') === undefined ? {} : { name: patch['name'] as string }),
      ...(readOptionalString(patch, 'bio') === undefined ? {} : { bio: patch['bio'] as string }),
      ...(readOptionalString(patch, 'ipLocation') === undefined
        ? {}
        : { ipLocation: patch['ipLocation'] as string }),
      ...(readOptionalNumber(patch, 'followers') === undefined
        ? {}
        : { followers: Math.round(readOptionalNumber(patch, 'followers') ?? 0) }),
    });
  });
  handlers.set('creators.delete', async (payload) => {
    ctx.engine.creators.delete(readString(asRecord(payload), 'id'));
    return { deleted: true };
  });
  handlers.set('creators.syncWorks', async (payload) =>
    ctx.engine.creators.syncWorks(readString(asRecord(payload), 'id')),
  );
  handlers.set('creators.importWorksCsvPaths', async (payload) => {
    const record = asRecord(payload);
    const paths = record['paths'];
    if (!Array.isArray(paths) || typeof paths[0] !== 'string') {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '缺少作品 CSV 文件路径。');
    }
    return ctx.engine.creators.importWorksCsv(
      readString(record, 'id'),
      await readFile(paths[0], 'utf8'),
    );
  });

  return handlers;
}

export function createBreakdownHandlers(ctx: AppContext): Map<string, LegacyHandler> {
  const handlers = new Map<string, LegacyHandler>();

  handlers.set('breakdown.list', async () => ctx.engine.deepReport.listReports());
  handlers.set('breakdown.get', async (payload) =>
    ctx.engine.deepReport.getReport(readString(asRecord(payload), 'referenceId')),
  );
  handlers.set('breakdown.runText', async (payload) => {
    const record = asRecord(payload);
    const title = readOptionalString(record, 'title');
    const accountId = readOptionalString(record, 'accountId');
    return ctx.engine.deepReport.runDeepBreakdown({
      text: readString(record, 'text'),
      ...(title === undefined ? {} : { title }),
      ...(accountId === undefined ? {} : { accountId }),
    });
  });
  handlers.set('breakdown.runInput', async (payload) => {
    const resolved = await ctx.engine.resolver.resolve(readString(asRecord(payload), 'rawInput'), {
      extractTranscript: true,
    });
    if (resolved.transcript === null) {
      throw new MediaDeskError(
        'ERR_INVALID_ARGUMENT',
        `${resolved.missingHints.join('；') || '该链接没有可用逐字稿'}。请先补录口播，或直接粘贴逐字稿。`,
      );
    }
    const reference = ctx.engine.radar.insertResolvedItem(resolved);
    return ctx.engine.deepReport.runDeepBreakdown({
      referenceId: reference.id,
      text: resolved.transcript,
    });
  });
  handlers.set('breakdown.rewrite', async (payload) => {
    const record = asRecord(payload);
    const accountId = readOptionalString(record, 'accountId');
    return ctx.engine.deepReport.rewriteForProduct(
      readString(record, 'referenceId'),
      readString(record, 'productContext'),
      accountId,
    );
  });
  handlers.set('breakdown.exportMd', async (payload) =>
    ctx.engine.deepReport.exportMarkdown(readString(asRecord(payload), 'referenceId')),
  );
  handlers.set('breakdown.sendToCopy', async (payload) =>
    ctx.engine.deepReport.sendToCopy(readString(asRecord(payload), 'referenceId')),
  );
  handlers.set('breakdown.comments', async (payload) => {
    const record = asRecord(payload);
    return ctx.engine.deepReport.analyzeComments(
      readString(record, 'referenceId'),
      readOptionalString(record, 'text'),
    );
  });

  return handlers;
}

export function createTopicHandlers(ctx: AppContext): Map<string, LegacyHandler> {
  const handlers = new Map<string, LegacyHandler>();

  handlers.set('topics.collections', async () => ctx.engine.topics.listCollections());
  handlers.set('topics.createCollection', async (payload) => {
    const record = asRecord(payload);
    return ctx.engine.topics.createCollection(
      readString(record, 'name'),
      readOptionalString(record, 'description') ?? '',
    );
  });
  handlers.set('topics.deleteCollection', async (payload) => {
    ctx.engine.topics.deleteCollection(readString(asRecord(payload), 'id'));
    return { deleted: true };
  });
  handlers.set('topics.list', async (payload) => {
    if (payload === undefined || payload === null) {
      return ctx.engine.topics.listTopics();
    }
    const record = asRecord(payload);
    const collectionId = readOptionalString(record, 'collectionId');
    const analysis = readOptionalString(record, 'analysis');
    const keyword = readOptionalString(record, 'keyword');
    if (
      analysis !== undefined &&
      analysis !== 'all' &&
      analysis !== 'both' &&
      analysis !== 'comments' &&
      analysis !== 'breakdown' &&
      analysis !== 'pending'
    ) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知双维筛选：${analysis}`);
    }
    return ctx.engine.topics.listTopics({
      ...(collectionId === undefined ? {} : { collectionId }),
      ...(analysis === undefined
        ? {}
        : { analysis: analysis as 'all' | 'both' | 'comments' | 'breakdown' | 'pending' }),
      ...(keyword === undefined ? {} : { keyword }),
    });
  });
  handlers.set('topics.assign', async (payload) => {
    const record = asRecord(payload);
    ctx.engine.topics.assignToCollection(
      readString(record, 'referenceId'),
      readString(record, 'collectionId'),
    );
    return { assigned: true };
  });
  handlers.set('topics.remove', async (payload) => {
    const record = asRecord(payload);
    ctx.engine.topics.removeFromCollection(
      readString(record, 'referenceId'),
      readString(record, 'collectionId'),
    );
    return { removed: true };
  });

  return handlers;
}
