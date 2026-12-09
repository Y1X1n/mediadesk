import { dialog } from 'electron';
import { MediaDeskError, WECHAT_THEMES, type PublishMetrics } from '@mediadesk/engine';
import { IPC } from '../../shared/types.js';
import type { IpcContext } from './context.js';
import {
  asRecord,
  handle,
  readOptionalNullableString,
  readOptionalNumber,
  readOptionalString,
  readString,
} from './util.js';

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

export function registerPublishIpc(ctx: IpcContext): void {
  handle(IPC.publishThemes, async () =>
    WECHAT_THEMES.map((theme) => ({ id: theme.id, label: theme.label })),
  );

  handle(IPC.publishWechatInfo, async () => ctx.getEngine().wechatInfo());

  handle(IPC.publishSaveWechatConfig, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().saveWechatConfig({
      appId: readString(record, 'appId'),
      appSecret: readString(record, 'appSecret'),
    });
  });

  handle(IPC.publishRender, async (payload) => {
    const record = asRecord(payload);
    const title = readOptionalString(record, 'title');
    const digest = readOptionalString(record, 'digest');
    const markdown = readOptionalString(record, 'markdown');
    return ctx.getEngine().renderWechat({
      projectId: readString(record, 'projectId'),
      themeId: readTheme(record),
      ...(title === undefined ? {} : { title }),
      ...(digest === undefined ? {} : { digest }),
      ...(markdown === undefined ? {} : { markdown }),
    });
  });

  handle(IPC.publishSuggestTitles, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().suggestWechatTitles(readString(record, 'projectId'));
  });

  handle(IPC.publishExportHtml, async (payload) => {
    const record = asRecord(payload);
    const title = readOptionalString(record, 'title');
    const digest = readOptionalString(record, 'digest');
    return ctx.getEngine().exportWechatHtml({
      projectId: readString(record, 'projectId'),
      themeId: readTheme(record),
      ...(title === undefined ? {} : { title }),
      ...(digest === undefined ? {} : { digest }),
    });
  });

  handle(IPC.publishPushDraft, async (payload) => {
    const record = asRecord(payload);
    const title = readOptionalString(record, 'title');
    const digest = readOptionalString(record, 'digest');
    const coverAssetId = readOptionalString(record, 'coverAssetId');
    return ctx.getEngine().pushWechatDraft({
      projectId: readString(record, 'projectId'),
      themeId: readTheme(record),
      ...(title === undefined ? {} : { title }),
      ...(digest === undefined ? {} : { digest }),
      ...(coverAssetId === undefined ? {} : { coverAssetId }),
    });
  });

  handle(IPC.publishPlatforms, async () => ctx.getEngine().listPlatforms());

  handle(IPC.publishPrepareVideo, async (payload) => {
    const record = asRecord(payload);
    const projectId = readString(record, 'projectId');
    const win = ctx.getWindow();
    const options = {
      title: '导入待发布视频',
      properties: ['openFile' as const],
      filters: [{ name: '视频', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v'] }],
    };
    const result =
      win === undefined
        ? await dialog.showOpenDialog(options)
        : await dialog.showOpenDialog(win, options);
    const path = result.filePaths[0];
    if (result.canceled || path === undefined) {
      return null;
    }
    return ctx.getEngine().preparePublishVideo(projectId, path);
  });

  handle(IPC.publishExportPlatform, async (payload) => {
    const record = asRecord(payload);
    return ctx
      .getEngine()
      .exportPlatformPack(readString(record, 'projectId'), readString(record, 'platform'));
  });

  handle(IPC.publishRecords, async (payload) => {
    if (payload === undefined || payload === null) {
      return ctx.getEngine().listPublishRecords();
    }
    const record = asRecord(payload);
    return ctx.getEngine().listPublishRecords(readOptionalString(record, 'projectId'));
  });

  handle(IPC.publishCreateRecord, async (payload) => {
    const record = asRecord(payload);
    const publishedUrl = readOptionalNullableString(record, 'publishedUrl');
    const publishedAt = readOptionalNullableString(record, 'publishedAt');
    const status = readOptionalString(record, 'status');
    const reviewNotes = readOptionalString(record, 'reviewNotes');
    return ctx.getEngine().createPublishRecord({
      projectId: readString(record, 'projectId'),
      platform: readString(record, 'platform'),
      ...(status === undefined ? {} : { status }),
      ...(publishedUrl === undefined ? {} : { publishedUrl }),
      ...(publishedAt === undefined ? {} : { publishedAt }),
      ...(parseMetrics(record['metrics']) === undefined
        ? {}
        : { metrics: parseMetrics(record['metrics']) }),
      ...(reviewNotes === undefined ? {} : { reviewNotes }),
    });
  });

  handle(IPC.publishUpdateRecord, async (payload) => {
    const record = asRecord(payload);
    const status = readOptionalString(record, 'status');
    const publishedUrl = readOptionalNullableString(record, 'publishedUrl');
    const publishedAt = readOptionalNullableString(record, 'publishedAt');
    const reviewNotes = readOptionalString(record, 'reviewNotes');
    const metrics = parseMetrics(record['metrics']);
    return ctx.getEngine().updatePublishRecord(readString(record, 'id'), {
      ...(status === undefined ? {} : { status }),
      ...(publishedUrl === undefined ? {} : { publishedUrl }),
      ...(publishedAt === undefined ? {} : { publishedAt }),
      ...(metrics === undefined ? {} : { metrics }),
      ...(reviewNotes === undefined ? {} : { reviewNotes }),
    });
  });

  handle(IPC.publishAnalyze, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().analyzePublishReview(readString(record, 'recordId'));
  });

  handle(IPC.publishConfirm, async (payload) => {
    const record = asRecord(payload);
    const rules = record['rules'];
    if (!Array.isArray(rules) || rules.some((rule) => typeof rule !== 'string')) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '待写入规则必须是字符串数组。');
    }
    return ctx.getEngine().confirmPublishReview(
      readString(record, 'recordId'),
      rules.map((rule) => String(rule)),
    );
  });
}
