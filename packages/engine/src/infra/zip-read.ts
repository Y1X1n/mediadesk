import { inflateRawSync } from 'node:zlib';

export interface ZipReadEntry {
  name: string;
  data: Uint8Array;
}

function u16(buffer: Uint8Array, offset: number): number {
  return buffer[offset] ?? 0 | ((buffer[offset + 1] ?? 0) << 8);
}

function u32(buffer: Uint8Array, offset: number): number {
  return (
    ((buffer[offset] ?? 0) |
      ((buffer[offset + 1] ?? 0) << 8) |
      ((buffer[offset + 2] ?? 0) << 16) |
      ((buffer[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

/** 轻量 ZIP 读取器（store / deflate），用于纯 JS 解析 .xlsx。 */
export function readZip(buffer: Uint8Array): Map<string, Uint8Array> {
  const entries = new Map<string, Uint8Array>();
  let eocd = -1;
  for (let index = buffer.length - 22; index >= Math.max(0, buffer.length - 65_557); index -= 1) {
    if (u32(buffer, index) === 0x06054b50) {
      eocd = index;
      break;
    }
  }
  if (eocd === -1) {
    throw new Error('不是合法的 ZIP：未找到 EOCD。');
  }
  const count = u16(buffer, eocd + 10);
  let offset = u32(buffer, eocd + 16);
  const decoder = new TextDecoder();
  for (let entryIndex = 0; entryIndex < count; entryIndex += 1) {
    if (u32(buffer, offset) !== 0x02014b50) {
      break;
    }
    const method = u16(buffer, offset + 10);
    const compressedSize = u32(buffer, offset + 20);
    const nameLength = u16(buffer, offset + 28);
    const extraLength = u16(buffer, offset + 30);
    const commentLength = u16(buffer, offset + 32);
    const localOffset = u32(buffer, offset + 42);
    const name = decoder.decode(buffer.slice(offset + 46, offset + 46 + nameLength));
    const localNameLength = u16(buffer, localOffset + 26);
    const localExtraLength = u16(buffer, localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = buffer.slice(dataStart, dataStart + compressedSize);
    let data: Uint8Array;
    if (method === 0) {
      data = compressed;
    } else if (method === 8) {
      data = new Uint8Array(inflateRawSync(Buffer.from(compressed)));
    } else {
      offset += 46 + nameLength + extraLength + commentLength;
      continue;
    }
    entries.set(name.replace(/\\/g, '/'), data);
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

export function zipEntryText(entries: Map<string, Uint8Array>, name: string): string | null {
  const data = entries.get(name);
  return data === undefined ? null : new TextDecoder().decode(data);
}
