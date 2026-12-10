import { copyFile, mkdir, stat } from 'node:fs/promises';
import { basename, dirname, extname, join, relative } from 'node:path';
import { atomicWriteFile, atomicWriteJson } from '../infra/atomic-write.js';
import { MediaDeskError } from '../infra/errors.js';
import { extractVideoFrame } from '../media/ffprobe.js';
import type { MediaAsset, MediaService } from '../media/service.js';
import type { ProjectsService } from '../projects/service.js';
import { sanitizeFileSegment, type Workspace } from '../storage/workspace.js';
import { checkFaststart, fixFaststartWithFfmpeg } from './faststart.js';
import {
  buildPublishJson,
  buildPublishMarkdown,
  normalizeSchedule,
  type MaitianPublishJson,
  type PublishProjectBuildInput,
} from './publish-format.js';
import type { FaststartCheck } from './types.js';

export interface PublishExportResult {
  dirRelPath: string;
  absoluteDir: string;
  files: string[];
  warnings: string[];
  publishJson: MaitianPublishJson;
  faststart: FaststartCheck | null;
  videoPath: string | null;
}

export interface PublishExportOptions {
  videoAssetId?: string | null;
  schedule?: string | null;
}

function timestamp(): string {
  const date = new Date();
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

async function readSrt(
  media: MediaService,
  assets: MediaAsset[],
  video: MediaAsset | null,
): Promise<string | null> {
  const candidates = [
    ...(video === null ? [] : [video]),
    ...assets.filter((asset) => asset.kind === 'subtitle'),
  ];
  for (const asset of candidates) {
    if (asset.asr === null) {
      continue;
    }
    try {
      return await media.readSrtContent(asset.id);
    } catch {
      // 继续尝试下一个素材。
    }
  }
  return null;
}

export class PublishProjectService {
  constructor(
    private readonly workspace: Workspace,
    private readonly projects: ProjectsService,
    private readonly media: MediaService,
    private readonly getFfmpegPath: () => string | null,
  ) {}

  async exportProject(
    projectId: string,
    options: PublishExportOptions = {},
  ): Promise<PublishExportResult> {
    const project = this.projects.get(projectId);
    const assets = this.media.listAssets(projectId);
    const video =
      options.videoAssetId === undefined || options.videoAssetId === null
        ? (assets.find((asset) => asset.kind === 'video') ?? null)
        : this.media.getAsset(options.videoAssetId);
    const warnings: string[] = [];
    if (video === null) {
      warnings.push('项目未导入视频：publish.json 的 video 将为 null。');
    }
    const script = await this.projects.readScript(projectId);
    if (script.content.trim().length === 0) {
      warnings.push('主稿为空：发布文案将为空字符串，请先在创作台定稿。');
    }
    const folderName = `${timestamp()}_${sanitizeFileSegment(project.title, 'publish')}`;
    const relativeDir = `exports/${folderName}`;
    const projectDir = this.workspace.resolveProjectPath(project.folderRelPath);
    const absoluteDir = join(projectDir, relativeDir);
    const coversDir = join(absoluteDir, '封面');
    await mkdir(coversDir, { recursive: true });
    const files: string[] = [];
    const ffmpegPath = this.getFfmpegPath();

    let videoRel: string | null = null;
    let copiedVideoPath: string | null = null;
    if (video !== null) {
      const source = this.media.assetAbsolutePath(video);
      const sourceExt = extname(video.filename).toLowerCase();
      if (sourceExt === '.mp4') {
        copiedVideoPath = join(absoluteDir, '成片.mp4');
        await copyFile(source, copiedVideoPath);
      } else if (ffmpegPath !== null) {
        copiedVideoPath = join(absoluteDir, '成片.mp4');
        await this.remuxToMp4(ffmpegPath, source, copiedVideoPath);
      } else {
        copiedVideoPath = join(absoluteDir, `成片${sourceExt}`);
        await copyFile(source, copiedVideoPath);
        warnings.push(`源视频不是 mp4 且未检测到 ffmpeg：已保留 ${basename(copiedVideoPath)}。`);
      }
      videoRel = `成片${extname(copiedVideoPath)}`;
      files.push(videoRel);
    }

    const covers: PublishProjectBuildInput['covers'] = {
      '3x4': null,
      '4x3': null,
      '16x9': null,
    };
    if (copiedVideoPath !== null && ffmpegPath !== null) {
      const targets: Array<[keyof typeof covers, string, number, number]> = [
        ['3x4', 'cover-3x4.png', 1080, 1440],
        ['4x3', 'cover-4x3.png', 1440, 1080],
        ['16x9', 'cover-16x9.jpg', 1280, 720],
      ];
      for (const [key, name, width, height] of targets) {
        const target = join(coversDir, name);
        try {
          await extractVideoFrame(ffmpegPath, copiedVideoPath, target, width, height);
          covers[key] = `封面/${name}`;
          files.push(`封面/${name}`);
        } catch (error) {
          warnings.push(
            `生成 ${name} 失败：${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    } else {
      const coverAssets = assets.filter((asset) => asset.kind === 'cover');
      const fallback: Array<['3x4' | '4x3' | '16x9', number]> = [
        ['3x4', 0],
        ['4x3', 1],
        ['16x9', 2],
      ];
      for (const [key, index] of fallback) {
        const asset = coverAssets[Math.min(index, coverAssets.length - 1)];
        if (asset === undefined) {
          continue;
        }
        const sourceExt = extname(asset.filename).toLowerCase();
        const desired = key === '16x9' ? '.jpg' : '.png';
        const name =
          sourceExt === desired
            ? key === '16x9'
              ? 'cover-16x9.jpg'
              : `cover-${key}.png`
            : `cover-${key}${sourceExt}`;
        const target = join(coversDir, name);
        await copyFile(this.media.assetAbsolutePath(asset), target);
        covers[key] = `封面/${name}`;
        files.push(`封面/${name}`);
      }
      if (Object.values(covers).every((value) => value === null)) {
        warnings.push('未生成封面：未检测到 ffmpeg 且项目没有可用封面素材。');
      }
    }

    const srt = await readSrt(this.media, assets, video);
    if (srt !== null) {
      await atomicWriteFile(join(absoluteDir, '字幕.srt'), srt);
      files.push('字幕.srt');
    } else {
      warnings.push('未找到逐字稿/字幕：字幕.srt 未导出。');
    }

    const durationSec =
      video !== null && video.durationMs !== null
        ? Math.max(1, Math.round(video.durationMs / 1000))
        : null;
    const id = folderName;
    const input: PublishProjectBuildInput = {
      id,
      name: project.title,
      script: script.content,
      tags: project.tags,
      video: videoRel,
      durationSec,
      subtitle: srt === null ? null : '字幕.srt',
      schedule: normalizeSchedule(options.schedule),
      covers,
    };
    const markdown = buildPublishMarkdown(input);
    await atomicWriteFile(join(absoluteDir, '发布素材.md'), markdown);
    files.push('发布素材.md');
    const publishJson = buildPublishJson(input);
    await atomicWriteJson(join(absoluteDir, 'publish.json'), publishJson);
    files.push('publish.json');

    const faststart = copiedVideoPath === null ? null : await checkFaststart(copiedVideoPath);
    if (faststart !== null && !faststart.isFaststart) {
      warnings.push(
        `成片 faststart 检查失败：顶层 atom 顺序 ${faststart.atomOrder.join(' → ')}；moov 位于 mdat 之后，建议一键无损修复。`,
      );
    }

    return {
      dirRelPath: relativeDir,
      absoluteDir,
      files,
      warnings,
      publishJson,
      faststart,
      videoPath: copiedVideoPath === null ? null : relative(projectDir, copiedVideoPath),
    };
  }

  async fixFaststart(
    projectId: string,
    relPath: string,
  ): Promise<{
    outputRelPath: string;
    faststart: FaststartCheck;
  }> {
    const project = this.projects.get(projectId);
    const ffmpegPath = this.getFfmpegPath();
    if (ffmpegPath === null) {
      throw new MediaDeskError('ERR_UNSUPPORTED', '未检测到 ffmpeg，无法修复 faststart。');
    }
    const projectDir = this.workspace.resolveProjectPath(project.folderRelPath);
    const input = this.workspace.resolveProjectPath(project.folderRelPath, relPath);
    try {
      await stat(input);
    } catch {
      throw new MediaDeskError('ERR_NOT_FOUND', `成片不存在：${relPath}`);
    }
    const output = join(dirname(input), `faststart-fixed-${Date.now()}.mp4`);
    await fixFaststartWithFfmpeg(ffmpegPath, input, output);
    const faststart = await checkFaststart(output);
    if (!faststart.isFaststart) {
      throw new MediaDeskError(
        'ERR_IO',
        `修复后仍未通过 faststart 检查：${faststart.atomOrder.join(' → ')}`,
      );
    }
    return {
      outputRelPath: relative(projectDir, output),
      faststart,
    };
  }

  private async remuxToMp4(ffmpegPath: string, input: string, output: string): Promise<void> {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const run = promisify(execFile);
    try {
      await run(ffmpegPath, ['-y', '-i', input, '-c', 'copy', '-movflags', '+faststart', output], {
        timeout: 180_000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      });
    } catch (error) {
      throw new MediaDeskError(
        'ERR_IO',
        'ffmpeg 封装为 mp4 失败。',
        error instanceof Error ? error.message : undefined,
      );
    }
  }
}
