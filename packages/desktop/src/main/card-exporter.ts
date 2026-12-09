import { BrowserWindow, session } from 'electron';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicWriteFile } from '@mediadesk/engine';
import type { MediaDeskEngine } from '@mediadesk/engine';

export interface CardExportResult {
  dirRelPath: string;
  absoluteDir: string;
  files: string[];
  pngBytes: number[];
  widths: number[];
  heights: number[];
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

/** 使用 Electron 离屏 Chromium 渲染 1080×1440 PNG；无 canvas/sharp/puppeteer。 */
export async function exportDeckPng(
  engine: MediaDeskEngine,
  deckId: string,
): Promise<CardExportResult> {
  const deck = engine.cards.getDeck(deckId);
  if (deck.slides.length === 0) {
    throw new Error('贴图作品没有卡片，无法导出。');
  }
  const folderName = `${timestamp()}_${slug(deck.title)}`;
  const relativeDir = `cards/${folderName}`;
  const absoluteDir = join(engine.workspace.root, 'cards', folderName);
  await mkdir(absoluteDir, { recursive: true });

  const partition = `card-export-${Date.now()}`;
  const ses = session.fromPartition(partition);
  ses.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !details.url.startsWith('data:') });
  });

  const window = new BrowserWindow({
    width: 1080,
    height: 1440,
    useContentSize: true,
    show: false,
    webPreferences: {
      partition,
      offscreen: true,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      javascript: false,
    },
  });
  const files: string[] = [];
  const pngBytes: number[] = [];
  const widths: number[] = [];
  const heights: number[] = [];
  try {
    for (const slide of deck.slides) {
      const html = engine.cards.renderSlideHtml(slide, deck.themeId, deck.slides.length);
      const scaled = html.replace(
        '</head>',
        '<style>html{zoom:2;}body{width:540px;height:720px;}</style></head>',
      );
      await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(scaled)}`);
      await new Promise((resolve) => setTimeout(resolve, 150));
      const captured = await window.webContents.capturePage();
      const size = captured.getSize();
      const image =
        size.width === 1080 && size.height === 1440
          ? captured
          : captured.resize({ width: 1080, height: 1440, quality: 'best' });
      const png = image.toPNG();
      const fileName = `P${String(slide.index).padStart(2, '0')}.png`;
      await atomicWriteFile(join(absoluteDir, fileName), png);
      files.push(fileName);
      pngBytes.push(png.byteLength);
      const finalSize = image.getSize();
      widths.push(finalSize.width);
      heights.push(finalSize.height);
    }
    const markdown = engine.cards.exportMarkdown(deckId);
    await atomicWriteFile(join(absoluteDir, 'deck.md'), markdown);
    files.push('deck.md');
    engine.cards.updateDeck(deckId, { exportDirRelPath: relativeDir });
  } finally {
    window.destroy();
  }
  return { dirRelPath: relativeDir, absoluteDir, files, pngBytes, widths, heights };
}
