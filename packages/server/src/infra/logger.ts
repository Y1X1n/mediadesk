const SECRET_KEY_PATTERN = /(api[_-]?key|apikey|key|token|secret|authorization|password|cookie)/i;
const MASK = '****';

function redactStringValue(input: string): string {
  let output = input;
  output = output.replace(/\bsk-[A-Za-z0-9_-]{6,}\b/g, `sk-${MASK}`);
  output = output.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, 'Bearer ****');
  output = output.replace(
    /([?&](?:api[_-]?key|key|token|access_token|refresh_token|secret)=)[^&\s]+/gi,
    `$1${MASK}`,
  );
  output = output.replace(/(https?:\/\/)[^/\s:@]+:[^/\s@]+@/gi, `$1****:****@`);
  return output;
}

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6) {
    return '[truncated]';
  }
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return redactStringValue(value);
  }
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redact(item, depth + 1));
  }
  if (typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      result[key] = SECRET_KEY_PATTERN.test(key) ? MASK : redact(child, depth + 1);
    }
    return result;
  }
  return '[unserializable]';
}

export function redactText(text: string): string {
  return redactStringValue(text);
}

type LogLevel = 'info' | 'warn' | 'error';

function write(level: LogLevel, message: string, meta?: unknown): void {
  const safeMessage = redactText(message);
  const safeMeta = meta === undefined ? undefined : redact(meta);
  const line = `[MediaDesk][${level}] ${new Date().toISOString()} ${safeMessage}`;
  if (level === 'error') {
    console.error(line, safeMeta ?? '');
    return;
  }
  if (level === 'warn') {
    console.warn(line, safeMeta ?? '');
    return;
  }
  console.info(line, safeMeta ?? '');
}

export const logger = {
  info: (message: string, meta?: unknown): void => write('info', message, meta),
  warn: (message: string, meta?: unknown): void => write('warn', message, meta),
  error: (message: string, meta?: unknown): void => write('error', message, meta),
};

export function maskKey(key: string | undefined): string {
  if (!key) {
    return '';
  }
  if (key.length <= 8) {
    return MASK;
  }
  return `${key.slice(0, 3)}${MASK}${key.slice(-4)}`;
}
