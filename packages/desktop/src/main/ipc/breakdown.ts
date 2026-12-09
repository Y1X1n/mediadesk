import { dialog } from 'electron';
import { writeFile } from 'node:fs/promises';
import { IPC } from '../../shared/types.js';
import type { IpcContext } from './context.js';
import { asRecord, handle, readOptionalString, readString } from './util.js';

export function registerBreakdownIpc(ctx: IpcContext): void {
  handle(IPC.breakdownList, async () => ctx.getEngine().deepReport.listReports());

  handle(IPC.breakdownGet, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().deepReport.getReport(readString(record, 'referenceId'));
  });

  handle(IPC.breakdownRunText, async (payload) => {
    const record = asRecord(payload);
    const title = readOptionalString(record, 'title');
    const accountId = readOptionalString(record, 'accountId');
    return ctx.getEngine().deepReport.runDeepBreakdown({
      text: readString(record, 'text'),
      ...(title === undefined ? {} : { title }),
      ...(accountId === undefined ? {} : { accountId }),
    });
  });

  handle(IPC.breakdownRunInput, async (payload) => {
    const record = asRecord(payload);
    const resolved = await ctx.getEngine().resolver.resolve(readString(record, 'rawInput'), {
      extractTranscript: true,
    });
    if (resolved.transcript === null) {
      throw new Error(
        `${resolved.missingHints.join('；') || '该链接没有可用逐字稿'}。请先在超爆选题补录口播，或直接粘贴逐字稿。`,
      );
    }
    const reference = ctx.getEngine().radar.insertResolvedItem(resolved);
    return ctx.getEngine().deepReport.runDeepBreakdown({
      referenceId: reference.id,
      text: resolved.transcript,
    });
  });

  handle(IPC.breakdownRewrite, async (payload) => {
    const record = asRecord(payload);
    const accountId = readOptionalString(record, 'accountId');
    return ctx
      .getEngine()
      .deepReport.rewriteForProduct(
        readString(record, 'referenceId'),
        readString(record, 'productContext'),
        accountId,
      );
  });

  handle(IPC.breakdownExportMd, async (payload) => {
    const record = asRecord(payload);
    const exported = ctx.getEngine().deepReport.exportMarkdown(readString(record, 'referenceId'));
    const win = ctx.getWindow();
    const options = {
      title: '导出深度拆解 Markdown',
      defaultPath: `${exported.title.slice(0, 40)}.md`,
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    };
    const result =
      win === undefined
        ? await dialog.showSaveDialog(options)
        : await dialog.showSaveDialog(win, options);
    if (!result.canceled && result.filePath !== undefined) {
      await writeFile(result.filePath, exported.markdown, 'utf8');
    }
    return exported;
  });

  handle(IPC.breakdownSendCopy, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().deepReport.sendToCopy(readString(record, 'referenceId'));
  });

  handle(IPC.breakdownComments, async (payload) => {
    const record = asRecord(payload);
    const text = readOptionalString(record, 'text');
    return ctx.getEngine().deepReport.analyzeComments(readString(record, 'referenceId'), text);
  });
}
