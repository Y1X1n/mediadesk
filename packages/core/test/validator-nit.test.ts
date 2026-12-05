import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseProviders } from '../src/schema/providers.js';

function providersFixture(): Record<string, unknown> {
  return JSON.parse(
    readFileSync(new URL('./fixtures/providers.valid.json', import.meta.url), 'utf8'),
  ) as Record<string, unknown>;
}

describe('providers base_url ${ENV}', () => {
  it('允许整值 ${ENV} 占位', () => {
    const providers = providersFixture();
    const channels = providers['auth_channels'] as Record<string, Record<string, unknown>>;
    channels['compat_api']!['base_url'] = '${BASE_URL}';
    expect(parseProviders(providers).auth_channels['compat_api']?.base_url).toBe(
      '${BASE_URL}',
    );
  });
});