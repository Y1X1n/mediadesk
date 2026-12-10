import type { AppContext } from '../context.js';
import { createAnalyticsHandlers } from './analytics.js';
import { createBrowserHandlers } from './browser.js';
import { createCopilotHandlers } from './copilot.js';
import { createCopyHandlers, createCardsHandlers } from './copy-cards.js';
import { createBreakdownHandlers, createCreatorHandlers, createTopicHandlers } from './creators.js';
import { createCreationHandlers } from './creation.js';
import { createMediaHandlers } from './media.js';
import { createPortalHandlers } from './portal.js';
import { createPublishHandlers } from './publish.js';
import { createResearchHandlers } from './research.js';
import { createSettingsHandlers, type LegacyHandler } from './settings.js';
import { createWorkspaceHandlers } from './workspace.js';

export type { LegacyHandler } from './settings.js';

export function createLegacyHandlers(ctx: AppContext): Map<string, LegacyHandler> {
  const handlers = new Map<string, LegacyHandler>();
  for (const source of [
    createSettingsHandlers(ctx),
    createWorkspaceHandlers(ctx),
    createCopilotHandlers(ctx),
    createBrowserHandlers(ctx),
    createCreationHandlers(ctx),
    createResearchHandlers(ctx),
    createCreatorHandlers(ctx),
    createBreakdownHandlers(ctx),
    createTopicHandlers(ctx),
    createMediaHandlers(ctx),
    createPublishHandlers(ctx),
    createAnalyticsHandlers(ctx),
    createPortalHandlers(ctx),
    createCopyHandlers(ctx),
    createCardsHandlers(ctx),
  ]) {
    for (const [key, handler] of source) {
      if (handlers.has(key)) {
        throw new Error(`重复的 API 处理器：${key}`);
      }
      handlers.set(key, handler);
    }
  }
  return handlers;
}
