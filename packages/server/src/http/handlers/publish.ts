import { MediaDeskError, WECHAT_THEMES, type PublishMetrics } from '../../index.js';
import type { AppContext } from '../context.js';
import {
  asRecord,
  readOptionalNullableString,
  readOptionalNumber,
  readOptionalString,
  readString,
} from './util.js';
import type { LegacyHandler } from './settings.js';

const THEME_IDS = new Set<string>(WECHAT_THEMES.map((theme) => theme.id));

function parseMetrics(raw: unknown): PublishMetrics | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  const record = asRecord(raw);
  const metrics: PublishMetrics = {};
  const views = readOptionalNumber(record, 'views');
  const likes = readOptionalNumber(record, 'likes');
  const favorites = readOptionalNumber(record, 'favorites');
  const comments = readOptionalNumber(record, 'comments');
  const shares = readOptionalNumber(record, 'shares');
  const followersGained = readOptionalNumber(record, 'followersGained');
  if (views !== undefined) metrics.views = Math.round(views);
  if (likes !== undefined) metrics.likes = Math.round(likes);
  if (favorites !== undefined) metrics.favorites = Math.round(favorites);
  if (comments !== undefined) metrics.comments = Math.round(comments);
  if (shares !== undefined) metrics.shares = Math.round(shares);
  if (followersGained !== undefined) metrics.followersGained = Math.round(followersGained);
  return metrics;
}

function readTheme(record: Record<string, unknown>): string {
  const themeId = readString(record, 'themeId');
  if (!THEME_IDS.has(themeId)) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知公众号主题：${themeId}`);
  }
  return themeId;
}

export function createPublishHandlers(ctx: AppContext): Map<string, LegacyHandler> {
  const handlers = new Map<string, LegacyHandler>();

  handlers.set('publish.themes', async () =>
    WECHAT_THEMES.map((theme) => ({ id: theme.id, label: theme.label })),
  );
  handlers.set('publish.wechatInfo', async () => ctx.engine.wechatInfo());
  handlers.set('publish.saveWechatConfig', async (payload) => {
    const record = asRecord(payload);
    return ctx.engine.saveWechatConfig({
      appId: readString(record, 'appId'),
      appSecret: readString(record, 'appSecret'),
    });
  });
  handlers.set('publish.render', async (payload) => {
    const record = asRecord(payload);
    const title = readOptionalString(record, 'title');
    const digest = readOptionalString(record, 'digest');
    const markdown = readOptionalString(record, 'markdown');
    return ctx.engine.renderWechat({
      projectId: readString(record, 'projectId'),
      themeId: readTheme(record),
      ...(title === undefined ? {} : { title }),
      ...(digest === undefined ? {} : { digest }),
      ...(markdown === undefined ? {} : { markdown }),
    });
  });
  handlers.set('publish.suggestTitles', async (payload) =>
    ctx.engine.suggestWechatTitles(readString(asRecord(payload), 'projectId')),
  );
  handlers.set('publish.exportHtml', async (payload) => {
    const record = asRecord(payload);
    const title = readOptionalString(record, 'title');
    const digest = readOptionalString(record, 'digest');
    return ctx.engine.exportWechatHtml({
      projectId: readString(record, 'projectId'),
      themeId: readTheme(record),
      ...(title === undefined ? {} : { title }),
      ...(digest === undefined ? {} : { digest }),
    });
  });
  handlers.set('publish.pushDraft', async (payload) => {
    const record = asRecord(payload);
    const title = readOptionalString(record, 'title');
    const digest = readOptionalString(record, 'digest');
    const coverAssetId = readOptionalString(record, 'coverAssetId');
    return ctx.engine.pushWechatDraft({
      projectId: readString(record, 'projectId'),
      themeId: readTheme(record),
      ...(title === undefined ? {} : { title }),
      ...(digest === undefined ? {} : { digest }),
      ...(coverAssetId === undefined ? {} : { coverAssetId }),
    });
  });
  handlers.set('publish.platforms', async () => ctx.engine.listPlatforms());
  handlers.set('publish.prepareVideoPaths', async (payload) => {
    const record = asRecord(payload);
    return ctx.engine.preparePublishVideo(
      readString(record, 'projectId'),
      readString(record, 'path'),
    );
  });
  handlers.set('publish.exportPlatform', async (payload) => {
    const record = asRecord(payload);
    return ctx.engine.exportPlatformPack(
      readString(record, 'projectId'),
      readString(record, 'platform'),
    );
  });
  handlers.set('publish.records', async (payload) => {
    if (payload === undefined || payload === null) {
      return ctx.engine.listPublishRecords();
    }
    return ctx.engine.listPublishRecords(readOptionalString(asRecord(payload), 'projectId'));
  });
  handlers.set('publish.createRecord', async (payload) => {
    const record = asRecord(payload);
    const publishedUrl = readOptionalNullableString(record, 'publishedUrl');
    const publishedAt = readOptionalNullableString(record, 'publishedAt');
    const status = readOptionalString(record, 'status');
    const reviewNotes = readOptionalString(record, 'reviewNotes');
    const metrics = parseMetrics(record['metrics']);
    return ctx.engine.createPublishRecord({
      projectId: readString(record, 'projectId'),
      platform: readString(record, 'platform'),
      ...(status === undefined ? {} : { status }),
      ...(publishedUrl === undefined ? {} : { publishedUrl }),
      ...(publishedAt === undefined ? {} : { publishedAt }),
      ...(metrics === undefined ? {} : { metrics }),
      ...(reviewNotes === undefined ? {} : { reviewNotes }),
    });
  });
  handlers.set('publish.updateRecord', async (payload) => {
    const record = asRecord(payload);
    const status = readOptionalString(record, 'status');
    const publishedUrl = readOptionalNullableString(record, 'publishedUrl');
    const publishedAt = readOptionalNullableString(record, 'publishedAt');
    const reviewNotes = readOptionalString(record, 'reviewNotes');
    const metrics = parseMetrics(record['metrics']);
    return ctx.engine.updatePublishRecord(readString(record, 'id'), {
      ...(status === undefined ? {} : { status }),
      ...(publishedUrl === undefined ? {} : { publishedUrl }),
      ...(publishedAt === undefined ? {} : { publishedAt }),
      ...(metrics === undefined ? {} : { metrics }),
      ...(reviewNotes === undefined ? {} : { reviewNotes }),
    });
  });
  handlers.set('publish.analyze', async (payload) =>
    ctx.engine.analyzePublishReview(readString(asRecord(payload), 'recordId')),
  );
  handlers.set('publish.confirm', async (payload) => {
    const record = asRecord(payload);
    const rules = record['rules'];
    if (!Array.isArray(rules) || rules.some((rule) => typeof rule !== 'string')) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '待写入规则必须是字符串数组。');
    }
    return ctx.engine.confirmPublishReview(
      readString(record, 'recordId'),
      rules.map((rule) => String(rule)),
    );
  });

  return handlers;
}
