import { MediaDeskError } from '../../infra/errors.js';
import type { CreationEvent, ReferenceSource } from '../../index.js';
import type { AppContext } from '../context.js';
import { asRecord, readBoolean, readOptionalString, readString } from './util.js';
import type { LegacyHandler } from './settings.js';

const RADAR_SOURCES: readonly ReferenceSource[] = [
  'manual',
  'csv',
  'json',
  'deepseek_search',
  'url_fetch',
];

const variantControllers = new Map<string, AbortController>();

export function abortVariant(requestId: string): boolean {
  const controller = variantControllers.get(requestId);
  if (controller === undefined) {
    return false;
  }
  controller.abort();
  return true;
}

export async function generateVariantsStream(
  ctx: AppContext,
  input: { projectId: string; requestId: string },
  emit: (event: CreationEvent) => void,
): Promise<{ versions: Awaited<ReturnType<AppContext['engine']['writing']['generateVariants']>> }> {
  const controller = new AbortController();
  variantControllers.set(input.requestId, controller);
  try {
    const versions = await ctx.engine.writing.generateVariants(input, emit, controller.signal);
    return { versions };
  } finally {
    variantControllers.delete(input.requestId);
  }
}

function parseFilter(raw: unknown): Record<string, unknown> {
  if (raw === undefined || raw === null) {
    return {};
  }
  const record = asRecord(raw);
  const keyword = readOptionalString(record, 'keyword');
  const source = readOptionalString(record, 'source');
  if (source !== undefined && !RADAR_SOURCES.includes(source as ReferenceSource)) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知参考来源：${source}`);
  }
  const starredOnly = readBoolean(record, 'starredOnly');
  const lowFansHighLikes = readBoolean(record, 'lowFansHighLikes');
  return {
    ...(keyword === undefined ? {} : { keyword }),
    ...(source === undefined ? {} : { source: source as ReferenceSource }),
    ...(starredOnly === undefined ? {} : { starredOnly }),
    ...(lowFansHighLikes === undefined ? {} : { lowFansHighLikes }),
  };
}

export function createCreationHandlers(ctx: AppContext): Map<string, LegacyHandler> {
  const handlers = new Map<string, LegacyHandler>();

  handlers.set('radar.list', async (payload) => ctx.engine.radar.list(parseFilter(payload)));
  handlers.set('radar.get', async (payload) =>
    ctx.engine.radar.get(readString(asRecord(payload), 'id')),
  );
  handlers.set('radar.importCsvPaths', async (payload) => {
    const paths = asRecord(payload)['paths'];
    if (!Array.isArray(paths) || typeof paths[0] !== 'string') {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '缺少 CSV 上传文件路径。');
    }
    return ctx.engine.radar.importCsvFile(paths[0]);
  });
  handlers.set('radar.importJsonPaths', async (payload) => {
    const paths = asRecord(payload)['paths'];
    if (!Array.isArray(paths) || typeof paths[0] !== 'string') {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '缺少 JSON 上传文件路径。');
    }
    return ctx.engine.radar.importJsonFile(paths[0]);
  });
  handlers.set('radar.importUrl', async (payload) =>
    ctx.engine.radar.importUrl(readString(asRecord(payload), 'url')),
  );
  handlers.set('radar.importText', async (payload) => {
    const record = asRecord(payload);
    const title = readOptionalString(record, 'title');
    const url = readOptionalString(record, 'url');
    return ctx.engine.radar.importText({
      text: readString(record, 'text'),
      ...(title === undefined ? {} : { title }),
      ...(url === undefined ? {} : { url }),
    });
  });
  handlers.set('radar.search', async (payload) => {
    const record = asRecord(payload);
    const countRaw = record['count'];
    return ctx.engine.radar.search(
      readString(record, 'query'),
      typeof countRaw === 'number' ? countRaw : 10,
    );
  });
  handlers.set('radar.importSearch', async (payload) => {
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
    return ctx.engine.radar.importSearchItems(items);
  });
  handlers.set('radar.toggleStar', async (payload) =>
    ctx.engine.radar.toggleStar(readString(asRecord(payload), 'id')),
  );

  handlers.set('deconstruct.run', async (payload) =>
    ctx.engine.deconstruct.deconstruct(readString(asRecord(payload), 'referenceId')),
  );
  handlers.set('angles.extract', async (payload) =>
    ctx.engine.deconstruct.extractAngles(readString(asRecord(payload), 'referenceId')),
  );
  handlers.set('angles.list', async (payload) => {
    if (payload === undefined || payload === null) {
      return ctx.engine.deconstruct.listAngles();
    }
    const record = asRecord(payload);
    const referenceId = readOptionalString(record, 'referenceId');
    const accountId = readOptionalString(record, 'accountId');
    return ctx.engine.deconstruct.listAngles({
      ...(referenceId === undefined ? {} : { referenceId }),
      ...(accountId === undefined ? {} : { accountId }),
    });
  });
  handlers.set('angles.create', async (payload) => {
    const record = asRecord(payload);
    const referenceId = readOptionalString(record, 'referenceId');
    const accountId = readOptionalString(record, 'accountId');
    return ctx.engine.deconstruct.createAngle({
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
  handlers.set('angles.update', async (payload) => {
    const record = asRecord(payload);
    return ctx.engine.deconstruct.updateAngle(readString(record, 'id'), {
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
  handlers.set('angles.delete', async (payload) => {
    ctx.engine.deconstruct.deleteAngle(readString(asRecord(payload), 'id'));
    return { deleted: true };
  });
  handlers.set('angles.createProject', async (payload) => {
    const record = asRecord(payload);
    const angle = ctx.engine.deconstruct.getAngle(readString(record, 'angleId'));
    const title = readOptionalString(record, 'title');
    return ctx.engine.projects.create({
      title: title ?? angle.statement.slice(0, 40),
      ...(angle.accountId === null ? {} : { accountId: angle.accountId }),
      ...(angle.referenceId === null ? {} : { sourceRefId: angle.referenceId }),
      sourceAngleId: angle.id,
    });
  });

  handlers.set('writing.abort', async (payload) => ({
    aborted: abortVariant(readString(asRecord(payload), 'requestId')),
  }));
  handlers.set('writing.deaiScan', async (payload) => {
    const record = asRecord(payload);
    return ctx.engine.writing.deaiScan(
      readString(record, 'projectId'),
      readOptionalString(record, 'content'),
    );
  });
  handlers.set('writing.deaiRewrite', async (payload) => {
    const record = asRecord(payload);
    return ctx.engine.writing.deaiRewrite(
      readString(record, 'projectId'),
      readOptionalString(record, 'content'),
    );
  });
  handlers.set('writing.prepDocs', async (payload) =>
    ctx.engine.writing.generatePrepDocs(readString(asRecord(payload), 'projectId')),
  );
  handlers.set('writing.prepRead', async (payload) =>
    ctx.engine.writing.readPrepDocs(readString(asRecord(payload), 'projectId')),
  );

  return handlers;
}
