import { shell } from 'electron';
import { MediaDeskError, type AccountMode, type VersionOrigin } from '@mediadesk/engine';
import {
  IPC,
  type AccountCreateDto,
  type AccountUpdateDto,
  type ProjectDto,
  type ProjectStage,
  type ScriptReadDto,
  type ScriptVersionDto,
} from '../../shared/types.js';
import type { IpcContext } from './context.js';
import {
  asRecord,
  handle,
  readBoolean,
  readOptionalNullableString,
  readOptionalString,
  readPresentString,
  readString,
  readStringArray,
  readText,
} from './util.js';

const ACCOUNT_MODES: readonly AccountMode[] = ['store_ip', 'creator', 'matrix', 'general'];

function parseAccountCreate(raw: unknown): AccountCreateDto {
  const record = asRecord(raw);
  const modeRaw = readOptionalString(record, 'mode');
  if (modeRaw !== undefined && !ACCOUNT_MODES.includes(modeRaw as AccountMode)) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知账号模式：${modeRaw}`);
  }
  return {
    name: readString(record, 'name'),
    ...(modeRaw === undefined ? {} : { mode: modeRaw as AccountMode }),
    ...optionalField(record, 'roleDesc'),
    ...optionalField(record, 'audience'),
    ...optionalField(record, 'toneStyle'),
    ...optionalArrayField(record, 'catchphrases'),
    ...optionalArrayField(record, 'tabooWords'),
    ...optionalField(record, 'learnedNotes'),
  };
}

function parseAccountUpdate(raw: unknown): AccountUpdateDto {
  const record = asRecord(raw);
  const modeRaw = readOptionalString(record, 'mode');
  if (modeRaw !== undefined && !ACCOUNT_MODES.includes(modeRaw as AccountMode)) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知账号模式：${modeRaw}`);
  }
  const name = readOptionalString(record, 'name');
  return {
    ...(name === undefined ? {} : { name }),
    ...(modeRaw === undefined ? {} : { mode: modeRaw as AccountMode }),
    ...optionalField(record, 'roleDesc'),
    ...optionalField(record, 'audience'),
    ...optionalField(record, 'toneStyle'),
    ...optionalArrayField(record, 'catchphrases'),
    ...optionalArrayField(record, 'tabooWords'),
    ...optionalField(record, 'learnedNotes'),
  };
}

function optionalField(record: Record<string, unknown>, field: string): Record<string, string> {
  const value = readPresentString(record, field);
  return value === undefined ? {} : { [field]: value };
}

function optionalArrayField(
  record: Record<string, unknown>,
  field: string,
): Record<string, string[]> {
  const value = readStringArray(record, field);
  return value === undefined ? {} : { [field]: value };
}

async function toProjectDto(
  ctx: IpcContext,
  project: {
    id: string;
    accountId: string | null;
    title: string;
    stage: ProjectStage;
    goal: string;
    folderRelPath: string;
    sourceRefId: string | null;
    sourceAngleId: string | null;
    tags: string[];
    scriptUpdatedAt: string | null;
    createdAt: string;
    updatedAt: string;
  },
): Promise<ProjectDto> {
  let charCount: number;
  try {
    charCount = (await ctx.getEngine().projects.readScript(project.id)).charCount;
  } catch {
    charCount = 0;
  }
  return { ...project, charCount };
}

export function registerWorkspaceIpc(ctx: IpcContext): void {
  handle(IPC.accountsList, async () => ctx.getEngine().accounts.list());

  handle(IPC.accountsCreate, async (payload) =>
    ctx.getEngine().accounts.create(parseAccountCreate(payload)),
  );

  handle(IPC.accountsUpdate, async (payload) => {
    const record = asRecord(payload);
    return ctx
      .getEngine()
      .accounts.update(readString(record, 'id'), parseAccountUpdate(record['patch']));
  });

  handle(IPC.accountsDelete, async (payload) => {
    const record = asRecord(payload);
    await ctx.getEngine().accounts.delete(readString(record, 'id'));
    return { deleted: true };
  });

  handle(IPC.projectsList, async () => {
    const projects = ctx.getEngine().projects.list();
    return Promise.all(projects.map((project) => toProjectDto(ctx, project)));
  });

  handle(IPC.projectsCreate, async (payload) => {
    const record = asRecord(payload);
    const accountId = readOptionalNullableString(record, 'accountId');
    if (accountId !== undefined && accountId !== null) {
      ctx.getEngine().accounts.get(accountId);
    }
    const goal = readOptionalString(record, 'goal');
    const project = await ctx.getEngine().projects.create({
      title: readString(record, 'title'),
      ...(accountId === undefined ? {} : { accountId }),
      ...(goal === undefined ? {} : { goal }),
    });
    return toProjectDto(ctx, project);
  });

  handle(IPC.projectsUpdateStage, async (payload) => {
    const record = asRecord(payload);
    const project = await ctx
      .getEngine()
      .projects.updateStage(readString(record, 'id'), readString(record, 'stage'));
    return toProjectDto(ctx, project);
  });

  handle(IPC.projectsDelete, async (payload) => {
    const record = asRecord(payload);
    await ctx.getEngine().projects.delete(readString(record, 'id'));
    return { deleted: true };
  });

  handle(IPC.projectsOpenFolder, async (payload) => {
    const record = asRecord(payload);
    const project = ctx.getEngine().projects.get(readString(record, 'id'));
    const dir = ctx.getEngine().workspace.resolveProjectPath(project.folderRelPath);
    const error = await shell.openPath(dir);
    return { opened: error === '' };
  });

  handle(IPC.scriptRead, async (payload) => {
    const record = asRecord(payload);
    const script = await ctx.getEngine().projects.readScript(readString(record, 'projectId'));
    const dto: ScriptReadDto = script;
    return dto;
  });

  handle(IPC.scriptSave, async (payload) => {
    const record = asRecord(payload);
    const expected = readOptionalNullableString(record, 'expectedUpdatedAt');
    const originRaw = readOptionalString(record, 'origin');
    const origin: VersionOrigin | undefined =
      originRaw === 'ai' || originRaw === 'deai' || originRaw === 'import' || originRaw === 'human'
        ? originRaw
        : undefined;
    const label = readOptionalString(record, 'label');
    const forceSnapshot = readBoolean(record, 'forceSnapshot');
    return ctx.getEngine().projects.saveScript(readString(record, 'projectId'), {
      content: readText(record, 'content'),
      ...(expected === undefined ? {} : { expectedUpdatedAt: expected }),
      ...(origin === undefined ? {} : { origin }),
      ...(label === undefined ? {} : { label }),
      ...(forceSnapshot === undefined ? {} : { forceSnapshot }),
    });
  });

  handle(IPC.scriptVersions, async (payload) => {
    const record = asRecord(payload);
    const versions = ctx.getEngine().projects.listVersions(readString(record, 'projectId'));
    const dto: ScriptVersionDto[] = versions;
    return dto;
  });

  handle(IPC.scriptReadVersion, async (payload) => {
    const record = asRecord(payload);
    const content = await ctx
      .getEngine()
      .projects.readVersion(readString(record, 'projectId'), readString(record, 'relPath'));
    return { content };
  });

  handle(IPC.scriptApplyVersion, async (payload) => {
    const record = asRecord(payload);
    return ctx
      .getEngine()
      .projects.applyVersion(readString(record, 'projectId'), readString(record, 'relPath'));
  });
}
