import process from 'node:process';
import { homedir } from 'node:os';
import { MdeskError, redact, redactText } from '@mediadesk/core';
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

function sanitizeString(value: string, root: string | undefined): string {
  const homeDir = homedir();
  let text = redactText(value, homeDir);
  if (root !== undefined && root.length > 0) {
    const homeRelativeRoot = root.startsWith(homeDir)
      ? `~${root.slice(homeDir.length)}`
      : root;
    text = text.split(root).join('<root>');
    if (homeRelativeRoot !== root) {
      text = text.split(homeRelativeRoot).join('<root>');
    }
  }
  text = text.replace(/\b[A-Za-z]:[\\/][^\s"'<>]+/g, '<path>');
  text = text.replace(/(^|[\s"'(=])\/(?:[^\s"'<>\\]+)/g, '$1<path>');
  return text;
}

function sanitizeValue(value: unknown, root: string | undefined, depth = 0): unknown {
  if (depth > 8) {
    return '[Truncated]';
  }
  if (typeof value === 'string') {
    return sanitizeString(value, root);
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, root, depth + 1));
  }
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(source)) {
      output[sanitizeString(key, root)] = sanitizeValue(item, root, depth + 1);
    }
    return output;
  }
  return value;
}

/** 输出前统一脱敏：密钥、Bearer、私钥、家目录、工作区根与其它绝对路径。 */
export function sanitizeForOutput(value: unknown, root?: string): unknown {
  return sanitizeValue(redact(value), root);
}

export function buildSuccessEnvelope(
  command: string,
  version: string,
  result: CommandResult | void,
  root?: string,
): SuccessEnvelope {
  const warnings = (result?.warnings ?? []).map((warning) =>
    sanitizeString(warning, root),
  );
  return {
    ok: true,
    command: sanitizeString(command, root),
    version,
    data: sanitizeForOutput(result?.data ?? null, root),
    warnings,
  };
}

export function writeJsonLine(envelope: SuccessEnvelope | FailureEnvelope): void {
  process.stdout.write(`${JSON.stringify(envelope)}\n`);
}

function writeWarnings(warnings: string[], root?: string): void {
  for (const warning of warnings) {
    process.stderr.write(`警告: ${sanitizeString(warning, root)}\n`);
  }
}

export interface EmitSuccessOptions {
  json: boolean;
  command: string;
  version: string;
  result: CommandResult | void;
  root?: string;
}

export function emitSuccess(options: EmitSuccessOptions): void {
  const result = options.result ?? {};
  const warnings = result.warnings ?? [];
  if (options.json) {
    writeJsonLine(buildSuccessEnvelope(options.command, options.version, result, options.root));
    writeWarnings(warnings, options.root);
    return;
  }
  writeWarnings(warnings, options.root);
  if (result.human !== undefined && result.human.length > 0) {
    process.stdout.write(`${sanitizeString(result.human, options.root)}\n`);
  } else if (result.data !== undefined) {
    process.stdout.write(
      `${JSON.stringify(sanitizeForOutput(result.data, options.root), null, 2)}\n`,
    );
  }
}

export interface EmitFailureOptions {
  json: boolean;
  verbose: boolean;
  command: string;
  version: string;
  error: MdeskError;
  root?: string;
  warnings?: string[];
}

export function emitFailure(options: EmitFailureOptions): void {
  const warnings = (options.warnings ?? []).map((warning) =>
    sanitizeString(warning, options.root),
  );
  const message = sanitizeString(options.error.message, options.root);
  const remediation =
    options.error.remediation === undefined
      ? undefined
      : sanitizeString(options.error.remediation, options.root);
  const details =
    options.error.details === undefined
      ? undefined
      : sanitizeForOutput(options.error.details, options.root);
  if (options.json) {
    const envelope: FailureEnvelope = {
      ok: false,
      command: sanitizeString(options.command, options.root),
      version: options.version,
      error: {
        code: options.error.code,
        message,
        ...(remediation === undefined ? {} : { remediation }),
        ...(details === undefined ? {} : { details }),
      },
      warnings,
    };
    writeJsonLine(envelope);
    writeWarnings(warnings, options.root);
    process.stderr.write(`[${options.error.code}] ${message}\n`);
    return;
  }
  writeWarnings(warnings, options.root);
  process.stderr.write(`错误 [${options.error.code}]: ${message}\n`);
  if (remediation !== undefined) {
    process.stderr.write(`建议: ${remediation}\n`);
  }
  if (options.verbose && details !== undefined) {
    process.stderr.write(`详情: ${JSON.stringify(details, null, 2)}\n`);
  }
}