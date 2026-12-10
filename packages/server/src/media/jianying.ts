import { randomUUID } from 'node:crypto';
import { cp, copyFile, mkdir, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { atomicWriteJson } from '../infra/atomic-write.js';
import { MediaDeskError, nowIso } from '../infra/errors.js';
import type { Workspace } from '../storage/workspace.js';
import { sanitizeFileSegment } from '../storage/workspace.js';
import type { ProjectsService } from '../projects/service.js';
import { effectiveDurationMs, type MediaAsset, type MediaService } from './service.js';
import { EditPlanSchema, type EditPlan } from './edit-director.js';

export interface JianyingExportOptions {
  copyToDraftRoot?: boolean;
  draftRoot?: string | null;
}

export interface JianyingExportResult {
  exportRelPath: string;
  absoluteDir: string;
  draftName: string;
  copiedToDraftRoot: boolean;
  draftRootPath: string | null;
  trackCounts: { video: number; audio: number; text: number };
  segmentCount: number;
  warnings: string[];
}

interface DraftSegment {
  id: string;
  material_id: string;
  target_timerange: { start: number; duration: number };
  source_timerange?: { start: number; duration: number };
}

interface DraftContent {
  version: number;
  canvas_config: { width: number; height: number; ratio: string };
  materials: {
    videos: Array<Record<string, unknown>>;
    audios: Array<Record<string, unknown>>;
    texts: Array<Record<string, unknown>>;
  };
  tracks: Array<{ type: 'video' | 'audio' | 'text'; segments: DraftSegment[] }>;
  mediadesk: {
    projectId: string;
    generatedAt: string;
    sources: Record<string, string>;
    warnings: string[];
  };
}

const US = 1000;

function us(ms: number): number {
  return Math.max(0, Math.round(ms * US));
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function timestampName(): string {
  const date = new Date();
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(
    date.getHours(),
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

interface ResolvedClip {
  asset: MediaAsset;
  startMs: number;
  endMs: number;
  text: string;
  reason: string;
}

export class JianyingService {
  constructor(
    private readonly media: MediaService,
    private readonly projects: ProjectsService,
    private readonly workspace: Workspace,
  ) {}

  async exportDraft(
    projectId: string,
    options: JianyingExportOptions = {},
  ): Promise<JianyingExportResult> {
    const project = this.projects.get(projectId);
    const assets = this.media.listAssets(projectId);
    const mediaAssets = assets.filter((asset) => asset.kind === 'video' || asset.kind === 'audio');
    if (mediaAssets.length === 0) {
      throw new MediaDeskError(
        'ERR_INVALID_ARGUMENT',
        '项目里还没有视频或音频素材，无法生成剪映草稿。',
      );
    }
    const warnings: string[] = [];
    const plan = await this.readPlan(projectId, warnings);
    const clips = this.resolveClips(mediaAssets, plan, warnings);
    const totalDurationMs = clips.reduce((sum, clip) => sum + (clip.endMs - clip.startMs), 0);
    if (totalDurationMs <= 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '剪辑时间轴为空，无法导出草稿。');
    }

    const exportRelPath = `exports/jianying_${timestampName()}`;
    const absoluteDir = this.workspace.resolveProjectPath(project.folderRelPath, exportRelPath);
    const materialsDir = join(absoluteDir, 'materials');
    await mkdir(materialsDir, { recursive: true });

    const copied = new Map<string, { fileName: string; path: string; durationMs: number }>();
    for (const clip of clips) {
      if (copied.has(clip.asset.id)) {
        continue;
      }
      const extension = extname(clip.asset.filename) || '.mp4';
      const stem = sanitizeFileSegment(basename(clip.asset.filename, extension), 'material');
      let fileName = `${stem}${extension}`;
      let index = 2;
      while ([...copied.values()].some((entry) => entry.fileName === fileName)) {
        fileName = `${stem}-${index}${extension}`;
        index += 1;
      }
      const sourcePath = this.media.assetAbsolutePath(clip.asset);
      const targetPath = join(materialsDir, fileName);
      await copyFile(sourcePath, targetPath);
      copied.set(clip.asset.id, {
        fileName,
        path: targetPath,
        durationMs: effectiveDurationMs(clip.asset) ?? clip.endMs,
      });
    }

    const videos: Array<Record<string, unknown>> = [];
    const audios: Array<Record<string, unknown>> = [];
    const texts: Array<Record<string, unknown>> = [];
    const videoSegments: DraftSegment[] = [];
    const audioSegments: DraftSegment[] = [];
    const textSegments: DraftSegment[] = [];
    const sources: Record<string, string> = {};

    let cursorMs = 0;
    clips.forEach((clip, clipIndex) => {
      const material = copied.get(clip.asset.id);
      if (material === undefined) {
        return;
      }
      sources[clip.asset.id] = material.fileName;
      const materialId = `material-${clip.asset.kind}-${clip.asset.id}`;
      const isVideo = clip.asset.kind === 'video';
      const bucket = isVideo ? videos : audios;
      if (!bucket.some((entry) => entry['id'] === materialId)) {
        bucket.push({
          id: materialId,
          type: isVideo ? 'video' : 'audio',
          material_name: material.fileName,
          path: material.path,
          duration: us(material.durationMs),
        });
      }
      const durationMs = clip.endMs - clip.startMs;
      const segment: DraftSegment = {
        id: `segment-${String(clipIndex + 1).padStart(4, '0')}`,
        material_id: materialId,
        target_timerange: { start: us(cursorMs), duration: us(durationMs) },
        source_timerange: { start: us(clip.startMs), duration: us(durationMs) },
      };
      if (isVideo) {
        videoSegments.push(segment);
      } else {
        audioSegments.push(segment);
      }

      const cues = (clip.asset.asr ?? []).filter(
        (cue) => cue.endMs > clip.startMs && cue.startMs < clip.endMs,
      );
      cues.forEach((cue, cueIndex) => {
        const overlapStart = Math.max(cue.startMs, clip.startMs);
        const overlapEnd = Math.min(cue.endMs, clip.endMs);
        if (overlapEnd <= overlapStart) {
          return;
        }
        const textId = `text-${clipIndex}-${cueIndex}`;
        texts.push({ id: textId, type: 'text', content: cue.text });
        textSegments.push({
          id: `text-segment-${clipIndex}-${cueIndex}`,
          material_id: textId,
          target_timerange: {
            start: us(cursorMs + (overlapStart - clip.startMs)),
            duration: us(overlapEnd - overlapStart),
          },
        });
      });
      if (cues.length === 0 && clip.text.trim().length > 0) {
        const textId = `text-${clipIndex}-fallback`;
        texts.push({ id: textId, type: 'text', content: clip.text });
        textSegments.push({
          id: `text-segment-${clipIndex}-fallback`,
          material_id: textId,
          target_timerange: { start: us(cursorMs), duration: us(durationMs) },
        });
      }
      cursorMs += durationMs;
    });

    const cover = assets.find(
      (asset) =>
        (asset.kind === 'cover' || asset.kind === 'image') && asset.meta['isCover'] === true,
    );
    if (cover !== undefined) {
      try {
        await copyFile(this.media.assetAbsolutePath(cover), join(absoluteDir, 'draft_cover.jpg'));
      } catch {
        warnings.push('封面图复制失败，已跳过 draft_cover.jpg。');
      }
    }

    const content: DraftContent = {
      version: 360000,
      canvas_config: { width: 1080, height: 1920, ratio: '9:16' },
      materials: { videos, audios, texts },
      tracks: [
        { type: 'video', segments: videoSegments },
        { type: 'audio', segments: audioSegments },
        { type: 'text', segments: textSegments },
      ],
      mediadesk: {
        projectId: project.id,
        generatedAt: nowIso(),
        sources,
        warnings,
      },
    };
    this.assertDraftIntegrity(content, copied);
    await atomicWriteJson(join(absoluteDir, 'draft_content.json'), content);

    const draftName = basename(absoluteDir);
    let totalBytes = 0;
    for (const entry of copied.values()) {
      try {
        totalBytes += (await stat(entry.path)).size;
      } catch {
        // 统计失败不影响草稿导出。
      }
    }
    await atomicWriteJson(join(absoluteDir, 'draft_meta_info.json'), {
      draft_name: draftName,
      draft_id: randomUUID(),
      draft_fold_path: absoluteDir,
      draft_root_path: options.draftRoot ?? this.workspace.root,
      draft_create_time: Date.now(),
      draft_modified_time: Date.now(),
      draft_timeline_materials_size_: totalBytes,
      draft_removable_storage_device: '',
      tm_draft_cloud_completed: '',
      tm_draft_cloud_entry_id: -1,
      tm_draft_cloud_modified: 0,
    });

    let copiedToDraftRoot = false;
    let draftRootPath: string | null = null;
    if (
      options.copyToDraftRoot === true &&
      options.draftRoot !== undefined &&
      options.draftRoot !== null &&
      options.draftRoot.trim().length > 0
    ) {
      draftRootPath = await this.uniqueDraftRootPath(options.draftRoot, draftName);
      await cp(absoluteDir, draftRootPath, { recursive: true });
      copiedToDraftRoot = true;
    }

    return {
      exportRelPath,
      absoluteDir,
      draftName,
      copiedToDraftRoot,
      draftRootPath,
      trackCounts: {
        video: videoSegments.length,
        audio: audioSegments.length,
        text: textSegments.length,
      },
      segmentCount: videoSegments.length + audioSegments.length + textSegments.length,
      warnings,
    };
  }

  private async readPlan(projectId: string, warnings: string[]): Promise<EditPlan | null> {
    const raw = await this.projects.readScriptFile(projectId, 'edit_plan.json');
    if (raw.length === 0) {
      return null;
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      const schema = EditPlanSchema.safeParse(parsed);
      if (schema.success) {
        return schema.data;
      }
      warnings.push('edit_plan.json 结构无效，已按素材原始时间轴导出。');
    } catch {
      warnings.push('edit_plan.json 解析失败，已按素材原始时间轴导出。');
    }
    return null;
  }

  private resolveClips(
    assets: MediaAsset[],
    plan: EditPlan | null,
    warnings: string[],
  ): ResolvedClip[] {
    const byId = new Map(assets.map((asset) => [asset.id, asset]));
    if (plan !== null) {
      const clips: ResolvedClip[] = [];
      for (const clip of [...plan.clips].sort((a, b) => a.order - b.order)) {
        const asset = byId.get(clip.assetId);
        if (asset === undefined) {
          warnings.push(`剪辑计划引用的素材 ${clip.assetId} 不存在，已跳过。`);
          continue;
        }
        const bounds = effectiveDurationMs(asset);
        const endMs = bounds === null ? clip.endMs : Math.min(clip.endMs, bounds);
        if (endMs <= clip.startMs) {
          warnings.push(`剪辑片段 ${clip.order} 时间轴无效，已跳过。`);
          continue;
        }
        clips.push({
          asset,
          startMs: clip.startMs,
          endMs,
          text: clip.text,
          reason: clip.reason,
        });
      }
      if (clips.length > 0) {
        return clips;
      }
      warnings.push('剪辑计划没有可用片段，已回退到原始时间轴。');
    }
    return assets.map((asset) => {
      const bounds = effectiveDurationMs(asset);
      if (bounds === null) {
        warnings.push(`${asset.filename} 未探测时长，按 5 秒占位导出。`);
      }
      const endMs = bounds ?? 5000;
      return {
        asset,
        startMs: 0,
        endMs,
        text:
          asset.asr === null
            ? ''
            : asset.asr
                .map((cue) => cue.text)
                .join('')
                .slice(0, 200),
        reason: '原始素材全段',
      };
    });
  }

  private assertDraftIntegrity(
    content: DraftContent,
    copied: Map<string, { fileName: string; path: string; durationMs: number }>,
  ): void {
    const materialIds = new Set<string>();
    for (const material of [
      ...content.materials.videos,
      ...content.materials.audios,
      ...content.materials.texts,
    ]) {
      const id = material['id'];
      if (typeof id === 'string') {
        materialIds.add(id);
      }
    }
    const materialPaths = [...copied.values()].map((entry) => entry.fileName);
    for (const track of content.tracks) {
      for (const segment of track.segments) {
        if (!materialIds.has(segment.material_id)) {
          throw new MediaDeskError(
            'ERR_INTERNAL',
            `剪映草稿轨道引用了不存在的素材：${segment.material_id}`,
          );
        }
        for (const [label, range] of Object.entries({
          target: segment.target_timerange,
          source: segment.source_timerange,
        })) {
          if (range === undefined) {
            continue;
          }
          if (range.start < 0 || range.duration < 0) {
            throw new MediaDeskError('ERR_INTERNAL', `剪映草稿 ${label} 时间轴出现负值。`);
          }
        }
      }
    }
    for (const entry of copied.values()) {
      if (!materialPaths.includes(entry.fileName)) {
        throw new MediaDeskError('ERR_INTERNAL', `剪映草稿素材缺失：${entry.fileName}`);
      }
    }
  }

  private async uniqueDraftRootPath(root: string, draftName: string): Promise<string> {
    let candidate = join(root, draftName);
    let index = 2;
    for (;;) {
      try {
        await stat(candidate);
        candidate = join(root, `${draftName}-${index}`);
        index += 1;
      } catch {
        return candidate;
      }
    }
  }
}
