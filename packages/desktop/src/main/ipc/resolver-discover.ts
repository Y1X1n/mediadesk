import { dialog } from 'electron';
import { MediaDeskError, type DiscoverColumnKey } from '@mediadesk/engine';
import type { ResolvedContentItem } from '@mediadesk/engine';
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

function filterOf(raw: unknown): {
  column?: DiscoverColumnKey;
  keyword?: string;
  status?: string;
  starredOnly?: boolean;
  lowFansOnly?: boolean;
  sort?: 'latest' | 'likes' | 'collects' | 'fans';
} {
  if (raw === undefined || raw === null) {
    return {};
  }
  const record = asRecord(raw);
  const column = readOptionalString(record, 'column');
  const sort = readOptionalString(record, 'sort');
  return {
    ...(column === undefined ? {} : { column: column as DiscoverColumnKey }),
    ...(readOptionalString(record, 'keyword') === undefined
      ? {}
      : { keyword: readString(record, 'keyword') }),
    ...(readOptionalString(record, 'status') === undefined
      ? {}
      : { status: readString(record, 'status') }),
    ...(readBoolean(record, 'starredOnly') === undefined
      ? {}
      : { starredOnly: readBoolean(record, 'starredOnly') }),
    ...(readBoolean(record, 'lowFansOnly') === undefined
      ? {}
      : { lowFansOnly: readBoolean(record, 'lowFansOnly') }),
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

export function registerResolverDiscoverIpc(ctx: IpcContext): void {
  handle(IPC.resolverParse, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().resolver.parseShareText(readString(record, 'rawInput'));
  });

  handle(IPC.resolverResolve, async (payload) => {
    const record = asRecord(payload);
    const extract = record['extractTranscript'] === true;
    return ctx.getEngine().resolver.resolve(readString(record, 'rawInput'), {
      extractTranscript: extract,
    });
  });

  handle(IPC.resolverCreator, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().resolver.resolveCreator(readString(record, 'rawInput'));
  });

  handle(IPC.discoverColumns, async () => ctx.getEngine().listDiscoverColumns());

  handle(IPC.discoverList, async (payload) =>
    ctx.getEngine().radar.listMaterials(filterOf(payload)),
  );

  handle(IPC.discoverSync, async (payload) => {
    const record = asRecord(payload);
    const column = readString(record, 'column');
    if (!COLUMNS.has(column)) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知栏目：${column}`);
    }
    const query = readOptionalString(record, 'query');
    return ctx.getEngine().radar.syncColumn(column as DiscoverColumnKey, {
      ...(query === undefined ? {} : { query }),
    });
  });

  handle(IPC.discoverSetStatus, async (payload) => {
    const record = asRecord(payload);
    return ctx
      .getEngine()
      .radar.setMaterialStatus(readString(record, 'id'), readString(record, 'status'));
  });

  handle(IPC.discoverImportResolved, async (payload) =>
    ctx.getEngine().radar.insertResolvedItem(resolveItemOf(payload)),
  );

  handle(IPC.discoverExportCsv, async (payload) => {
    const csv = ctx.getEngine().radar.exportMaterialsCsv(filterOf(payload));
    const win = ctx.getWindow();
    const options = {
      title: '导出选题素材 CSV',
      defaultPath: 'materials.csv',
      filters: [{ name: 'CSV 文件', extensions: ['csv'] }],
    };
    const result =
      win === undefined
        ? await dialog.showSaveDialog(options)
        : await dialog.showSaveDialog(win, options);
    if (!result.canceled && result.filePath !== undefined) {
      const { writeFile } = await import('node:fs/promises');
      await writeFile(result.filePath, csv, 'utf8');
    }
    return { csv };
  });
}
