import type { IpcContext } from './context.js';
import { registerSettingsIpc } from './settings.js';
import { registerWorkspaceIpc } from './workspace.js';
import { registerCopilotIpc } from './copilot.js';
import { registerCreationIpc } from './creation.js';

export function registerIpc(ctx: IpcContext): void {
  registerSettingsIpc(ctx);
  registerWorkspaceIpc(ctx);
  registerCopilotIpc(ctx);
  registerCreationIpc(ctx);
}
