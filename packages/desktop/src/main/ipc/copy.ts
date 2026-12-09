import { IPC } from '../../shared/types.js';
import type { IpcContext } from './context.js';
import { asRecord, handle, readBoolean, readOptionalString, readString } from './util.js';

export function registerCopyIpc(ctx: IpcContext): void {
  handle(IPC.copyState, async (payload) =>
    ctx.getEngine().viral.getState(readString(asRecord(payload), 'projectId')),
  );

  handle(IPC.copyScan, async (payload) => {
    const record = asRecord(payload);
    const text = readOptionalString(record, 'text');
    const useAi = readBoolean(record, 'useAi') === true;
    return ctx.getEngine().compliance.scanCompliance(readString(record, 'projectId'), text, useAi);
  });

  handle(IPC.copyApplyFixes, async (payload) => {
    const record = asRecord(payload);
    const fixIds = record['fixIds'];
    if (!Array.isArray(fixIds) || fixIds.some((id) => typeof id !== 'string')) {
      throw new Error('fixIds 必须是字符串数组。');
    }
    return ctx
      .getEngine()
      .compliance.applyFixes(
        readString(record, 'projectId'),
        readString(record, 'content'),
        fixIds,
      );
  });

  handle(IPC.copyScore, async (payload) =>
    ctx.getEngine().viral.scoreViral(readString(asRecord(payload), 'projectId')),
  );

  handle(IPC.copyOptimize, async (payload) =>
    ctx.getEngine().viral.optimizeByScore(readString(asRecord(payload), 'projectId')),
  );

  handle(IPC.copySetStep, async (payload) => {
    const record = asRecord(payload);
    return ctx
      .getEngine()
      .viral.setCopyStep(readString(record, 'projectId'), readString(record, 'step'));
  });
}
