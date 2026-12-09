import type { CopilotEvent, CopilotPageContext } from '@mediadesk/engine';
import { MediaDeskError } from '@mediadesk/engine';
import { IPC } from '../../shared/types.js';
import type { IpcContext } from './context.js';
import {
  asRecord,
  handle,
  readOptionalNullableString,
  readOptionalString,
  readString,
} from './util.js';

function parsePageContext(raw: unknown): CopilotPageContext {
  const record = asRecord(raw);
  const projectId = readOptionalNullableString(record, 'projectId');
  const accountId = readOptionalNullableString(record, 'accountId');
  return {
    page: readString(record, 'page'),
    ...(projectId === undefined ? {} : { projectId }),
    ...(accountId === undefined ? {} : { accountId }),
  };
}

export function registerCopilotIpc(ctx: IpcContext): void {
  handle(IPC.copilotStartSession, async (payload) => {
    if (payload === undefined || payload === null) {
      return ctx.getEngine().copilot.startSession({});
    }
    const record = asRecord(payload);
    const projectId = readOptionalNullableString(record, 'projectId');
    const title = readOptionalString(record, 'title');
    return ctx.getEngine().copilot.startSession({
      ...(projectId === undefined ? {} : { projectId }),
      ...(title === undefined ? {} : { title }),
    });
  });

  handle(IPC.copilotSessions, async (payload) => {
    if (payload === undefined || payload === null) {
      return ctx.getEngine().copilot.listSessions();
    }
    const record = asRecord(payload);
    return ctx.getEngine().copilot.listSessions(readOptionalNullableString(record, 'projectId'));
  });

  handle(IPC.copilotHistory, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().copilot.history(readString(record, 'sessionId'));
  });

  handle(IPC.copilotSend, async (payload) => {
    const record = asRecord(payload);
    const sessionId = readString(record, 'sessionId');
    const text = readString(record, 'text');
    if (
      !ctx
        .getEngine()
        .copilot.listSessions()
        .some((session) => session.id === sessionId)
    ) {
      throw new MediaDeskError('ERR_NOT_FOUND', `会话不存在：${sessionId}`);
    }
    const pageContext = parsePageContext(record['pageContext']);
    await ctx.getEngine().copilot.send({ sessionId, text, pageContext }, (event: CopilotEvent) => {
      const win = ctx.getWindow();
      if (win !== undefined && !win.isDestroyed()) {
        win.webContents.send(IPC.copilotEvent, event);
      }
    });
    return { completed: true };
  });

  handle(IPC.copilotAbort, async (payload) => {
    const record = asRecord(payload);
    return { aborted: ctx.getEngine().copilot.abort(readString(record, 'sessionId')) };
  });
}
