import type { RadarItem } from '@mediadesk/core';

export const RADAR_CSV_COLUMNS = [
  'radar_item_id',
  'source',
  'source_kind',
  'form',
  'url',
  'author',
  'title',
  'followers',
  'likes',
  'saves',
  'plays',
  'like_fan_ratio',
  'published_at',
  'imported_at',
  'license',
] as const;

type Column = (typeof RADAR_CSV_COLUMNS)[number];

const FORMULA_PREFIX = /^[=+\-@\t\r]/;

/** 防 CSV 公式注入：以 = + - @ / Tab / CR 开头时前置单引号，保留正常文本。 */
export function neutralizeFormula(value: string): string {
  return FORMULA_PREFIX.test(value) ? `'${value}` : value;
}

function cell(item: RadarItem, column: Column): string {
  const value: unknown = column === 'like_fan_ratio' ? item.like_fan_ratio : item[column];
  if (value === null || value === undefined || value === '') {
    return 'N/A';
  }
  return neutralizeFormula(String(value));
}

function quote(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

/** 雷达 CSV：UTF-8 BOM、固定列、空值 N/A；只含元数据，不含正文/成片。 */
export function radarItemsToCsv(items: readonly RadarItem[]): string {
  const header = RADAR_CSV_COLUMNS.join(',');
  const rows = items.map((item) => RADAR_CSV_COLUMNS.map((column) => quote(cell(item, column))).join(','));
  return `${String.fromCharCode(0xfeff)}${[header, ...rows].join(String.fromCharCode(10))}${String.fromCharCode(10)}`;
}
