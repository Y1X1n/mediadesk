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

function cell(item: RadarItem, column: Column): string {
  const value: unknown = column === 'like_fan_ratio' ? item.like_fan_ratio : item[column];
  if (value === null || value === undefined || value === '') {
    return 'N/A';
  }
  return String(value);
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
