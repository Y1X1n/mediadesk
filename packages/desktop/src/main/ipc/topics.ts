import { IPC } from '../../shared/types.js';
import type { IpcContext } from './context.js';
import { asRecord, handle, readOptionalString, readString } from './util.js';

export function registerTopicsIpc(ctx: IpcContext): void {
  handle(IPC.topicsCollections, async () => ctx.getEngine().topics.listCollections());

  handle(IPC.topicsCreateCollection, async (payload) => {
    const record = asRecord(payload);
    const description = readOptionalString(record, 'description');
    return ctx.getEngine().topics.createCollection(readString(record, 'name'), description ?? '');
  });

  handle(IPC.topicsDeleteCollection, async (payload) => {
    const record = asRecord(payload);
    ctx.getEngine().topics.deleteCollection(readString(record, 'id'));
    return { deleted: true };
  });

  handle(IPC.topicsList, async (payload) => {
    if (payload === undefined || payload === null) {
      return ctx.getEngine().topics.listTopics();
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
      throw new Error(`未知双维筛选：${analysis}`);
    }
    return ctx.getEngine().topics.listTopics({
      ...(collectionId === undefined ? {} : { collectionId }),
      ...(analysis === undefined ? {} : { analysis }),
      ...(keyword === undefined ? {} : { keyword }),
    });
  });

  handle(IPC.topicsAssign, async (payload) => {
    const record = asRecord(payload);
    ctx
      .getEngine()
      .topics.assignToCollection(
        readString(record, 'referenceId'),
        readString(record, 'collectionId'),
      );
    return { assigned: true };
  });

  handle(IPC.topicsRemove, async (payload) => {
    const record = asRecord(payload);
    ctx
      .getEngine()
      .topics.removeFromCollection(
        readString(record, 'referenceId'),
        readString(record, 'collectionId'),
      );
    return { removed: true };
  });
}
