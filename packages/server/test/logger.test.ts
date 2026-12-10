import { describe, expect, test } from 'vitest';
import { maskKey, redact, redactText } from '../src/infra/logger.js';

describe('日志脱敏', () => {
  test('对象中的 camelCase 与 snake_case 凭据字段被遮盖', () => {
    const redacted = redact({
      apiKey: 'sk-1234567890abcdef',
      openai_api_key: 'sk-openai-secret',
      authorization: 'Bearer abcdefghijklmn',
      nested: { appSecret: 'wechat-secret', app_secret: 'wechat-secret-2' },
      safe: 'visible',
    }) as Record<string, unknown>;
    expect(redacted['apiKey']).toBe('****');
    expect(redacted['openai_api_key']).toBe('****');
    expect(redacted['authorization']).toBe('****');
    expect((redacted['nested'] as Record<string, unknown>)['appSecret']).toBe('****');
    expect(redacted['safe']).toBe('visible');
  });

  test('字符串中的 sk-、Bearer 与 URL 凭据被脱敏', () => {
    const text =
      'key=sk-1234567890abcdef Bearer abcdefghijklmnop https://user:pass@example.com/x?token=abc123&x=1';
    const safe = redactText(text);
    expect(safe).not.toContain('sk-1234567890abcdef');
    expect(safe).not.toContain('abcdefghijklmnop');
    expect(safe).not.toContain('user:pass');
    expect(safe).not.toContain('token=abc123');
    expect(safe).toContain('x=1');
  });

  test('密钥遮罩只保留头尾', () => {
    expect(maskKey('sk-1234567890abcdef')).toBe('sk-****cdef');
    expect(maskKey('short')).toBe('****');
    expect(maskKey(undefined)).toBe('');
  });
});
