import { dialog, shell } from 'electron';
import { writeFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { MediaDeskError } from '@mediadesk/engine';
import type { SubtitleCue } from '@mediadesk/engine';
import { IPC } from '../../shared/types.js';
import type { IpcContext } from './context.js';
import { asRecord, handle, readOptionalString, readString } from './util.js';
import { detectLocalTools } from '../tool-detect.js';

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
    return {
      startMs,
      endMs,
      text: typeof record['text'] === 'string' ? record['text'] : '',
    };
  });
}

async function toolsStatus(ctx: IpcContext) {
  return {
    tools: await ctx.getEngine().mediaToolsInfo(),
    asr: await ctx.getEngine().asrInfo(),
  };
}

export function registerMediaIpc(ctx: IpcContext): void {
  const transcribeControllers = new Map<string, AbortController>();

  handle(IPC.mediaList, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().media.listAssets(readString(record, 'projectId'));
  });

  handle(IPC.mediaImport, async (payload) => {
    const record = asRecord(payload);
    const projectId = readString(record, 'projectId');
    const win = ctx.getWindow();
    const options = {
      title: '导入视频 / 音频 / 图片素材',
      properties: ['openFile' as const, 'multiSelections' as const],
      filters: [
        {
          name: '媒体素材',
          extensions: [
            'mp4',
            'mov',
            'mkv',
            'webm',
            'avi',
            'm4v',
            'mp3',
            'wav',
            'm4a',
            'aac',
            'flac',
            'ogg',
            'opus',
            'png',
            'jpg',
            'jpeg',
            'webp',
          ],
        },
      ],
    };
    const result =
      win === undefined
        ? await dialog.showOpenDialog(options)
        : await dialog.showOpenDialog(win, options);
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return ctx.getEngine().importMedia(projectId, result.filePaths);
  });

  handle(IPC.mediaTranscribe, async (payload) => {
    const record = asRecord(payload);
    const assetId = readString(record, 'assetId');
    const requestId = readString(record, 'requestId');
    const controller = new AbortController();
    transcribeControllers.set(requestId, controller);
    try {
      return await ctx.getEngine().transcribe(assetId, controller.signal);
    } finally {
      transcribeControllers.delete(requestId);
    }
  });

  handle(IPC.mediaAbortTranscribe, async (payload) => {
    const record = asRecord(payload);
    const controller = transcribeControllers.get(readString(record, 'requestId'));
    if (controller === undefined) {
      return { aborted: false };
    }
    controller.abort();
    return { aborted: true };
  });

  handle(IPC.mediaSaveSubtitles, async (payload) => {
    const record = asRecord(payload);
    const assetId = readString(record, 'assetId');
    const cues = parseCues(record['cues']);
    const result = await ctx.getEngine().media.saveSubtitleAsset(assetId, cues);
    return { asset: result.asset, relPath: result.relPath };
  });

  handle(IPC.mediaReadSrt, async (payload) => {
    const record = asRecord(payload);
    const content = await ctx.getEngine().media.readSrtContent(readString(record, 'assetId'));
    return { content };
  });

  handle(IPC.mediaExportSrt, async (payload) => {
    const record = asRecord(payload);
    const assetId = readString(record, 'assetId');
    const asset = ctx.getEngine().media.getAsset(assetId);
    const content = await ctx.getEngine().media.readSrtContent(assetId);
    const defaultName = `${basename(asset.filename, extname(asset.filename))}.srt`;
    const win = ctx.getWindow();
    const result =
      win === undefined
        ? await dialog.showSaveDialog({
            defaultPath: defaultName,
            filters: [{ name: 'SRT 字幕', extensions: ['srt'] }],
          })
        : await dialog.showSaveDialog(win, {
            defaultPath: defaultName,
            filters: [{ name: 'SRT 字幕', extensions: ['srt'] }],
          });
    if (result.canceled || result.filePath === undefined) {
      return { savedPath: null };
    }
    await writeFile(result.filePath, content, 'utf8');
    return { savedPath: result.filePath };
  });

  handle(IPC.mediaReadImage, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().media.readImageDataUrl(readString(record, 'assetId'));
  });

  handle(IPC.mediaSetCover, async (payload) => {
    const record = asRecord(payload);
    await ctx
      .getEngine()
      .media.markCover(readString(record, 'projectId'), readString(record, 'assetId'));
    return { done: true };
  });

  handle(IPC.mediaSuggestCover, async (payload) => {
    const record = asRecord(payload);
    const prompt = await ctx.getEngine().imageGen.suggestPrompt(readString(record, 'projectId'));
    return { prompt };
  });

  handle(IPC.mediaGenerateCover, async (payload) => {
    const record = asRecord(payload);
    const kind = record['kind'] === 'image' ? 'image' : 'cover';
    return ctx.getEngine().generateCoverImage({
      projectId: readString(record, 'projectId'),
      prompt: readOptionalString(record, 'prompt') ?? '',
      aspectRatio: readOptionalString(record, 'aspectRatio') ?? '3:4',
      kind,
    });
  });

  handle(IPC.mediaPlan, async (payload) => {
    const record = asRecord(payload);
    return ctx
      .getEngine()
      .planEdit(readString(record, 'projectId'), readOptionalString(record, 'preferences') ?? '');
  });

  handle(IPC.mediaReadPlan, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().readEditPlan(readString(record, 'projectId'));
  });

  handle(IPC.mediaSavePlan, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().saveEditPlan(readString(record, 'projectId'), record['plan']);
  });

  handle(IPC.mediaExportJianying, async (payload) => {
    const record = asRecord(payload);
    return ctx
      .getEngine()
      .exportJianying(readString(record, 'projectId'), record['copyToDraftRoot'] === true);
  });

  handle(IPC.mediaToolsStatus, async () => toolsStatus(ctx));

  handle(IPC.mediaRefreshTools, async () => {
    const detected = await detectLocalTools();
    ctx.getEngine().setDetectedTools(detected);
    return toolsStatus(ctx);
  });

  handle(IPC.mediaPickJianyingRoot, async () => {
    const win = ctx.getWindow();
    const options = {
      title: '选择剪映专业版草稿根目录',
      properties: ['openDirectory' as const, 'createDirectory' as const],
    };
    const result =
      win === undefined
        ? await dialog.showOpenDialog(options)
        : await dialog.showOpenDialog(win, options);
    const picked = result.filePaths[0];
    if (!result.canceled && picked !== undefined) {
      ctx.getEngine().saveJianyingRoot(picked);
    }
    return toolsStatus(ctx);
  });

  handle(IPC.mediaClearJianyingRoot, async () => {
    ctx.getEngine().saveJianyingRoot(null);
    return toolsStatus(ctx);
  });

  handle(IPC.mediaOpenPath, async (payload) => {
    const record = asRecord(payload);
    const project = ctx.getEngine().projects.get(readString(record, 'projectId'));
    const absolute = ctx
      .getEngine()
      .workspace.resolveProjectPath(project.folderRelPath, readString(record, 'relPath'));
    const error = await shell.openPath(absolute);
    return { opened: error === '' };
  });
}
