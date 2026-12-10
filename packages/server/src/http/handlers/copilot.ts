import { MediaDeskError } from '../../infra/errors.js';
import type { CopilotPageContext } from '../../prompts/copilot.js';
import type { AppContext } from '../context.js';
import { asRecord, readOptionalNullableString, readOptionalString, readString } from './util.js';
import type { LegacyHandler } from './settings.js';

export function parsePageContext(raw: unknown): CopilotPageContext {
  const record = asRecord(raw);
  const projectId = readOptionalNullableString(record, 'projectId');
  const accountId = readOptionalNullableString(record, 'accountId');
  return {
    page: readString(record, 'page'),
    ...(projectId === undefined ? {} : { projectId }),
    ...(accountId === undefined ? {} : { accountId }),
  };
}

export function createCopilotHandlers(ctx: AppContext): Map<string, LegacyHandler> {
  const handlers = new Map<string, LegacyHandler>();
  handlers.set('copilot.startSession', async (payload) => {
    if (payload === undefined || payload === null) {
      return ctx.engine.copilot.startSession({});
    }
    const record = asRecord(payload);
    const projectId = readOptionalNullableString(record, 'projectId');
    const title = readOptionalString(record, 'title');
    return ctx.engine.copilot.startSession({
      ...(projectId === undefined ? {} : { projectId }),
      ...(title === undefined ? {} : { title }),
    });
  });
  handlers.set('copilot.sessions', async (payload) => {
    if (payload === undefined || payload === null) {
      return ctx.engine.copilot.listSessions();
    }
    return ctx.engine.copilot.listSessions(
      readOptionalNullableString(asRecord(payload), 'projectId'),
    );
  });
  handlers.set('copilot.history', async (payload) =>
    ctx.engine.copilot.history(readString(asRecord(payload), 'sessionId')),
  );
  handlers.set('copilot.abort', async (payload) => {
    const sessionId = readString(asRecord(payload), 'sessionId');
    return { aborted: ctx.engine.copilot.abort(sessionId) };
  });
  handlers.set('copilot.assertSession', async (payload) => {
    const sessionId = readString(asRecord(payload), 'sessionId');
    if (!ctx.engine.copilot.listSessions().some((session) => session.id === sessionId)) {
      throw new MediaDeskError('ERR_NOT_FOUND', `会话不存在：${sessionId}`);
    }
    return { exists: true };
  });
  return handlers;
}
