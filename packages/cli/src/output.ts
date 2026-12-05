import process from 'node:process';
import { MdeskError } from '@mediadesk/core';
import type { CommandResult } from './define.js';

export interface SuccessEnvelope {
  ok: true;
  command: string;
  version: string;
  data: unknown;
  warnings: string[];
}

export interface FailureEnvelope {
  ok: false;
  command: string;
  version: string;
  error: {
    code: string;
    message: string;
    remediation?: string;
    details?: unknown;
  };
  warnings: string[];
}

export function buildSuccessEnvelope(
  command: string,
  version: string,
  result: CommandResult | void,
): SuccessEnvelope {
  return {
    ok: true,
    command,
    version,
    data: result?.data ?? null,
    warnings: result?.warnings ?? [],
  };
}

export function writeJsonLine(envelope: SuccessEnvelope | FailureEnvelope): void {
  process.stdout.write(`${JSON.stringify(envelope)}\n`);
}

function writeWarnings(warnings: string[]): void {
  for (const warning of warnings) {
    process.stderr.write(`警告: ${warning}\n`);
  }
}

export interface EmitSuccessOptions {
  json: boolean;
  command: string;
  version: string;
  result: CommandResult | void;
}

export function emitSuccess(options: EmitSuccessOptions): void {
  const result = options.result ?? {};
  const warnings = result.warnings ?? [];
  if (options.json) {
    writeJsonLine(buildSuccessEnvelope(options.command, options.version, result));
    writeWarnings(warnings);
    return;
  }
  writeWarnings(warnings);
  if (result.human !== undefined && result.human.length > 0) {
    process.stdout.write(`${result.human}\n`);
  } else if (result.data !== undefined) {
    process.stdout.write(`${JSON.stringify(result.data, null, 2)}\n`);
  }
}

export interface EmitFailureOptions {
  json: boolean;
  verbose: boolean;
  command: string;
  version: string;
  error: MdeskError;
  warnings?: string[];
}

export function emitFailure(options: EmitFailureOptions): void {
  const warnings = options.warnings ?? [];
  if (options.json) {
    const envelope: FailureEnvelope = {
      ok: false,
      command: options.command,
      version: options.version,
      error: {
        code: options.error.code,
        message: options.error.message,
        ...(options.error.remediation === undefined
          ? {}
          : { remediation: options.error.remediation }),
        ...(options.error.details === undefined ? {} : { details: options.error.details }),
      },
      warnings,
    };
    writeJsonLine(envelope);
    writeWarnings(warnings);
    process.stderr.write(`[${options.error.code}] ${options.error.message}\n`);
    return;
  }
  writeWarnings(warnings);
  process.stderr.write(`错误 [${options.error.code}]: ${options.error.message}\n`);
  if (options.error.remediation !== undefined) {
    process.stderr.write(`建议: ${options.error.remediation}\n`);
  }
  if (options.verbose && options.error.details !== undefined) {
    process.stderr.write(`详情: ${JSON.stringify(options.error.details, null, 2)}\n`);
  }
}