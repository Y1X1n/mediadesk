import type { Command } from 'commander';

export interface GlobalOptions {
  root?: string;
  json?: boolean;
  verbose?: boolean;
  color?: boolean;
}

const GLOBAL_DESCRIPTIONS = {
  root: '工作区根目录（默认 MEDIADESK_ROOT 或 ~/.mediadesk/workspace）',
  json: 'stdout 输出单行 JSON envelope',
  verbose: '输出更多诊断信息',
  color: '禁用彩色输出',
} as const;

/** 在根程序与每个叶子命令上挂载同一组全局选项，保证选项可放在命令前后。 */
export function addGlobalOptions(command: Command): Command {
  return command
    .option('--root <dir>', GLOBAL_DESCRIPTIONS.root)
    .option('--json', GLOBAL_DESCRIPTIONS.json)
    .option('--verbose', GLOBAL_DESCRIPTIONS.verbose)
    .option('--no-color', GLOBAL_DESCRIPTIONS.color);
}