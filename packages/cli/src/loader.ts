import process from 'node:process';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MdeskError } from '@mediadesk/core';
import type { CommandDefinition } from './define.js';

const DEFAULT_COMMANDS_DIR = fileURLToPath(new URL('./commands/', import.meta.url));
const VALID_SEGMENT = /^[a-z][a-z0-9_-]*$/;

export const COMMAND_DIR_ENV = 'MEDIADESK_COMMAND_DIR';

export interface LoadCommandsOptions {
  /** 覆盖命令目录；默认 dist/commands，可用 MEDIADESK_COMMAND_DIR 覆盖。 */
  dir?: string;
}

function isCommandFile(name: string): boolean {
  return (
    name.endsWith('.command.js') && !name.includes('.test.') && !name.startsWith('_')
  );
}

function invalid(file: string, reason: string): MdeskError {
  return new MdeskError('MD_COMMAND_INVALID', `命令文件形状非法: ${file}（${reason}）`, {
    remediation: '每个 *.command.js 必须导出 command: { path, summary, run }',
    details: { file, reason },
  });
}

function validateDefinition(value: unknown, file: string): asserts value is CommandDefinition {
  if (typeof value !== 'object' || value === null) {
    throw invalid(file, 'missing named export "command"');
  }
  const definition = value as Partial<CommandDefinition>;
  if (!Array.isArray(definition.path) || definition.path.length === 0) {
    throw invalid(file, 'path must be a non-empty string array');
  }
  for (const segment of definition.path) {
    if (typeof segment !== 'string' || !VALID_SEGMENT.test(segment)) {
      throw invalid(file, `invalid path segment: ${String(segment)}`);
    }
  }
  if (typeof definition.summary !== 'string' || definition.summary.length === 0) {
    throw invalid(file, 'summary must be a non-empty string');
  }
  if (typeof definition.run !== 'function') {
    throw invalid(file, 'run must be a function');
  }
  if (definition.configure !== undefined && typeof definition.configure !== 'function') {
    throw invalid(file, 'configure must be a function when provided');
  }
}

/**
 * 扫描命令目录、动态 import 每个 *.command.js，按文件名排序。
 * 重复叶子路径在启动时报错（退出码 6），禁止集中注册表。
 */
export async function loadCommands(options: LoadCommandsOptions = {}): Promise<CommandDefinition[]> {
  const dir = options.dir ?? process.env[COMMAND_DIR_ENV] ?? DEFAULT_COMMANDS_DIR;
  let names: string[];
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    names = entries
      .filter((entry) => entry.isFile() && isCommandFile(entry.name))
      .map((entry) => entry.name)
      .sort((left, right) => left.localeCompare(right, 'en'));
  } catch (error) {
    throw new MdeskError('MD_COMMAND_INVALID', '命令目录不可读', {
      cause: error,
      remediation: `检查 ${COMMAND_DIR_ENV} 或重新构建（pnpm build）`,
      details: { env: COMMAND_DIR_ENV },
    });
  }

  const definitions: CommandDefinition[] = [];
  const seen = new Map<string, string>();
  for (const name of names) {
    const moduleUrl = pathToFileURL(join(dir, name)).href;
    const loaded = (await import(moduleUrl)) as { command?: unknown };
    validateDefinition(loaded.command, name);
    const definition = loaded.command;
    const key = definition.path.join('/');
    const previous = seen.get(key);
    if (previous !== undefined) {
      throw new MdeskError(
        'MD_COMMAND_DUPLICATE',
        `命令叶子路径重复: ${key}（${previous} 与 ${name}）`,
        {
          remediation: '确保每个 *.command.js 只声明唯一叶子路径',
          details: { path: definition.path, first: previous, second: name },
        },
      );
    }
    seen.set(key, name);
    definitions.push(definition);
  }
  return definitions;
}