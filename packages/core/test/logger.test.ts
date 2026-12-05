import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { createLogger, redact, redactText } from '../src/logger.js';

const HOME = process.platform === 'win32' ? 'C:\\Users\\tester' : '/home/tester';
const HOME_PATH = join(HOME, 'media', 'a.mp4');

describe('logger 脱敏与双模式', () => {
  it('JSON 模式输出单行且脱敏', () => {
    const lines: string[] = [];
    const logger = createLogger({
      json: true,
      sink: (line) => lines.push(line),
      homeDir: HOME,
      now: () => new Date('2026-01-01T00:00:00.000Z'),
    });
    logger.info('signed', {
      api_key: 'sk-abcdefghijklmnopqrstuvwxyz123456',
      path: HOME_PATH,
      header: 'Bearer abc.def.ghi',
      nested: { token: 'plain-token' },
      jsonText: '{"api_key":"secret-value"}',
    });
    expect(lines).toHaveLength(1);
    const record = JSON.parse(lines[0] as string) as Record<string, unknown>;
    expect(record).toMatchObject({
      ts: '2026-01-01T00:00:00.000Z',
      level: 'info',
      event: 'signed',
    });
    const text = lines[0] as string;
    expect(text).not.toContain('sk-abcdefghijklmnopqrstuvwxyz123456');
    expect(text).not.toContain('plain-token');
    expect(text).not.toContain('secret-value');
    expect(text).not.toContain(HOME);
    expect(record['api_key']).toBe('[REDACTED]');
    expect(record['header']).toBe('Bearer ***');
  });

  it('人类模式脱敏并按级别过滤', () => {
    const lines: string[] = [];
    const logger = createLogger({
      json: false,
      sink: (line) => lines.push(line),
      homeDir: HOME,
      level: 'info',
    });
    logger.debug('debug-event');
    logger.warn('warn-event', { path: HOME_PATH });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('[warn]');
    expect(lines[0]).toContain('warn-event');
    expect(lines[0]).not.toContain(HOME);
  });

  it('redactText 处理已知密钥形态', () => {
    expect(redactText('token=sk-1234567890abcdefXYZ')).toBe('token=sk-***');
    expect(redactText('Authorization: Bearer abcdef')).toBe('Authorization: Bearer ***');
    expect(redactText('{"password":"hunter2"}')).toBe('{"password":"***"}');
    expect(redactText(HOME_PATH, HOME)).toBe(join('~', 'media', 'a.mp4'));
    expect(
      redactText('-----BEGIN PRIVATE KEY-----\nsecret\n-----END PRIVATE KEY-----'),
    ).toBe('[REDACTED_PRIVATE_KEY]');
  });

  it('redact 深度处理数组与对象且不抛异常', () => {
    expect(
      redact(
        {
          list: [
            { secret: 'x' },
            'sk-1234567890abcdefXYZ',
            '-----BEGIN RSA PRIVATE KEY-----\nkey\n-----END RSA PRIVATE KEY-----',
          ],
        },
        HOME,
      ),
    ).toEqual({
      list: [
        { secret: '[REDACTED]' },
        'sk-***',
        '[REDACTED_PRIVATE_KEY]',
      ],
    });
  });
});