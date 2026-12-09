import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicWriteFile, atomicWriteJson } from '../infra/atomic-write.js';
import { MediaDeskError, nowIso } from '../infra/errors.js';
import { PathGuard } from '../infra/path-guard.js';

export type VersionOrigin = 'ai' | 'human' | 'deai' | 'import';

export interface ProjectFolderMeta {
  id: string;
  title: string;
  stage: string;
  goal: string;
  accountId: string | null;
  folderRelPath: string;
  sourceRefId: string | null;
  sourceAngleId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ScriptReadResult {
  content: string;
  updatedAt: string | null;
  charCount: number;
}

export interface ScriptVersionFile {
  relPath: string;
  label: string;
  origin: VersionOrigin;
  charCount: number;
  createdAt: string;
}

export interface SaveScriptInput {
  folderRelPath: string;
  content: string;
  origin?: VersionOrigin;
  label?: string;
  expectedUpdatedAt?: string | null;
  forceSnapshot?: boolean;
}

export interface SaveScriptResult {
  saved: boolean;
  conflict?: { currentUpdatedAt: string };
  version?: ScriptVersionFile;
  updatedAt: string;
  charCount: number;
}

const SNAPSHOT_INTERVAL_MS = 60_000;
const CONFLICT_TOLERANCE_MS = 1_500;

export function sanitizeFileSegment(input: string, fallback = 'file'): string {
  const cleaned = input
    .normalize('NFKC')
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 48);
  return cleaned.length > 0 ? cleaned : fallback;
}

export function buildProjectFolderName(id: string, title: string, createdAt: string): string {
  const date = new Date(createdAt);
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const shortId = id.replace(/-/g, '').slice(0, 8);
  const slug = sanitizeFileSegment(title, 'project');
  return `${year}${month}${day}_${shortId}_${slug}`;
}

export class Workspace {
  readonly root: string;
  readonly accountsDir: string;
  readonly projectsDir: string;
  readonly dbPath: string;
  private readonly guard: PathGuard;

  constructor(root: string) {
    this.root = root;
    this.accountsDir = join(root, 'accounts');
    this.projectsDir = join(root, 'projects');
    this.dbPath = join(root, 'mediadesk.db');
    this.guard = new PathGuard(root);
  }

  async ensureLayout(): Promise<void> {
    await mkdir(this.root, { recursive: true });
    await mkdir(this.accountsDir, { recursive: true });
    await mkdir(this.projectsDir, { recursive: true });
  }

  resolveAccountDir(slug: string): string {
    return this.guard.resolve(join('accounts', slug));
  }

  async ensureAccountCorpusDir(slug: string): Promise<void> {
    await mkdir(join(this.resolveAccountDir(slug), 'corpus'), { recursive: true });
  }

  resolveProjectPath(folderRelPath: string, name?: string): string {
    this.guard.assertInside(this.projectsDir);
    const base = this.guard.resolve(join('projects', folderRelPath));
    if (!name) {
      return base;
    }
    return this.guard.resolve(join('projects', folderRelPath, name));
  }

  async createProjectFolder(
    meta: ProjectFolderMeta,
  ): Promise<{ folderRelPath: string; absoluteDir: string }> {
    const absoluteDir = this.resolveProjectPath(meta.folderRelPath);
    await mkdir(absoluteDir, { recursive: true });
    await mkdir(join(absoluteDir, 'versions'), { recursive: true });
    await mkdir(join(absoluteDir, 'media'), { recursive: true });
    await mkdir(join(absoluteDir, 'exports'), { recursive: true });
    await atomicWriteJson(join(absoluteDir, 'project.json'), meta);
    const scriptPath = join(absoluteDir, 'script.md');
    if (!existsSync(scriptPath)) {
      await atomicWriteFile(scriptPath, '');
    }
    return { folderRelPath: meta.folderRelPath, absoluteDir };
  }

  async updateProjectMetaFile(meta: ProjectFolderMeta): Promise<void> {
    const absoluteDir = this.resolveProjectPath(meta.folderRelPath);
    await atomicWriteJson(join(absoluteDir, 'project.json'), meta);
  }

  async readProjectFile(folderRelPath: string, name: string): Promise<string> {
    const absolute = this.resolveProjectPath(folderRelPath, name);
    try {
      return await readFile(absolute, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return '';
      }
      throw error;
    }
  }

  async writeProjectFile(folderRelPath: string, name: string, content: string): Promise<void> {
    const absolute = this.resolveProjectPath(folderRelPath, name);
    await atomicWriteFile(absolute, content);
  }

  async fileUpdatedAt(folderRelPath: string, name: string): Promise<string | null> {
    const absolute = this.resolveProjectPath(folderRelPath, name);
    try {
      const info = await stat(absolute);
      return new Date(info.mtimeMs).toISOString();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw error;
    }
  }

  async readMainScript(folderRelPath: string): Promise<ScriptReadResult> {
    const content = await this.readProjectFile(folderRelPath, 'script.md');
    const updatedAt = await this.fileUpdatedAt(folderRelPath, 'script.md');
    return { content, updatedAt, charCount: content.length };
  }

  async saveMainScript(input: SaveScriptInput): Promise<SaveScriptResult> {
    const currentUpdatedAt = await this.fileUpdatedAt(input.folderRelPath, 'script.md');
    if (
      input.expectedUpdatedAt !== undefined &&
      input.expectedUpdatedAt !== null &&
      currentUpdatedAt !== null
    ) {
      const expected = Date.parse(input.expectedUpdatedAt);
      const actual = Date.parse(currentUpdatedAt);
      if (Number.isFinite(expected) && Math.abs(actual - expected) > CONFLICT_TOLERANCE_MS) {
        return {
          saved: false,
          conflict: { currentUpdatedAt },
          updatedAt: currentUpdatedAt,
          charCount: (await this.readMainScript(input.folderRelPath)).charCount,
        };
      }
    }

    const origin = input.origin ?? 'human';
    const label = input.label ?? (origin === 'human' ? '人工保存' : 'AI 生成');
    const previous = await this.readMainScript(input.folderRelPath);
    const changed = previous.content !== input.content;

    let version: ScriptVersionFile | undefined;
    if (changed || input.forceSnapshot === true) {
      const shouldSnapshot =
        input.forceSnapshot === true ||
        origin !== 'human' ||
        (await this.lastVersionAgeMs(input.folderRelPath)) > SNAPSHOT_INTERVAL_MS;
      if (shouldSnapshot) {
        version = await this.writeVersion(input.folderRelPath, {
          origin,
          label,
          content: input.content,
        });
      }
    }

    await this.writeProjectFile(input.folderRelPath, 'script.md', input.content);
    const updatedAt = (await this.fileUpdatedAt(input.folderRelPath, 'script.md')) ?? nowIso();
    return {
      saved: true,
      ...(version === undefined ? {} : { version }),
      updatedAt,
      charCount: input.content.length,
    };
  }

  private async lastVersionAgeMs(folderRelPath: string): Promise<number> {
    const versionsDir = this.resolveProjectPath(folderRelPath, 'versions');
    try {
      const entries = await readdir(versionsDir);
      let newest = 0;
      for (const entry of entries) {
        const info = await stat(join(versionsDir, entry));
        newest = Math.max(newest, info.mtimeMs);
      }
      return newest === 0 ? Number.POSITIVE_INFINITY : Date.now() - newest;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return Number.POSITIVE_INFINITY;
      }
      throw error;
    }
  }

  async writeVersion(
    folderRelPath: string,
    input: { origin: VersionOrigin; label: string; content: string },
  ): Promise<ScriptVersionFile> {
    const versionsDir = this.resolveProjectPath(folderRelPath, 'versions');
    await mkdir(versionsDir, { recursive: true });
    const entries = await readdir(versionsDir);
    let maxIndex = 0;
    for (const entry of entries) {
      const match = /^(\d{3})_/.exec(entry);
      if (match && match[1] !== undefined) {
        maxIndex = Math.max(maxIndex, Number(match[1]));
      }
    }
    const index = String(maxIndex + 1).padStart(3, '0');
    const fileName = `${index}_${input.origin}_${sanitizeFileSegment(input.label, 'version')}.md`;
    const absolute = this.resolveProjectPath(folderRelPath, join('versions', fileName));
    await atomicWriteFile(absolute, input.content);
    const createdAt =
      (await this.fileUpdatedAt(folderRelPath, join('versions', fileName))) ?? nowIso();
    return {
      relPath: `versions/${fileName}`,
      label: input.label,
      origin: input.origin,
      charCount: input.content.length,
      createdAt,
    };
  }

  async listVersionFiles(folderRelPath: string): Promise<ScriptVersionFile[]> {
    const versionsDir = this.resolveProjectPath(folderRelPath, 'versions');
    let entries: string[];
    try {
      entries = await readdir(versionsDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }
      throw error;
    }
    const files: ScriptVersionFile[] = [];
    for (const entry of entries
      .filter((item) => item.endsWith('.md'))
      .sort()
      .reverse()) {
      const absolute = join(versionsDir, entry);
      const content = await readFile(absolute, 'utf8');
      const info = await stat(absolute);
      const origin = parseOrigin(entry);
      files.push({
        relPath: `versions/${entry}`,
        label: parseLabel(entry),
        origin,
        charCount: content.length,
        createdAt: new Date(info.mtimeMs).toISOString(),
      });
    }
    return files;
  }

  async readVersionContent(folderRelPath: string, versionRelPath: string): Promise<string> {
    const absolute = this.resolveProjectPath(folderRelPath, versionRelPath);
    return readFile(absolute, 'utf8');
  }
}

function parseOrigin(fileName: string): VersionOrigin {
  if (fileName.includes('_ai_')) return 'ai';
  if (fileName.includes('_deai_')) return 'deai';
  if (fileName.includes('_import_')) return 'import';
  return 'human';
}

function parseLabel(fileName: string): string {
  const withoutExt = fileName.replace(/\.md$/, '');
  const parts = withoutExt.split('_');
  return parts.length >= 3 ? parts.slice(2).join('_') : withoutExt;
}

export async function ensureDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true });
}

export async function writePlainFile(path: string, content: string): Promise<void> {
  try {
    await writeFile(path, content, 'utf8');
  } catch (error) {
    throw new MediaDeskError(
      'ERR_IO',
      `写入文件失败：${path}`,
      error instanceof Error ? error.message : undefined,
    );
  }
}
