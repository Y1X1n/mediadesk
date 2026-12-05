import type { Command } from 'commander';
import type { Logger } from '@mediadesk/core';
import type { RootSource } from '@mediadesk/core';

export interface CommandContext {
  /** 已解析的绝对工作区根；存在性与可写性由命令自行检查。 */
  root: string;
  rootSource: RootSource;
  json: boolean;
  verbose: boolean;
  color: boolean;
  /** 命令名，例如 "sheet new"。 */
  command: string;
  env: NodeJS.ProcessEnv;
  logger: Logger;
}

export interface CommandResult {
  data?: unknown;
  warnings?: string[];
  /** 人类模式 stdout 摘要；未提供时打印 data 的 JSON。 */
  human?: string;
}

export type CommandRun = (
  argv: string[],
  ctx: CommandContext,
) => Promise<CommandResult | void> | CommandResult | void;

export interface CommandDefinition {
  /** 叶子路径，例如 ["sheet", "new"]；父组由加载器自动创建。 */
  path: string[];
  summary: string;
  /** 命令自定义选项（全局选项由 CLI 统一附加）。 */
  configure?: (cmd: Command) => void;
  run: CommandRun;
}

/** 命令文件的声明助手；加载器仍会做运行时形状校验。 */
export function defineCommand(definition: CommandDefinition): CommandDefinition {
  return definition;
}