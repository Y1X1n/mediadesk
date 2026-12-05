#!/usr/bin/env node
import process from 'node:process';
import { readFileSync } from 'node:fs';
import { Command, CommanderError } from 'commander';
import { MdeskError, resolveWorkspaceRoot, toMdeskError } from '@mediadesk/core';
import type { CommandDefinition, CommandResult } from './define.js';
import { loadCommands } from './loader.js';
import { addGlobalOptions, type GlobalOptions } from './global-options.js';
import { createCommandContext } from './context.js';
import { emitFailure, emitSuccess } from './output.js';

export const CLI_VERSION: string = (
  JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    version: string;
  }
).version;

function hasFlag(argv: string[], flag: string): boolean {
  return argv.includes(flag);
}

function guessCommand(argv: string[]): string {
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === undefined) {
      break;
    }
    if (token === '--root') {
      index += 1;
      continue;
    }
    if (token.startsWith('-')) {
      continue;
    }
    return token;
  }
  return '';
}

function rootFromArgv(argv: string[]): string | undefined {
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--root') {
      return argv[index + 1];
    }
    if (token !== undefined && token.startsWith('--root=')) {
      return token.slice('--root='.length);
    }
  }
  return undefined;
}

function buildProgram(): Command {
  const program = new Command();
  program
    .name('mdesk')
    .description('DSH-MediaDesk 命令行（Sprint 1 骨架）')
    .version(CLI_VERSION, '--version', '输出版本号')
    .allowExcessArguments(false)
    .exitOverride();
  addGlobalOptions(program);
  return program;
}

function ensureGroup(root: Command, segments: string[]): Command {
  let current = root;
  const traversed: string[] = [];
  for (const segment of segments) {
    traversed.push(segment);
    const existing = current.commands.find((candidate) => candidate.name() === segment);
    if (existing === undefined) {
      const group = new Command(segment)
        .description(`${segment} 命令组`)
        .allowExcessArguments(false)
        .exitOverride();
      addGlobalOptions(group);
      group.action(async () => {
        throw new MdeskError(
          'MD_USAGE',
          `命令组 ${traversed.join(' ')} 缺少子命令`,
          {
            exitCode: 2,
            remediation: `运行 mdesk ${traversed.join(' ')} --help 查看可用子命令`,
          },
        );
      });
      current.addCommand(group);
      current = group;
      continue;
    }
    current = existing;
  }
  return current;
}

function suppressCommanderDiagnostics(command: Command): void {
  command.configureOutput({ writeErr: () => undefined });
  for (const child of command.commands) {
    suppressCommanderDiagnostics(child);
  }
}

function registerCommands(
  program: Command,
  definitions: CommandDefinition[],
  argv: string[],
  env: NodeJS.ProcessEnv,
  onInvoke: (command: string) => void,
): void {
  for (const definition of definitions) {
    const leaf = new Command(definition.path.at(-1) as string);
    leaf.description(definition.summary).allowExcessArguments(false).exitOverride();
    addGlobalOptions(leaf);
    definition.configure?.(leaf);
    leaf.action(async (...actionArgs: unknown[]) => {
      const command = actionArgs.at(-1) as Command;
      const options = command.optsWithGlobals() as GlobalOptions;
      onInvoke(definition.path.join(' '));
      const ctx = createCommandContext({
        command: definition.path.join(' '),
        options,
        env,
        color: !hasFlag(argv, '--no-color'),
      });
      const result: CommandResult | void = await definition.run(command.args, ctx);
      emitSuccess({
        json: ctx.json,
        command: ctx.command,
        version: CLI_VERSION,
        root: ctx.root,
        result,
      });
    });
    ensureGroup(program, definition.path.slice(0, -1)).addCommand(leaf);
  }
}

export interface RunCliOptions {
  argv?: string[];
  env?: NodeJS.ProcessEnv;
}

export async function runCli(options: RunCliOptions = {}): Promise<number> {
  const argv = options.argv ?? process.argv.slice(2);
  const env = options.env ?? process.env;
  const json = hasFlag(argv, '--json');
  const verbose = hasFlag(argv, '--verbose');
  let command = guessCommand(argv);
  const rootForOutput = resolveWorkspaceRoot({ root: rootFromArgv(argv), env }).root;
  const program = buildProgram();

  try {
    const definitions = await loadCommands();
    registerCommands(program, definitions, argv, env, (invoked) => {
      command = invoked;
    });
    suppressCommanderDiagnostics(program);
    if (
      guessCommand(argv) === '' &&
      !hasFlag(argv, '--help') &&
      !hasFlag(argv, '-h') &&
      !hasFlag(argv, '--version')
    ) {
      if (json) {
        program.configureOutput({
          writeOut: (text) => process.stderr.write(text),
        });
      }
      program.outputHelp();
      return 0;
    }
    await program.parseAsync(argv, { from: 'user' });
    return 0;
  } catch (error) {
    if (error instanceof CommanderError) {
      if (
        error.code === 'commander.helpDisplayed' ||
        error.code === 'commander.help' ||
        error.code === 'commander.version'
      ) {
        return 0;
      }
      const detail = error.message.replace(/^error:\s*/i, '').trim();
      const usage = new MdeskError('MD_USAGE', `命令用法错误: ${detail}`, {
        exitCode: 2,
        remediation: '运行 mdesk --help 查看可用命令与参数',
        details: { commanderCode: error.code },
      });
      emitFailure({
        json,
        verbose,
        command,
        version: CLI_VERSION,
        root: rootForOutput,
        error: usage,
      });
      return 2;
    }
    const mdeskError = toMdeskError(error);
    emitFailure({
      json,
      verbose,
      command,
      version: CLI_VERSION,
      root: rootForOutput,
      error: mdeskError,
    });
    return mdeskError.exitCode;
  }
}

const exitCode = await runCli({
  env: process.env,
});
process.exitCode = exitCode;