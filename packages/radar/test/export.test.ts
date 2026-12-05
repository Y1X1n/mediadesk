import { describe, expect, it } from 'vitest';
import { radarItemsToCsv, RADAR_CSV_COLUMNS } from '../src/export.js';
import { parseRadarItem } from '@mediadesk/core';

function item(overrides: Record<string, unknown> = {}) {
  return parseRadarItem({
    schema_version: 1,
    radar_item_id: 'r_aaaaaaaa',
    source: 'user_import',
    source_kind: 'user_import',
    form: 'post',
    url: 'https://example.com/a',
    author: 'owner',
    title: '标题,含逗号',
    excerpt: '',
    followers: 1000,
    likes: 100,
    saves: null,
    plays: null,
    like_fan_ratio: 0.1,
    published_at: null,
    tags: [],
    license: 'user_owned',
    status: 'new',
    imported_at: '2026-01-02T00:00:00.000Z',
    ...overrides,
  });
}

describe('radar CSV 导出', () => {
  it('BOM、固定列、N/A、引号转义', () => {
    const csv = radarItemsToCsv([item(), item({ radar_item_id: 'r_bbbbbbbb', followers: null, likes: null, like_fan_ratio: null })]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.replace(String.fromCharCode(0xfeff), '').trim().split(String.fromCharCode(10));
    expect(lines[0]).toBe(RADAR_CSV_COLUMNS.join(','));
    expect(lines[1]).toContain('"标题,含逗号"');
    expect(lines[1]).toContain('"N/A"');
    expect(lines[2]).toContain('"N/A"');
    expect(lines).toHaveLength(3);
  });
});
