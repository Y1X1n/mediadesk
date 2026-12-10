import { basename, extname } from 'node:path';
import { MediaDeskError, type SubtitleCue } from '../../index.js';
import { detectLocalTools } from '../../infra/tool-detect.js';
import type { AppContext } from '../context.js';
import { asRecord, readOptionalString, readString } from './util.js';
import type { LegacyHandler } from './settings.js';

function parseCues(raw: unknown): SubtitleCue[] {
  if (!Array.isArray(raw)) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', '字幕片段必须是数组。');
  }
  return raw.map((item) => {
    const record = asRecord(item);
    const startMs = record['startMs'];
    const endMs = record['endMs'];
    if (typeof startMs !== 'number' || typeof endMs !== 'number') {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '字幕时间轴必须是数字。');
    }
    return { startMs, endMs, text: typeof record['text'] === 'string' ? record['text'] : '' };
  });
}

async function toolsStatus(ctx: AppContext): Promise<Record<string, unknown>> {
  return { tools: await ctx.engine.mediaToolsInfo(), asr: await ctx.engine.asrInfo() };
}

export function createMediaHandlers(ctx: AppContext): Map<string, LegacyHandler> {
  const handlers = new Map<string, LegacyHandler>();
  const transcribeControllers = new Map<string, AbortController>();

  handlers.set('media.list', async (payload) =>
    ctx.engine.media.listAssets(readString(asRecord(payload), 'projectId')),
  );

  handlers.set('media.importPaths', async (payload) => {
    const record = asRecord(payload);
    const paths = record['paths'];
    if (!Array.isArray(paths) || paths.some((path) => typeof path !== 'string')) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', 'paths 必须是字符串数组。');
    }
    return ctx.engine.importMedia(readString(record, 'projectId'), paths);
  });

  handlers.set('media.transcribe', async (payload) => {
    const record = asRecord(payload);
    const assetId = readString(record, 'assetId');
    const requestId = readString(record, 'requestId');
    const controller = new AbortController();
    transcribeControllers.set(requestId, controller);
    try {
      return await ctx.engine.transcribe(assetId, controller.signal);
    } finally {
      transcribeControllers.delete(requestId);
    }
  });

  handlers.set('media.abortTranscribe', async (payload) => {
    const controller = transcribeControllers.get(readString(asRecord(payload), 'requestId'));
    if (controller === undefined) {
      return { aborted: false };
    }
    controller.abort();
    return { aborted: true };
  });

  handlers.set('media.saveSubtitles', async (payload) => {
    const record = asRecord(payload);
    const result = await ctx.engine.media.saveSubtitleAsset(
      readString(record, 'assetId'),
      parseCues(record['cues']),
    );
    return { asset: result.asset, relPath: result.relPath };
  });

  handlers.set('media.readSrt', async (payload) => ({
    content: await ctx.engine.media.readSrtContent(readString(asRecord(payload), 'assetId')),
  }));

  handlers.set('media.exportSrt', async (payload) => {
    const assetId = readString(asRecord(payload), 'assetId');
    const asset = ctx.engine.media.getAsset(assetId);
    const content = await ctx.engine.media.readSrtContent(assetId);
    return {
      content,
      filename: `${basename(asset.filename, extname(asset.filename))}.srt`,
    };
  });

  handlers.set('media.readImage', async (payload) =>
    ctx.engine.media.readImageDataUrl(readString(asRecord(payload), 'assetId')),
  );

  handlers.set('media.setCover', async (payload) => {
    const record = asRecord(payload);
    await ctx.engine.media.markCover(
      readString(record, 'projectId'),
      readString(record, 'assetId'),
    );
    return { done: true };
  });

  handlers.set('media.suggestCover', async (payload) => ({
    prompt: await ctx.engine.imageGen.suggestPrompt(readString(asRecord(payload), 'projectId')),
  }));

  handlers.set('media.generateCover', async (payload) => {
    const record = asRecord(payload);
    return ctx.engine.generateCoverImage({
      projectId: readString(record, 'projectId'),
      prompt: readOptionalString(record, 'prompt') ?? '',
      aspectRatio: readOptionalString(record, 'aspectRatio') ?? '3:4',
      kind: record['kind'] === 'image' ? 'image' : 'cover',
    });
  });

  handlers.set('media.plan', async (payload) => {
    const record = asRecord(payload);
    return ctx.engine.planEdit(
      readString(record, 'projectId'),
      readOptionalString(record, 'preferences') ?? '',
    );
  });
  handlers.set('media.readPlan', async (payload) =>
    ctx.engine.readEditPlan(readString(asRecord(payload), 'projectId')),
  );
  handlers.set('media.savePlan', async (payload) => {
    const record = asRecord(payload);
    return ctx.engine.saveEditPlan(readString(record, 'projectId'), record['plan']);
  });

  handlers.set('media.exportJianying', async (payload) => {
    const record = asRecord(payload);
    return ctx.engine.exportJianying(
      readString(record, 'projectId'),
      record['copyToDraftRoot'] === true,
    );
  });

  handlers.set('media.toolsStatus', async () => toolsStatus(ctx));

  handlers.set('media.refreshTools', async () => {
    const detected = await detectLocalTools();
    ctx.engine.setDetectedTools(detected);
    return toolsStatus(ctx);
  });

  handlers.set('media.resolvePath', async (payload) => {
    const record = asRecord(payload);
    const project = ctx.engine.projects.get(readString(record, 'projectId'));
    return {
      absolutePath: ctx.engine.workspace.resolveProjectPath(
        project.folderRelPath,
        readString(record, 'relPath'),
      ),
    };
  });

  return handlers;
}
