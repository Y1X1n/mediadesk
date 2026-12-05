import { randomUUID } from 'node:crypto';
import { createLogger, resolveWorkspaceRoot, type LogLevel } from '@mediadesk/core';
import type { GlobalOptions } from './global-options.js';
import type { CommandContext } from './define.js';

export interface CreateContextOptions {
  command: string;
  options: GlobalOptions;
  env: NodeJS.ProcessEnv;
  color: boolean;
}

export function createCommandContext(options: CreateContextOptions): CommandContext {
  const resolved = resolveWorkspaceRoot({
    root: options.options.root,
    env: options.env,
  });
  const json = options.options.json ?? false;
  const verbose = options.options.verbose ?? false;
  const level: LogLevel = verbose ? 'debug' : 'info';
  const logger = createLogger({
    json,
    verbose,
    level,
    command: options.command,
    runId: randomUUID(),
  });
  return {
    root: resolved.root,
    rootSource: resolved.source,
    json,
    verbose,
    color: options.color,
    command: options.command,
    env: options.env,
    logger,
  };
}