import { dialog } from 'electron';
import { readFile } from 'node:fs/promises';
import { IPC } from '../../shared/types.js';
import type { IpcContext } from './context.js';
import {
  asRecord,
  handle,
  readBoolean,
  readOptionalNumber,
  readOptionalString,
  readString,
} from './util.js';

export function registerNewsCreatorsIpc(ctx: IpcContext): void {
  handle(IPC.newsFeeds, async () => {
    ctx.getEngine().news.ensureDefaultFeeds();
    return ctx.getEngine().news.listFeeds();
  });

  handle(IPC.newsUpsertFeed, async (payload) => {
    const record = asRecord(payload);
    const id = readOptionalString(record, 'id');
    const category = readOptionalString(record, 'category');
    const enabled = readBoolean(record, 'enabled');
    return ctx.getEngine().news.upsertFeed({
      name: readString(record, 'name'),
      url: readString(record, 'url'),
      ...(id === undefined ? {} : { id }),
      ...(category === undefined ? {} : { category }),
      ...(enabled === undefined ? {} : { enabled }),
    });
  });

  handle(IPC.newsDeleteFeed, async (payload) => {
    const record = asRecord(payload);
    ctx.getEngine().news.deleteFeed(readString(record, 'id'));
    return { deleted: true };
  });

  handle(IPC.newsRefresh, async (payload) => {
    if (payload === undefined || payload === null) {
      return ctx.getEngine().news.refreshFeeds();
    }
    const record = asRecord(payload);
    const ids = record['feedIds'];
    return ctx
      .getEngine()
      .news.refreshFeeds(
        Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : undefined,
      );
  });

  handle(IPC.newsItems, async (payload) => {
    if (payload === undefined || payload === null) {
      return ctx.getEngine().news.listItems();
    }
    const record = asRecord(payload);
    const category = readOptionalString(record, 'category');
    const keyword = readOptionalString(record, 'keyword');
    const bookmarkedOnly = readBoolean(record, 'bookmarkedOnly');
    return ctx.getEngine().news.listItems({
      ...(category === undefined ? {} : { category }),
      ...(keyword === undefined ? {} : { keyword }),
      ...(bookmarkedOnly === undefined ? {} : { bookmarkedOnly }),
    });
  });

  handle(IPC.newsSearchHot, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().news.searchHotNews(readString(record, 'query'));
  });

  handle(IPC.newsToggleBookmark, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().news.toggleBookmark(readString(record, 'id'));
  });

  handle(IPC.newsSendToTopic, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().news.sendToTopic(readString(record, 'id'));
  });

  handle(IPC.newsSendToShortCopy, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().news.sendToShortCopy(readString(record, 'id'));
  });

  handle(IPC.creatorsList, async (payload) => {
    if (payload === undefined || payload === null) {
      return ctx.getEngine().creators.list();
    }
    const record = asRecord(payload);
    const platform = readOptionalString(record, 'platform');
    return ctx.getEngine().creators.list(platform === undefined ? {} : { platform });
  });

  handle(IPC.creatorsDetail, async (payload) => {
    const record = asRecord(payload);
    const metric = readOptionalString(record, 'metric');
    const allowed = metric === 'likes' || metric === 'collects' || metric === 'comments';
    return ctx.getEngine().creators.getDetail(readString(record, 'id'), allowed ? metric : 'views');
  });

  handle(IPC.creatorsAddFromUrl, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().creators.addFromUrl(readString(record, 'url'));
  });

  handle(IPC.creatorsAddManual, async (payload) => {
    const record = asRecord(payload);
    const uid = readOptionalString(record, 'uid');
    const profileUrl = readOptionalString(record, 'profileUrl');
    return ctx.getEngine().creators.addManual({
      platform: readString(record, 'platform'),
      name: readString(record, 'name'),
      ...(uid === undefined ? {} : { uid }),
      ...(profileUrl === undefined ? {} : { profileUrl }),
      ...(readOptionalNumber(record, 'followers') === undefined
        ? {}
        : { followers: Math.round(readOptionalNumber(record, 'followers') ?? 0) }),
    });
  });

  handle(IPC.creatorsDelete, async (payload) => {
    const record = asRecord(payload);
    ctx.getEngine().creators.delete(readString(record, 'id'));
    return { deleted: true };
  });

  handle(IPC.creatorsSyncWorks, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().creators.syncWorks(readString(record, 'id'));
  });

  handle(IPC.creatorsImportWorks, async (payload) => {
    const record = asRecord(payload);
    const creatorId = readString(record, 'id');
    const win = ctx.getWindow();
    const options = {
      title: '导入对标博主作品 CSV',
      properties: ['openFile' as const],
      filters: [{ name: 'CSV 文件', extensions: ['csv'] }],
    };
    const result =
      win === undefined
        ? await dialog.showOpenDialog(options)
        : await dialog.showOpenDialog(win, options);
    const path = result.filePaths[0];
    if (result.canceled || path === undefined) {
      return null;
    }
    const text = await readFile(path, 'utf8');
    return ctx.getEngine().creators.importWorksCsv(creatorId, text);
  });
}
