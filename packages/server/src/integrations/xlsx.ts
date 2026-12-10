import { readZip, zipEntryText } from '../infra/zip-read.js';

function decodeXml(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_match, dec: string) => String.fromCodePoint(Number(dec)));
}

function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/i.exec(ref)?.[0] ?? 'A';
  let index = 0;
  for (const letter of letters.toUpperCase()) {
    index = index * 26 + (letter.charCodeAt(0) - 64);
  }
  return index - 1;
}

function sharedStrings(xml: string | null): string[] {
  if (xml === null) {
    return [];
  }
  return [...xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((match) => {
    const inner = match[1] ?? '';
    return decodeXml(
      [...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((text) => text[1] ?? '').join(''),
    );
  });
}

function firstSheetPath(entries: Map<string, Uint8Array>): string {
  const workbook = zipEntryText(entries, 'xl/workbook.xml');
  const rels = zipEntryText(entries, 'xl/_rels/workbook.xml.rels');
  if (workbook !== null && rels !== null) {
    const sheetTag = /<sheet\b[^>]*r:id="([^"]+)"/i.exec(workbook);
    if (sheetTag !== null) {
      const relationship = new RegExp(
        `<Relationship\\b[^>]*Id="${sheetTag[1]}"[^>]*Target="([^"]+)"`,
        'i',
      ).exec(rels);
      const target = relationship?.[1];
      if (target !== undefined) {
        const normalized = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
        if (entries.has(normalized)) {
          return normalized;
        }
      }
    }
  }
  const fallback = [...entries.keys()].find((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name));
  if (fallback === undefined) {
    throw new Error('XLSX 中未找到工作表。');
  }
  return fallback;
}

/** 纯 TS 解析 .xlsx 首个工作表为二维表（零原生依赖）。 */
export function parseXlsxTable(buffer: Uint8Array): string[][] {
  const entries = readZip(buffer);
  const shared = sharedStrings(zipEntryText(entries, 'xl/sharedStrings.xml'));
  const sheetPath = firstSheetPath(entries);
  const sheet = zipEntryText(entries, sheetPath) ?? '';
  const rows: string[][] = [];
  for (const rowMatch of sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const inner = rowMatch[1] ?? '';
    const cells: string[] = [];
    for (const cellMatch of inner.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = cellMatch[1] ?? '';
      const body = cellMatch[2] ?? '';
      const reference = /\br="([A-Z]+\d+)"/i.exec(attrs)?.[1];
      const type = /\bt="([^"]+)"/i.exec(attrs)?.[1];
      let value: string;
      if (type === 'inlineStr') {
        value = decodeXml(
          [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((text) => text[1] ?? '').join(''),
        );
      } else {
        const raw = /<v>([\s\S]*?)<\/v>/i.exec(body)?.[1] ?? '';
        value = type === 's' ? (shared[Number(raw)] ?? '') : decodeXml(raw);
      }
      const index = reference === undefined ? cells.length : columnIndex(reference);
      while (cells.length < index) {
        cells.push('');
      }
      cells[index] = value;
    }
    if (cells.some((cell) => cell.trim().length > 0)) {
      rows.push(cells);
    }
  }
  return rows;
}
