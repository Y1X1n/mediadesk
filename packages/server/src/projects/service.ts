import { randomUUID } from 'node:crypto';
import type { Db } from '../storage/db.js';
import {
  buildProjectFolderName,
  type ScriptReadResult,
  type ScriptVersionFile,
  type VersionOrigin,
  type Workspace,
} from '../storage/workspace.js';
import { MediaDeskError, nowIso, requireString } from '../infra/errors.js';

export type ProjectStage = 'idea' | 'drafting' | 'shooting' | 'editing' | 'published';

export interface Project {
  id: string;
  accountId: string | null;
  title: string;
  stage: ProjectStage;
  goal: string;
  folderRelPath: string;
  sourceRefId: string | null;
  sourceAngleId: string | null;
  tags: string[];
  frameworkId: string | null;
  factInputs: Record<string, string>;
  scriptUpdatedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface ProjectRow {
  id: string;
  account_id: string | null;
  title: string;
  stage: string;
  goal: string;
  folder_rel_path: string;
  source_ref_id: string | null;
  source_angle_id: string | null;
  tags_json: string;
  framework_id: string | null;
  fact_inputs_json: string;
  script_updated_at: string | null;
  created_at: string;
  updated_at: string;
}

interface ScriptVersionRow {
  id: string;
  project_id: string;
  origin: string;
  label: string;
  rel_path: string;
  char_count: number;
  created_at: string;
}

export interface CreateProjectInput {
  title: string;
  accountId?: string | null;
  goal?: string;
  tags?: string[];
  platform?: string;
  originMode?: string;
  copyStep?: string;
  sourceRefId?: string | null;
  sourceAngleId?: string | null;
  frameworkId?: string | null;
  factInputs?: Record<string, string>;
}

export interface SaveScriptRequest {
  content: string;
  expectedUpdatedAt?: string | null;
  origin?: VersionOrigin;
  label?: string;
  forceSnapshot?: boolean;
}

export interface SaveScriptResponse {
  saved: boolean;
  conflict?: { currentUpdatedAt: string };
  version?: ScriptVersionFile;
  updatedAt: string;
  charCount: number;
}

const STAGES: readonly ProjectStage[] = ['idea', 'drafting', 'shooting', 'editing', 'published'];

function parseTags(json: string): string[] {
  try {
    const parsed: unknown = JSON.parse(json);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === 'string');
    }
    return [];
  } catch {
    return [];
  }
}

function parseFactInputs(json: string): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(json);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string') {
        result[key] = value;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function normalizeStage(value: string): ProjectStage {
  return STAGES.includes(value as ProjectStage) ? (value as ProjectStage) : 'idea';
}

function rowToProject(row: ProjectRow): Project {
  return {
    id: row.id,
    accountId: row.account_id,
    title: row.title,
    stage: normalizeStage(row.stage),
    goal: row.goal,
    folderRelPath: row.folder_rel_path,
    sourceRefId: row.source_ref_id,
    sourceAngleId: row.source_angle_id,
    tags: parseTags(row.tags_json),
    frameworkId: row.framework_id,
    factInputs: parseFactInputs(row.fact_inputs_json),
    scriptUpdatedAt: row.script_updated_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class ProjectsService {
  constructor(
    private readonly db: Db,
    private readonly workspace: Workspace,
  ) {}

  list(filter: { accountId?: string } = {}): Project[] {
    const rows =
      filter.accountId === undefined
        ? this.db.prepare('SELECT * FROM projects ORDER BY updated_at DESC').all<ProjectRow>()
        : this.db
            .prepare('SELECT * FROM projects WHERE account_id = ? ORDER BY updated_at DESC')
            .all<ProjectRow>(filter.accountId);
    return rows.map(rowToProject);
  }

  get(id: string): Project {
    const row = this.db.prepare('SELECT * FROM projects WHERE id = ?').get<ProjectRow>(id);
    if (row === undefined) {
      throw new MediaDeskError('ERR_NOT_FOUND', `项目不存在：${id}`);
    }
    return rowToProject(row);
  }

  async create(input: CreateProjectInput): Promise<Project> {
    const title = requireString(input.title, 'title').trim();
    const id = randomUUID();
    const createdAt = nowIso();
    const folderRelPath = buildProjectFolderName(id, title, createdAt);
    const project: Project = {
      id,
      accountId: input.accountId ?? null,
      title,
      stage: 'idea',
      goal: input.goal ?? '',
      folderRelPath,
      sourceRefId: input.sourceRefId ?? null,
      sourceAngleId: input.sourceAngleId ?? null,
      tags: (input.tags ?? []).filter((tag) => tag.trim().length > 0),
      frameworkId: input.frameworkId ?? null,
      factInputs: input.factInputs ?? {},
      scriptUpdatedAt: null,
      createdAt,
      updatedAt: createdAt,
    };
    await this.workspace.createProjectFolder({
      id: project.id,
      title: project.title,
      stage: project.stage,
      goal: project.goal,
      accountId: project.accountId,
      folderRelPath: project.folderRelPath,
      sourceRefId: project.sourceRefId,
      sourceAngleId: project.sourceAngleId,
      createdAt,
      updatedAt: createdAt,
    });
    this.db
      .prepare(
        `INSERT INTO projects (id, account_id, title, stage, goal, folder_rel_path,
          source_ref_id, source_angle_id, tags_json, framework_id, fact_inputs_json,
          script_updated_at, platform, origin_mode, copy_step, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        project.id,
        project.accountId,
        project.title,
        project.stage,
        project.goal,
        project.folderRelPath,
        project.sourceRefId,
        project.sourceAngleId,
        JSON.stringify(project.tags),
        project.frameworkId,
        JSON.stringify(project.factInputs),
        null,
        input.platform ?? 'douyin',
        input.originMode ?? 'manual',
        input.copyStep ?? 'input',
        createdAt,
        createdAt,
      );
    return project;
  }

  async updateStage(id: string, stage: string): Promise<Project> {
    if (!STAGES.includes(stage as ProjectStage)) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知项目阶段：${stage}`);
    }
    const project = this.get(id);
    const updatedAt = nowIso();
    this.db
      .prepare('UPDATE projects SET stage = ?, updated_at = ? WHERE id = ?')
      .run(stage, updatedAt, id);
    const next = { ...project, stage: stage as ProjectStage, updatedAt };
    await this.workspace.updateProjectMetaFile({
      id: next.id,
      title: next.title,
      stage: next.stage,
      goal: next.goal,
      accountId: next.accountId,
      folderRelPath: next.folderRelPath,
      sourceRefId: next.sourceRefId,
      sourceAngleId: next.sourceAngleId,
      createdAt: next.createdAt,
      updatedAt: next.updatedAt,
    });
    return next;
  }

  async attachSource(
    id: string,
    input: { sourceRefId?: string | null; sourceAngleId?: string | null },
  ): Promise<Project> {
    const project = this.get(id);
    const next: Project = {
      ...project,
      sourceRefId: input.sourceRefId === undefined ? project.sourceRefId : input.sourceRefId,
      sourceAngleId:
        input.sourceAngleId === undefined ? project.sourceAngleId : input.sourceAngleId,
      updatedAt: nowIso(),
    };
    this.db
      .prepare(
        'UPDATE projects SET source_ref_id = ?, source_angle_id = ?, updated_at = ? WHERE id = ?',
      )
      .run(next.sourceRefId, next.sourceAngleId, next.updatedAt, id);
    return next;
  }

  async attachFramework(
    id: string,
    input: { frameworkId: string | null; factInputs?: Record<string, string> },
  ): Promise<Project> {
    const project = this.get(id);
    const factInputs =
      input.factInputs === undefined ? project.factInputs : { ...input.factInputs };
    const updatedAt = nowIso();
    this.db
      .prepare(
        'UPDATE projects SET framework_id = ?, fact_inputs_json = ?, updated_at = ? WHERE id = ?',
      )
      .run(input.frameworkId, JSON.stringify(factInputs), updatedAt, id);
    return { ...project, frameworkId: input.frameworkId, factInputs, updatedAt };
  }

  async delete(id: string): Promise<void> {
    this.get(id);
    this.db.prepare('DELETE FROM projects WHERE id = ?').run(id);
  }

  readScript(id: string): Promise<ScriptReadResult> {
    const project = this.get(id);
    return this.workspace.readMainScript(project.folderRelPath);
  }

  readScriptFile(id: string, name: string): Promise<string> {
    const project = this.get(id);
    return this.workspace.readProjectFile(project.folderRelPath, name);
  }

  async writeProjectFile(id: string, name: string, content: string): Promise<void> {
    const project = this.get(id);
    await this.workspace.writeProjectFile(project.folderRelPath, name, content);
  }

  async saveScript(id: string, request: SaveScriptRequest): Promise<SaveScriptResponse> {
    const project = this.get(id);
    const result = await this.workspace.saveMainScript({
      folderRelPath: project.folderRelPath,
      content: request.content,
      ...(request.origin === undefined ? {} : { origin: request.origin }),
      ...(request.label === undefined ? {} : { label: request.label }),
      ...(request.expectedUpdatedAt === undefined
        ? {}
        : { expectedUpdatedAt: request.expectedUpdatedAt }),
      ...(request.forceSnapshot === undefined ? {} : { forceSnapshot: request.forceSnapshot }),
    });
    if (!result.saved) {
      return result;
    }
    if (result.version !== undefined) {
      this.insertVersionRow(project.id, result.version);
    }
    this.db
      .prepare('UPDATE projects SET script_updated_at = ?, updated_at = ? WHERE id = ?')
      .run(result.updatedAt, nowIso(), project.id);
    return result;
  }

  async saveVersionOnly(
    id: string,
    input: { content: string; label: string; origin?: VersionOrigin },
  ): Promise<ScriptVersionFile> {
    const project = this.get(id);
    const version = await this.workspace.writeVersion(project.folderRelPath, {
      origin: input.origin ?? 'ai',
      label: input.label,
      content: input.content,
    });
    this.insertVersionRow(project.id, version);
    this.db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(nowIso(), project.id);
    return version;
  }

  /** 直接写入主稿但不额外生成历史版本（调用方已显式保存版本时使用）。 */
  async setScriptContent(id: string, content: string): Promise<void> {
    const project = this.get(id);
    await this.workspace.writeProjectFile(project.folderRelPath, 'script.md', content);
    const updatedAt =
      (await this.workspace.fileUpdatedAt(project.folderRelPath, 'script.md')) ?? nowIso();
    this.db
      .prepare('UPDATE projects SET script_updated_at = ?, updated_at = ? WHERE id = ?')
      .run(updatedAt, nowIso(), id);
  }

  listVersions(id: string): ScriptVersionFile[] {
    this.get(id);
    const rows = this.db
      .prepare('SELECT * FROM script_versions WHERE project_id = ? ORDER BY created_at DESC')
      .all<ScriptVersionRow>(id);
    return rows.map((row) => ({
      relPath: row.rel_path,
      label: row.label,
      origin: (row.origin === 'ai' || row.origin === 'deai' || row.origin === 'import'
        ? row.origin
        : 'human') as VersionOrigin,
      charCount: row.char_count,
      createdAt: row.created_at,
    }));
  }

  readVersion(id: string, versionRelPath: string): Promise<string> {
    const project = this.get(id);
    return this.workspace.readVersionContent(project.folderRelPath, versionRelPath);
  }

  async applyVersion(id: string, versionRelPath: string): Promise<SaveScriptResponse> {
    const project = this.get(id);
    const content = await this.workspace.readVersionContent(project.folderRelPath, versionRelPath);
    const current = await this.workspace.readMainScript(project.folderRelPath);
    return this.saveScript(id, {
      content,
      expectedUpdatedAt: current.updatedAt,
      origin: 'human',
      label: '应用历史版本',
      forceSnapshot: true,
    });
  }

  private insertVersionRow(projectId: string, version: ScriptVersionFile): void {
    this.db
      .prepare(
        `INSERT INTO script_versions (id, project_id, origin, label, rel_path, char_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        projectId,
        version.origin,
        version.label,
        version.relPath,
        version.charCount,
        version.createdAt,
      );
  }
}

export { STAGES };
