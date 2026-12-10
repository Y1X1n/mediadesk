import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicWriteFile } from '../infra/atomic-write.js';
import { MediaDeskError } from '../infra/errors.js';
import type { MediaDeskEngine } from '../index.js';
import type { ChromiumCdpDriver } from './cdp-driver.js';

export interface CardExportResult {
  dirRelPath: string;
  absoluteDir: string;
  files: string[];
  pngBytes: number[];
  widths: number[];
  heights: number[];
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface PngSize {
  width: number;
  height: number;
}

export function readPngSize(buffer: Buffer): PngSize | null {
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return null;
  }
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (width <= 0 || height <= 0) {
    return null;
  }
  return { width, height };
}

function slug(value: string): string {
  return (
    value
      .normalize('NFKC')
      .replace(/[\\/:*?"<>|\s]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^[.-]+|[.-]+$/g, '')
      .slice(0, 40) || 'cards'
  );
}

function timestamp(): string {
  const date = new Date();
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/**
 * 用专用 Chromium 的离屏标签页 Page.captureScreenshot 导出 1080×1440 真 PNG。
 * 与预览共用 renderSlideHtml，确保 What You See Is What You Get；零 canvas/sharp/puppeteer。
 */
export async function exportDeckPng(
  engine: MediaDeskEngine,
  cdp: ChromiumCdpDriver,
  deckId: string,
): Promise<CardExportResult> {
  const deck = engine.cards.getDeck(deckId);
  if (deck.slides.length === 0) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', '贴图作品没有卡片，无法导出。');
  }
  const folderName = `${timestamp()}_${slug(deck.title)}`;
  const relativeDir = `cards/${folderName}`;
  const absoluteDir = join(engine.workspace.root, 'cards', folderName);
  await mkdir(absoluteDir, { recursive: true });
  const files: string[] = [];
  const pngBytes: number[] = [];
  const widths: number[] = [];
  const heights: number[] = [];
  for (const slide of deck.slides) {
    const html = engine.cards.renderSlideHtml(slide, deck.themeId, deck.slides.length);
    const scaled = html.replace(
      '</head>',
      '<style>html{zoom:2;}body{width:540px;height:720px;overflow:hidden;}</style></head>',
    );
    const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(scaled)}`;
    const png = await cdp.withTab(
      dataUrl,
      async (tab) => tab.captureScreenshot({ width: 1080, height: 1440, format: 'png' }),
      { allowDataUrl: true, rateLimitKey: 'card-render', background: true, timeoutMs: 20_000 },
    );
    const size = readPngSize(png);
    if (size === null) {
      throw new MediaDeskError('ERR_IO', 'CDP 截屏未返回合法 PNG。');
    }
    if (size.width !== 1080 || size.height !== 1440) {
      throw new MediaDeskError(
        'ERR_IO',
        `CDP 截屏尺寸不正确：${size.width}×${size.height}，预期 1080×1440。`,
      );
    }
    const fileName = `P${String(slide.index).padStart(2, '0')}.png`;
    await atomicWriteFile(join(absoluteDir, fileName), png);
    files.push(fileName);
    pngBytes.push(png.byteLength);
    widths.push(size.width);
    heights.push(size.height);
  }
  const markdown = engine.cards.exportMarkdown(deckId);
  await atomicWriteFile(join(absoluteDir, 'deck.md'), markdown);
  files.push('deck.md');
  engine.cards.updateDeck(deckId, { exportDirRelPath: relativeDir });
  return { dirRelPath: relativeDir, absoluteDir, files, pngBytes, widths, heights };
}
