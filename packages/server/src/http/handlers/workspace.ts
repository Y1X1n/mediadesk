import { MediaDeskError, type AccountMode, type VersionOrigin } from '../../index.js';
import type { AppContext } from '../context.js';
import {
  asRecord,
  readBoolean,
  readOptionalNullableString,
  readOptionalString,
  readPresentString,
  readString,
  readStringArray,
  readText,
} from './util.js';
import type { LegacyHandler } from './settings.js';

const ACCOUNT_MODES: readonly AccountMode[] = ['store_ip', 'creator', 'matrix', 'general'];

function parseAccountMode(value: string | undefined): AccountMode | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!ACCOUNT_MODES.includes(value as AccountMode)) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知账号模式：${value}`);
  }
  return value as AccountMode;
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

function parseAccountCreate(raw: unknown): {
  name: string;
  mode?: AccountMode;
  roleDesc?: string;
  audience?: string;
  toneStyle?: string;
  catchphrases?: string[];
  tabooWords?: string[];
  learnedNotes?: string;
} {
  const record = asRecord(raw);
  return {
    name: readString(record, 'name'),
    ...(parseAccountMode(readOptionalString(record, 'mode')) === undefined
      ? {}
      : { mode: parseAccountMode(readOptionalString(record, 'mode')) }),
    ...optionalField(record, 'roleDesc'),
    ...optionalField(record, 'audience'),
    ...optionalField(record, 'toneStyle'),
    ...optionalArrayField(record, 'catchphrases'),
    ...optionalArrayField(record, 'tabooWords'),
    ...optionalField(record, 'learnedNotes'),
  };
}

function parseAccountUpdate(raw: unknown): {
  name?: string;
  mode?: AccountMode;
  roleDesc?: string;
  audience?: string;
  toneStyle?: string;
  catchphrases?: string[];
  tabooWords?: string[];
  learnedNotes?: string;
} {
  const record = asRecord(raw);
  const name = readOptionalString(record, 'name');
  return {
    ...(name === undefined ? {} : { name }),
    ...(parseAccountMode(readOptionalString(record, 'mode')) === undefined
      ? {}
      : { mode: parseAccountMode(readOptionalString(record, 'mode')) }),
    ...optionalField(record, 'roleDesc'),
    ...optionalField(record, 'audience'),
    ...optionalField(record, 'toneStyle'),
    ...optionalArrayField(record, 'catchphrases'),
    ...optionalArrayField(record, 'tabooWords'),
    ...optionalField(record, 'learnedNotes'),
  };
}

async function projectDto(ctx: AppContext, projectId: string): Promise<Record<string, unknown>> {
  const project = ctx.engine.projects.get(projectId);
  let charCount: number;
  try {
    charCount = (await ctx.engine.projects.readScript(project.id)).charCount;
  } catch {
    charCount = 0;
  }
  return { ...project, charCount };
}

export function createWorkspaceHandlers(ctx: AppContext): Map<string, LegacyHandler> {
  const handlers = new Map<string, LegacyHandler>();

  handlers.set('accounts.list', async () => ctx.engine.accounts.list());
  handlers.set('accounts.create', async (payload) =>
    ctx.engine.accounts.create(parseAccountCreate(payload)),
  );
  handlers.set('accounts.update', async (payload) => {
    const record = asRecord(payload);
    return ctx.engine.accounts.update(
      readString(record, 'id'),
      parseAccountUpdate(record['patch']),
    );
  });
  handlers.set('accounts.delete', async (payload) => {
    await ctx.engine.accounts.delete(readString(asRecord(payload), 'id'));
    return { deleted: true };
  });

  handlers.set('projects.list', async () => {
    const projects = ctx.engine.projects.list();
    return Promise.all(projects.map((project) => projectDto(ctx, project.id)));
  });
  handlers.set('projects.get', async (payload) =>
    projectDto(ctx, readString(asRecord(payload), 'id')),
  );
  handlers.set('projects.create', async (payload) => {
    const record = asRecord(payload);
    const accountId = readOptionalNullableString(record, 'accountId');
    if (accountId !== undefined && accountId !== null) {
      ctx.engine.accounts.get(accountId);
    }
    const goal = readOptionalString(record, 'goal');
    const frameworkId = readOptionalNullableString(record, 'frameworkId');
    const project = await ctx.engine.projects.create({
      title: readString(record, 'title'),
      ...(accountId === undefined ? {} : { accountId }),
      ...(goal === undefined ? {} : { goal }),
      ...(frameworkId === undefined ? {} : { frameworkId }),
    });
    return projectDto(ctx, project.id);
  });
  handlers.set('projects.updateStage', async (payload) => {
    const record = asRecord(payload);
    const project = await ctx.engine.projects.updateStage(
      readString(record, 'id'),
      readString(record, 'stage'),
    );
    return projectDto(ctx, project.id);
  });
  handlers.set('projects.delete', async (payload) => {
    await ctx.engine.projects.delete(readString(asRecord(payload), 'id'));
    return { deleted: true };
  });
  handlers.set('projects.openFolder', async (payload) => {
    const project = ctx.engine.projects.get(readString(asRecord(payload), 'id'));
    return { absolutePath: ctx.engine.workspace.resolveProjectPath(project.folderRelPath) };
  });
  handlers.set('projects.attachFramework', async (payload) => {
    const record = asRecord(payload);
    const frameworkId = readOptionalNullableString(record, 'frameworkId') ?? null;
    const factInputsRaw = record['factInputs'];
    let factInputs: Record<string, string> | undefined;
    if (factInputsRaw !== undefined) {
      factInputs = {};
      for (const [key, value] of Object.entries(asRecord(factInputsRaw))) {
        if (typeof value === 'string') {
          factInputs[key] = value;
        }
      }
    }
    const project = await ctx.engine.projects.attachFramework(readString(record, 'id'), {
      frameworkId,
      ...(factInputs === undefined ? {} : { factInputs }),
    });
    return projectDto(ctx, project.id);
  });

  handlers.set('script.read', async (payload) =>
    ctx.engine.projects.readScript(readString(asRecord(payload), 'projectId')),
  );
  handlers.set('script.save', async (payload) => {
    const record = asRecord(payload);
    const expected = readOptionalNullableString(record, 'expectedUpdatedAt');
    const originRaw = readOptionalString(record, 'origin');
    const origin: VersionOrigin | undefined =
      originRaw === 'ai' || originRaw === 'deai' || originRaw === 'import' || originRaw === 'human'
        ? originRaw
        : undefined;
    const label = readOptionalString(record, 'label');
    const forceSnapshot = readBoolean(record, 'forceSnapshot');
    return ctx.engine.projects.saveScript(readString(record, 'projectId'), {
      content: readText(record, 'content'),
      ...(expected === undefined ? {} : { expectedUpdatedAt: expected }),
      ...(origin === undefined ? {} : { origin }),
      ...(label === undefined ? {} : { label }),
      ...(forceSnapshot === undefined ? {} : { forceSnapshot }),
    });
  });
  handlers.set('script.versions', async (payload) =>
    ctx.engine.projects.listVersions(readString(asRecord(payload), 'projectId')),
  );
  handlers.set('script.readVersion', async (payload) => {
    const record = asRecord(payload);
    const content = await ctx.engine.projects.readVersion(
      readString(record, 'projectId'),
      readString(record, 'relPath'),
    );
    return { content };
  });
  handlers.set('script.applyVersion', async (payload) => {
    const record = asRecord(payload);
    return ctx.engine.projects.applyVersion(
      readString(record, 'projectId'),
      readString(record, 'relPath'),
    );
  });

  return handlers;
}
