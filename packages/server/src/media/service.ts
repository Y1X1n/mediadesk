import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import type { Db } from '../storage/db.js';
import type { Workspace } from '../storage/workspace.js';
import { MediaDeskError, nowIso } from '../infra/errors.js';
import { atomicWriteFile } from '../infra/atomic-write.js';
import { sanitizeFileSegment } from '../storage/workspace.js';
import type { ProjectsService } from '../projects/service.js';
import { extractVideoFrame, mediaKindOf, probeMedia, type MediaToolPaths } from './ffprobe.js';
import { formatSrt, validateCues, type SubtitleCue } from './subtitle.js';

export type MediaKind = 'video' | 'audio' | 'image' | 'cover' | 'subtitle';

export interface MediaAsset {
  id: string;
  projectId: string;
  kind: MediaKind;
  filename: string;
  relPath: string;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  asr: SubtitleCue[] | null;
  meta: Record<string, unknown>;
  createdAt: string;
}

interface MediaRow {
  id: string;
  project_id: string;
  kind: string;
  filename: string;
  rel_path: string;
  duration_ms: number | null;
  width: number | null;
  height: number | null;
  asr_json: string | null;
  meta_json: string;
  created_at: string;
}

export interface ImportMediaResult {
  assets: MediaAsset[];
  warnings: string[];
}

export interface PublishCovers {
  vertical: MediaAsset;
  horizontal: MediaAsset;
}

function parseCues(text: string | null): SubtitleCue[] | null {
  if (text === null) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) {
      return null;
    }
    const cues: SubtitleCue[] = [];
    for (const item of parsed) {
      if (typeof item !== 'object' || item === null) {
        continue;
      }
      const record = item as Record<string, unknown>;
      if (
        typeof record['startMs'] !== 'number' ||
        typeof record['endMs'] !== 'number' ||
        typeof record['text'] !== 'string'
      ) {
        continue;
      }
      cues.push({ startMs: record['startMs'], endMs: record['endMs'], text: record['text'] });
    }
    return cues;
  } catch {
    return null;
  }
}

function parseMeta(text: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function rowToAsset(row: MediaRow): MediaAsset {
  const kind: MediaKind =
    row.kind === 'video' ||
    row.kind === 'audio' ||
    row.kind === 'image' ||
    row.kind === 'cover' ||
    row.kind === 'subtitle'
      ? row.kind
      : 'image';
  return {
    id: row.id,
    projectId: row.project_id,
    kind,
    filename: row.filename,
    relPath: row.rel_path,
    durationMs: row.duration_ms,
    width: row.width,
    height: row.height,
    asr: parseCues(row.asr_json),
    meta: parseMeta(row.meta_json),
    createdAt: row.created_at,
  };
}

export function effectiveDurationMs(asset: MediaAsset): number | null {
  if (asset.durationMs !== null) {
    return asset.durationMs;
  }
  if (asset.asr !== null && asset.asr.length > 0) {
    return Math.max(...asset.asr.map((cue) => cue.endMs));
  }
  return null;
}

export class MediaService {
  constructor(
    private readonly db: Db,
    private readonly workspace: Workspace,
    private readonly projects: ProjectsService,
    private readonly getToolPaths: () => MediaToolPaths,
  ) {}

  listAssets(projectId: string): MediaAsset[] {
    this.projects.get(projectId);
    return this.db
      .prepare('SELECT * FROM media_assets WHERE project_id = ? ORDER BY created_at DESC')
      .all<MediaRow>(projectId)
      .map(rowToAsset);
  }

  getAsset(id: string): MediaAsset {
    const row = this.db.prepare('SELECT * FROM media_assets WHERE id = ?').get<MediaRow>(id);
    if (row === undefined) {
      throw new MediaDeskError('ERR_NOT_FOUND', `媒体素材不存在：${id}`);
    }
    return rowToAsset(row);
  }

  assetAbsolutePath(asset: MediaAsset): string {
    return this.workspace.resolveProjectPath(
      this.projects.get(asset.projectId).folderRelPath,
      asset.relPath,
    );
  }

  async importMedia(projectId: string, sourcePaths: string[]): Promise<ImportMediaResult> {
    const project = this.projects.get(projectId);
    const mediaDir = this.workspace.resolveProjectPath(project.folderRelPath, 'media');
    await mkdir(mediaDir, { recursive: true });
    const tools = this.getToolPaths();
    const assets: MediaAsset[] = [];
    const warnings: string[] = [];

    for (const sourcePath of sourcePaths) {
      const fileName = basename(sourcePath);
      const kind = mediaKindOf(fileName);
      if (kind === null) {
        warnings.push(`${fileName}：不支持的文件类型，已跳过。`);
        continue;
      }
      let info;
      try {
        info = await stat(sourcePath);
      } catch {
        warnings.push(`${fileName}：文件不存在或无法读取。`);
        continue;
      }
      if (info.size > 2 * 1024 * 1024 * 1024) {
        warnings.push(`${fileName}：文件超过 2GB，已跳过。`);
        continue;
      }
      const targetName = await this.uniqueFileName(mediaDir, fileName);
      const targetPath = join(mediaDir, targetName);
      await copyFile(sourcePath, targetPath);
      const probe = await probeMedia(targetPath, tools.ffprobePath);
      const probed = probe !== null;
      if (!probed && (kind === 'video' || kind === 'audio')) {
        warnings.push(`${fileName}：未探测到时长（可选安装 FFmpeg/ffprobe 后重新导入）。`);
      }
      const id = randomUUID();
      const relPath = `media/${targetName}`;
      const meta: Record<string, unknown> = {
        probed,
        sourceExt: extname(fileName).replace('.', '').toLowerCase(),
        ...(probed ? {} : { warning: '未探测时长' }),
      };
      this.db
        .prepare(
          `INSERT INTO media_assets (id, project_id, kind, filename, rel_path, duration_ms,
            width, height, asr_json, meta_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
        )
        .run(
          id,
          projectId,
          kind,
          targetName,
          relPath,
          probe?.durationMs ?? null,
          probe?.width ?? null,
          probe?.height ?? null,
          JSON.stringify(meta),
          nowIso(),
        );
      assets.push(this.getAsset(id));
    }
    return { assets, warnings };
  }

  /** 从视频首帧生成 9:16 与 16:9 双封面；缺少 FFmpeg 时明确报错，不伪造图片。 */
  async createPublishCovers(assetId: string): Promise<PublishCovers> {
    const asset = this.getAsset(assetId);
    if (asset.kind !== 'video') {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '只有视频素材可以抽取首帧封面。');
    }
    const tools = this.getToolPaths();
    if (tools.ffmpegPath === null) {
      throw new MediaDeskError(
        'ERR_INVALID_ARGUMENT',
        '未检测到 FFmpeg，无法抽取首帧封面。请安装 FFmpeg 后在设置页重新检测。',
      );
    }
    const project = this.projects.get(asset.projectId);
    const mediaDir = this.workspace.resolveProjectPath(project.folderRelPath, 'media');
    const stem = sanitizeFileSegment(basename(asset.filename, extname(asset.filename)), 'video');
    const verticalName = `${stem}_cover_v.jpg`;
    const horizontalName = `${stem}_cover_h.jpg`;
    await extractVideoFrame(
      tools.ffmpegPath,
      this.assetAbsolutePath(asset),
      join(mediaDir, verticalName),
      1080,
      1920,
    );
    await extractVideoFrame(
      tools.ffmpegPath,
      this.assetAbsolutePath(asset),
      join(mediaDir, horizontalName),
      1280,
      720,
    );
    const vertical = this.insertCoverAsset(asset.projectId, verticalName, 1080, 1920, {
      role: 'vertical',
      sourceAssetId: asset.id,
      from: 'first_frame',
    });
    const horizontal = this.insertCoverAsset(asset.projectId, horizontalName, 1280, 720, {
      role: 'horizontal',
      sourceAssetId: asset.id,
      from: 'first_frame',
    });
    await this.markCover(asset.projectId, vertical.id);
    return { vertical: this.getAsset(vertical.id), horizontal: this.getAsset(horizontal.id) };
  }

  private insertCoverAsset(
    projectId: string,
    filename: string,
    width: number,
    height: number,
    meta: Record<string, unknown>,
  ): MediaAsset {
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO media_assets (id, project_id, kind, filename, rel_path, duration_ms,
          width, height, asr_json, meta_json, created_at)
         VALUES (?, ?, 'cover', ?, ?, NULL, ?, ?, NULL, ?, ?)`,
      )
      .run(
        id,
        projectId,
        filename,
        `media/${filename}`,
        width,
        height,
        JSON.stringify({ probed: true, ...meta }),
        nowIso(),
      );
    return this.getAsset(id);
  }

  private async uniqueFileName(mediaDir: string, originalName: string): Promise<string> {
    const extension = extname(originalName);
    const stem = sanitizeFileSegment(basename(originalName, extension), 'media');
    let candidate = `${stem}${extension.toLowerCase()}`;
    let index = 2;
    for (;;) {
      try {
        await stat(join(mediaDir, candidate));
        candidate = `${stem}-${index}${extension.toLowerCase()}`;
        index += 1;
      } catch {
        return candidate;
      }
    }
  }

  async saveSubtitleAsset(
    assetId: string,
    cues: SubtitleCue[],
  ): Promise<{ asset: MediaAsset; relPath: string; content: string }> {
    const errors = validateCues(cues);
    if (errors.length > 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `字幕时间轴不合法：${errors[0]}`);
    }
    const asset = this.getAsset(assetId);
    const project = this.projects.get(asset.projectId);
    const stem = sanitizeFileSegment(basename(asset.filename, extname(asset.filename)), 'subtitle');
    const srtName = `${stem}.srt`;
    const srtPath = this.workspace.resolveProjectPath(
      project.folderRelPath,
      join('media', srtName),
    );
    const content = formatSrt(cues);
    await atomicWriteFile(srtPath, content);
    this.db
      .prepare('UPDATE media_assets SET asr_json = ? WHERE id = ?')
      .run(JSON.stringify(cues), assetId);
    return { asset: this.getAsset(assetId), relPath: `media/${srtName}`, content };
  }

  async saveAsrCues(
    assetId: string,
    cues: SubtitleCue[],
    meta: { provider: string; timingMode: string },
  ): Promise<MediaAsset> {
    const asset = this.getAsset(assetId);
    this.db
      .prepare('UPDATE media_assets SET asr_json = ?, meta_json = ? WHERE id = ?')
      .run(JSON.stringify(cues), JSON.stringify({ ...asset.meta, asr: meta }), assetId);
    await this.saveSubtitleAsset(assetId, cues);
    return this.getAsset(assetId);
  }

  async addGeneratedImage(
    projectId: string,
    bytes: Uint8Array,
    mimeType: string,
    input: { kind: 'cover' | 'image'; prompt: string; ratio: string },
  ): Promise<MediaAsset> {
    const project = this.projects.get(projectId);
    const mediaDir = this.workspace.resolveProjectPath(project.folderRelPath, 'media');
    await mkdir(mediaDir, { recursive: true });
    const extension = mimeType.includes('png') ? 'png' : 'jpg';
    const stamp = nowIso()
      .replace(/[-:.TZ]/g, '')
      .slice(0, 14);
    const prefix = input.kind === 'cover' ? 'cover' : 'image';
    const filename = `${prefix}_${stamp}_${randomUUID().slice(0, 6)}.${extension}`;
    await writeFile(join(mediaDir, filename), bytes);
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO media_assets (id, project_id, kind, filename, rel_path, duration_ms,
          width, height, asr_json, meta_json, created_at)
         VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?)`,
      )
      .run(
        id,
        projectId,
        input.kind,
        filename,
        `media/${filename}`,
        JSON.stringify({ prompt: input.prompt, ratio: input.ratio, mimeType, probed: false }),
        nowIso(),
      );
    if (input.kind === 'cover') {
      await this.markCover(projectId, id);
    }
    return this.getAsset(id);
  }

  async markCover(projectId: string, assetId: string): Promise<void> {
    const assets = this.listAssets(projectId);
    for (const asset of assets) {
      if (asset.kind !== 'cover' && asset.kind !== 'image') {
        continue;
      }
      const meta = { ...asset.meta, isCover: asset.id === assetId };
      this.db
        .prepare('UPDATE media_assets SET meta_json = ? WHERE id = ?')
        .run(JSON.stringify(meta), asset.id);
    }
  }

  async readImageDataUrl(assetId: string): Promise<{ dataUrl: string; mimeType: string }> {
    const asset = this.getAsset(assetId);
    if (asset.kind !== 'image' && asset.kind !== 'cover') {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '该素材不是图片。');
    }
    const absolute = this.assetAbsolutePath(asset);
    const info = await stat(absolute);
    if (info.size > 20 * 1024 * 1024) {
      throw new MediaDeskError('ERR_FILE_TOO_LARGE', '图片超过 20MB，无法预览。');
    }
    const bytes = await readFile(absolute);
    const mimeType = asset.filename.endsWith('.png') ? 'image/png' : 'image/jpeg';
    return { dataUrl: `data:${mimeType};base64,${bytes.toString('base64')}`, mimeType };
  }

  async readSrtContent(assetId: string): Promise<string> {
    const asset = this.getAsset(assetId);
    if (asset.asr === null) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '该素材还没有字幕。');
    }
    return formatSrt(asset.asr);
  }
}
