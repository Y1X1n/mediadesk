import { homedir } from 'node:os';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export type LogFields = Record<string, unknown>;

export interface LoggerOptions {
  /** true 时输出单行 JSON（JSONL），false 时输出人类可读行。 */
  json?: boolean;
  /** 记录 debug 级事件（--verbose）。 */
  verbose?: boolean;
  /** 最低输出级别，默认 info。 */
  level?: LogLevel;
  /** 输出目标；默认写 stderr，保证 --json 时 stdout 只有 envelope。 */
  sink?: (line: string) => void;
  /** 用于把家目录脱敏为 ~；默认 os.homedir()。 */
  homeDir?: string;
  /** 时钟注入（测试用）。 */
  now?: () => Date;
  runId?: string;
  command?: string;
  fields?: LogFields;
}

export interface Logger {
  debug(event: string, fields?: LogFields): void;
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
  child(fields: LogFields): Logger;
}

const SENSITIVE_KEY = /(?:^|_)(?:api_?key|token|secret|password|authorization)$/i;
const SK_TOKEN = /sk-[A-Za-z0-9_-]{16,}/g;
const BEARER = /Bearer\s+[A-Za-z0-9._~+/=-]+/gi;
const JSON_SECRET = /("(?:api_?key|token|secret|password)"\s*:\s*)"[^"]*"/gi;
const PRIVATE_KEY =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g;
const MAX_DEPTH = 6;

export function redactText(input: string, homeDir: string = homedir()): string {
  let out = input
    .replace(SK_TOKEN, 'sk-***')
    .replace(BEARER, 'Bearer ***')
    .replace(JSON_SECRET, '$1"***"')
    .replace(PRIVATE_KEY, '[REDACTED_PRIVATE_KEY]');
  if (homeDir.length > 2) {
    out = out.split(homeDir).join('~');
    const windowsHome = homeDir.replaceAll('\\', '\\\\');
    if (windowsHome !== homeDir) {
      out = out.split(windowsHome).join('~');
    }
  }
  return out;
}

function redactField(key: string, value: unknown, homeDir: string): unknown {
  if (SENSITIVE_KEY.test(key) && typeof value === 'string' && !/^\$\{.*\}$/.test(value)) {
    return '[REDACTED]';
  }
  return redactValue(value, homeDir);
}

function redactValue(value: unknown, homeDir: string, depth = 0): unknown {
  if (depth > MAX_DEPTH) {
    return '[Truncated]';
  }
  if (typeof value === 'string') {
    return redactText(value, homeDir);
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, homeDir, depth + 1));
  }
  const source = value as Record<string, unknown>;
  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(source)) {
    if (SENSITIVE_KEY.test(key) && typeof item === 'string' && !/^\$\{.*\}$/.test(item)) {
      output[key] = '[REDACTED]';
      continue;
    }
    output[key] = redactValue(item, homeDir, depth + 1);
  }
  return output;
}

/** 深度脱敏任意值（日志、错误 details 输出前使用）。 */
export function redact(value: unknown, homeDir: string = homedir()): unknown {
  try {
    return redactValue(value, homeDir);
  } catch {
    return '[Unserializable]';
  }
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const json = options.json ?? false;
  const verbose = options.verbose ?? false;
  const level = options.level ?? (verbose ? 'debug' : 'info');
  const homeDir = options.homeDir ?? homedir();
  const now = options.now ?? (() => new Date());
  const sink = options.sink ?? ((line: string) => process.stderr.write(`${line}\n`));
  const baseFields: LogFields = { ...options.fields };
  if (options.runId !== undefined) {
    baseFields['run_id'] = options.runId;
  }
  if (options.command !== undefined) {
    baseFields['command'] = options.command;
  }

  const write = (recordLevel: LogLevel, event: string, fields: LogFields): void => {
    if (LEVEL_WEIGHT[recordLevel] < LEVEL_WEIGHT[level]) {
      return;
    }
    try {
      const merged = { ...baseFields, ...fields };
      if (json) {
        const record: Record<string, unknown> = {
          ts: now().toISOString(),
          level: recordLevel,
          event,
        };
        for (const [key, value] of Object.entries(merged)) {
          record[key] = redactField(key, value, homeDir);
        }
        sink(JSON.stringify(record));
        return;
      }
      const parts = [`[${recordLevel}]`, event];
      for (const [key, value] of Object.entries(merged)) {
        const redacted = redactField(key, value, homeDir);
        parts.push(`${key}=${typeof redacted === 'string' ? redacted : JSON.stringify(redacted)}`);
      }
      sink(parts.join(' '));
    } catch {
      // 日志失败不得影响命令主流程。
    }
  };

  const logger: Logger = {
    debug: (event, fields = {}) => write('debug', event, fields),
    info: (event, fields = {}) => write('info', event, fields),
    warn: (event, fields = {}) => write('warn', event, fields),
    error: (event, fields = {}) => write('error', event, fields),
    child: (fields) => createLogger({ ...options, fields: { ...baseFields, ...fields } }),
  };
  return logger;
}