#!/usr/bin/env node
/* global console, Buffer */
/**
 * 生成应用图标（无外部依赖）：256×256 PNG + ICO（ICO 内嵌 PNG，Windows Vista+ 支持）。
 * 仅用于 electron-builder buildResources；不依赖 ImageMagick。
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'packages', 'desktop', 'build');
mkdirSync(outDir, { recursive: true });

const SIZE = 256;

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function pixel(x, y) {
  // 深色圆角背景 + 浅色卡片 + 强调色播放键
  const inRoundRect = (x0, y0, x1, y1, radius) => {
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    const cx = Math.min(Math.max(x, x0 + radius), x1 - radius);
    const cy = Math.min(Math.max(y, y0 + radius), y1 - radius);
    return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
  };
  if (!inRoundRect(0, 0, SIZE - 1, SIZE - 1, 48)) return [0, 0, 0, 0];
  if (inRoundRect(48, 64, 208, 164, 12)) {
    if (y >= 80 && y < 92 && x >= 64 && x < 192) return [180, 69, 31, 255];
    if (y >= 104 && y < 112 && x >= 64 && x < 160) return [138, 122, 102, 255];
    if (y >= 122 && y < 130 && x >= 64 && x < 176) return [138, 122, 102, 255];
    return [246, 243, 236, 255];
  }
  const cx = 128;
  const cy = 196;
  if ((x - cx) ** 2 + (y - cy) ** 2 <= 20 ** 2) {
    // 播放三角
    if (x >= 122 && x <= 138 && Math.abs(y - cy) <= (138 - x) * 0.8) {
      return [246, 243, 236, 255];
    }
    return [180, 69, 31, 255];
  }
  return [31, 42, 55, 255];
}

function makePng() {
  const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
  let offset = 0;
  for (let y = 0; y < SIZE; y += 1) {
    raw[offset] = 0;
    offset += 1;
    for (let x = 0; x < SIZE; x += 1) {
      const [r, g, b, a] = pixel(x, y);
      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
      raw[offset + 3] = a;
      offset += 4;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function makeIco(png) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // type icon
  header.writeUInt16LE(1, 4); // count
  const entry = Buffer.alloc(16);
  entry[0] = 0; // 256
  entry[1] = 0;
  entry[2] = 0;
  entry[3] = 0;
  entry.writeUInt16LE(1, 4); // planes
  entry.writeUInt16LE(32, 6); // bpp
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(22, 12); // offset
  return Buffer.concat([header, entry, png]);
}

const png = makePng();
writeFileSync(join(outDir, 'icon.png'), png);
writeFileSync(join(outDir, 'icon.ico'), makeIco(png));
console.log(`icon written: ${SIZE}x${SIZE} png=${String(png.length)}B ico=${String(makeIco(png).length)}B`);
