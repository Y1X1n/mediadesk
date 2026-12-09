import type { IpcContext } from './context.js';
import { registerSettingsIpc } from './settings.js';
import { registerWorkspaceIpc } from './workspace.js';
import { registerCopilotIpc } from './copilot.js';
import { registerCreationIpc } from './creation.js';
import { registerMediaIpc } from './media.js';
import { registerPublishIpc } from './publish.js';
import { registerAnalyticsIpc } from './analytics.js';
import { registerPortalIpc } from './portal.js';
import { registerResolverDiscoverIpc } from './resolver-discover.js';
import { registerNewsCreatorsIpc } from './news-creators.js';
import { registerBreakdownIpc } from './breakdown.js';
import { registerTopicsIpc } from './topics.js';
import { registerCopyIpc } from './copy.js';
import { registerCardsIpc } from './cards.js';

export function registerIpc(ctx: IpcContext): void {
  registerSettingsIpc(ctx);
  registerWorkspaceIpc(ctx);
  registerCopilotIpc(ctx);
  registerCreationIpc(ctx);
  registerMediaIpc(ctx);
  registerPublishIpc(ctx);
  registerAnalyticsIpc(ctx);
  registerPortalIpc(ctx);
  registerResolverDiscoverIpc(ctx);
  registerNewsCreatorsIpc(ctx);
  registerBreakdownIpc(ctx);
  registerTopicsIpc(ctx);
  registerCopyIpc(ctx);
  registerCardsIpc(ctx);
}
