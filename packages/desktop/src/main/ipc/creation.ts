import { dialog } from 'electron';
import { MediaDeskError } from '@mediadesk/engine';
import type { CreationEvent } from '@mediadesk/engine';
import { IPC, type ReferenceSourceDto, type RadarFilterDto } from '../../shared/types.js';
import type { IpcContext } from './context.js';
import { asRecord, handle, readBoolean, readOptionalString, readString } from './util.js';

const RADAR_SOURCES: readonly ReferenceSourceDto[] = [
  'manual',
  'csv',
  'json',
  'deepseek_search',
  'url_fetch',
];

function parseFilter(raw: unknown): RadarFilterDto {
  if (raw === undefined || raw === null) {
    return {};
  }
  const record = asRecord(raw);
  const filter: RadarFilterDto = {};
  const keyword = readOptionalString(record, 'keyword');
  if (keyword !== undefined) {
    filter.keyword = keyword;
  }
  const source = readOptionalString(record, 'source');
  if (source !== undefined) {
    if (!RADAR_SOURCES.includes(source as ReferenceSourceDto)) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知参考来源：${source}`);
    }
    filter.source = source as ReferenceSourceDto;
  }
  const starredOnly = readBoolean(record, 'starredOnly');
  if (starredOnly !== undefined) {
    filter.starredOnly = starredOnly;
  }
  const lowFansHighLikes = readBoolean(record, 'lowFansHighLikes');
  if (lowFansHighLikes !== undefined) {
    filter.lowFansHighLikes = lowFansHighLikes;
  }
  return filter;
}

function emitCreationEvent(ctx: IpcContext, event: CreationEvent): void {
  const win = ctx.getWindow();
  if (win !== undefined && !win.isDestroyed()) {
    win.webContents.send(IPC.creationEvent, event);
  }
}

export function registerCreationIpc(ctx: IpcContext): void {
  const variantControllers = new Map<string, AbortController>();

  handle(IPC.radarList, async (payload) => ctx.getEngine().radar.list(parseFilter(payload)));

  handle(IPC.radarGet, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().radar.get(readString(record, 'id'));
  });

  handle(IPC.radarImportCsv, async () => {
    const win = ctx.getWindow();
    const options = {
      title: '选择 CSV 参考数据文件',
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
    return ctx.getEngine().radar.importCsvFile(path);
  });

  handle(IPC.radarImportJson, async () => {
    const win = ctx.getWindow();
    const options = {
      title: '选择 JSON 参考数据文件',
      properties: ['openFile' as const],
      filters: [{ name: 'JSON 文件', extensions: ['json'] }],
    };
    const result =
      win === undefined
        ? await dialog.showOpenDialog(options)
        : await dialog.showOpenDialog(win, options);
    const path = result.filePaths[0];
    if (result.canceled || path === undefined) {
      return null;
    }
    return ctx.getEngine().radar.importJsonFile(path);
  });

  handle(IPC.radarImportUrl, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().radar.importUrl(readString(record, 'url'));
  });

  handle(IPC.radarImportText, async (payload) => {
    const record = asRecord(payload);
    const title = readOptionalString(record, 'title');
    const url = readOptionalString(record, 'url');
    return ctx.getEngine().radar.importText({
      text: readString(record, 'text'),
      ...(title === undefined ? {} : { title }),
      ...(url === undefined ? {} : { url }),
    });
  });

  handle(IPC.radarSearch, async (payload) => {
    const record = asRecord(payload);
    const query = readString(record, 'query');
    const countRaw = record['count'];
    const count = typeof countRaw === 'number' ? countRaw : 10;
    return ctx.getEngine().radar.search(query, count);
  });

  handle(IPC.radarImportSearch, async (payload) => {
    if (!Array.isArray(payload)) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '搜索入库结果必须是数组。');
    }
    const items = payload.map((raw) => {
      const record = asRecord(raw);
      return {
        title: readString(record, 'title'),
        url: readString(record, 'url'),
        snippet: readOptionalString(record, 'snippet') ?? '',
        summary: readOptionalString(record, 'summary') ?? '',
        siteName: readOptionalString(record, 'siteName') ?? null,
        date: readOptionalString(record, 'date') ?? null,
      };
    });
    return ctx.getEngine().radar.importSearchItems(items);
  });

  handle(IPC.radarToggleStar, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().radar.toggleStar(readString(record, 'id'));
  });

  handle(IPC.deconstructRun, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().deconstruct.deconstruct(readString(record, 'referenceId'));
  });

  handle(IPC.anglesExtract, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().deconstruct.extractAngles(readString(record, 'referenceId'));
  });

  handle(IPC.anglesList, async (payload) => {
    if (payload === undefined || payload === null) {
      return ctx.getEngine().deconstruct.listAngles();
    }
    const record = asRecord(payload);
    const referenceId = readOptionalString(record, 'referenceId');
    const accountId = readOptionalString(record, 'accountId');
    return ctx.getEngine().deconstruct.listAngles({
      ...(referenceId === undefined ? {} : { referenceId }),
      ...(accountId === undefined ? {} : { accountId }),
    });
  });

  handle(IPC.anglesCreate, async (payload) => {
    const record = asRecord(payload);
    const referenceId = readOptionalString(record, 'referenceId');
    const accountId = readOptionalString(record, 'accountId');
    return ctx.getEngine().deconstruct.createAngle({
      statement: readString(record, 'statement'),
      ...(referenceId === undefined ? {} : { referenceId }),
      ...(accountId === undefined ? {} : { accountId }),
      ...(readOptionalString(record, 'audience') === undefined
        ? {}
        : { audience: readString(record, 'audience') }),
      ...(readOptionalString(record, 'locatorText') === undefined
        ? {}
        : { locatorText: readString(record, 'locatorText') }),
      ...(readOptionalString(record, 'limitations') === undefined
        ? {}
        : { limitations: readString(record, 'limitations') }),
      ...(readOptionalString(record, 'notes') === undefined
        ? {}
        : { notes: readString(record, 'notes') }),
    });
  });

  handle(IPC.anglesUpdate, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().deconstruct.updateAngle(readString(record, 'id'), {
      ...(readOptionalString(record, 'statement') === undefined
        ? {}
        : { statement: readString(record, 'statement') }),
      ...(readOptionalString(record, 'audience') === undefined
        ? {}
        : { audience: readString(record, 'audience') }),
      ...(readOptionalString(record, 'locatorText') === undefined
        ? {}
        : { locatorText: readString(record, 'locatorText') }),
      ...(readOptionalString(record, 'limitations') === undefined
        ? {}
        : { limitations: readString(record, 'limitations') }),
      ...(readOptionalString(record, 'notes') === undefined
        ? {}
        : { notes: readString(record, 'notes') }),
    });
  });

  handle(IPC.anglesDelete, async (payload) => {
    const record = asRecord(payload);
    ctx.getEngine().deconstruct.deleteAngle(readString(record, 'id'));
    return { deleted: true };
  });

  handle(IPC.anglesCreateProject, async (payload) => {
    const record = asRecord(payload);
    const angle = ctx.getEngine().deconstruct.getAngle(readString(record, 'angleId'));
    const title = readOptionalString(record, 'title');
    return ctx.getEngine().projects.create({
      title: title ?? angle.statement.slice(0, 40),
      ...(angle.accountId === null ? {} : { accountId: angle.accountId }),
      ...(angle.referenceId === null ? {} : { sourceRefId: angle.referenceId }),
      sourceAngleId: angle.id,
    });
  });

  handle(IPC.writingVariants, async (payload) => {
    const record = asRecord(payload);
    const projectId = readString(record, 'projectId');
    const requestId = readString(record, 'requestId');
    const controller = new AbortController();
    variantControllers.set(requestId, controller);
    try {
      const versions = await ctx.getEngine().writing.generateVariants(
        { projectId, requestId },
        (event) => {
          emitCreationEvent(ctx, event);
        },
        controller.signal,
      );
      return { versions };
    } finally {
      variantControllers.delete(requestId);
    }
  });

  handle(IPC.writingAbort, async (payload) => {
    const record = asRecord(payload);
    const requestId = readString(record, 'requestId');
    const controller = variantControllers.get(requestId);
    if (controller === undefined) {
      return { aborted: false };
    }
    controller.abort();
    return { aborted: true };
  });

  handle(IPC.writingDeaiScan, async (payload) => {
    const record = asRecord(payload);
    const content = readOptionalString(record, 'content');
    return ctx.getEngine().writing.deaiScan(readString(record, 'projectId'), content);
  });

  handle(IPC.writingDeaiRewrite, async (payload) => {
    const record = asRecord(payload);
    const content = readOptionalString(record, 'content');
    return ctx.getEngine().writing.deaiRewrite(readString(record, 'projectId'), content);
  });

  handle(IPC.writingPrepDocs, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().writing.generatePrepDocs(readString(record, 'projectId'));
  });

  handle(IPC.writingPrepRead, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().writing.readPrepDocs(readString(record, 'projectId'));
  });
}
