import { execFile } from 'node:child_process';
import { open, stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import { MediaDeskError } from '../infra/errors.js';
import type { FaststartCheck } from './types.js';

const execFileAsync = promisify(execFile);

export interface Mp4AtomOrder {
  atomOrder: string[];
  moovBeforeMdat: boolean;
}

/** 纯函数：解析 MP4 box 顺序，判断 moov 是否位于 mdat 之前（faststart）。 */
export function analyzeMp4Atoms(buffer: Buffer): Mp4AtomOrder {
  const atomOrder: string[] = [];
  let offset = 0;
  let guard = 0;
  while (offset + 8 <= buffer.length && guard < 1000) {
    guard += 1;
    const size32 = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    if (!/^[\x20-\x7e]{4}$/.test(type)) {
      break;
    }
    atomOrder.push(type);
    let boxSize = size32;
    let headerSize = 8;
    if (size32 === 1) {
      if (offset + 16 > buffer.length) {
        break;
      }
      const size64 = buffer.readBigUInt64BE(offset + 8);
      if (size64 > BigInt(Number.MAX_SAFE_INTEGER)) {
        break;
      }
      boxSize = Number(size64);
      headerSize = 16;
    } else if (size32 === 0) {
      boxSize = buffer.length - offset;
    }
    if (boxSize < headerSize || offset + boxSize > buffer.length) {
      break;
    }
    offset += boxSize;
  }
  const moovIndex = atomOrder.indexOf('moov');
  const mdatIndex = atomOrder.indexOf('mdat');
  return {
    atomOrder,
    moovBeforeMdat: moovIndex >= 0 && mdatIndex >= 0 && moovIndex < mdatIndex,
  };
}

/** 流式读取 MP4 顶层 box 头，避免把大视频整个读进内存。 */
export async function checkFaststart(filePath: string): Promise<FaststartCheck> {
  const info = await stat(filePath);
  const handle = await open(filePath, 'r');
  const atomOrder: string[] = [];
  let position = 0;
  let guard = 0;
  try {
    while (position + 8 <= info.size && guard < 1000) {
      guard += 1;
      const header = Buffer.alloc(16);
      const read = await handle.read(header, 0, 16, position);
      if (read.bytesRead < 8) {
        break;
      }
      const size32 = header.readUInt32BE(0);
      const type = header.toString('ascii', 4, 8);
      if (!/^[\x20-\x7e]{4}$/.test(type)) {
        break;
      }
      atomOrder.push(type);
      let boxSize = size32;
      let headerSize = 8;
      if (size32 === 1) {
        if (read.bytesRead < 16) {
          break;
        }
        const size64 = header.readBigUInt64BE(8);
        if (size64 > BigInt(Number.MAX_SAFE_INTEGER)) {
          break;
        }
        boxSize = Number(size64);
        headerSize = 16;
      } else if (size32 === 0) {
        boxSize = info.size - position;
      }
      if (boxSize < headerSize || position + boxSize > info.size) {
        break;
      }
      const moovFound = atomOrder.includes('moov');
      const mdatFound = atomOrder.includes('mdat');
      if (moovFound && mdatFound) {
        const moovIndex = atomOrder.indexOf('moov');
        const mdatIndex = atomOrder.indexOf('mdat');
        if (moovIndex > mdatIndex) {
          break;
        }
      }
      position += boxSize;
    }
  } finally {
    await handle.close();
  }
  const moovIndex = atomOrder.indexOf('moov');
  const mdatIndex = atomOrder.indexOf('mdat');
  return {
    filePath,
    isFaststart: moovIndex >= 0 && mdatIndex >= 0 && moovIndex < mdatIndex,
    atomOrder,
    moovBeforeMdat: moovIndex >= 0 && mdatIndex >= 0 && moovIndex < mdatIndex,
    fileBytes: info.size,
  };
}

/** 调用本机 ffmpeg 无损重排 moov：-c copy -movflags +faststart。 */
export async function fixFaststartWithFfmpeg(
  ffmpegPath: string,
  inputPath: string,
  outputPath: string,
): Promise<void> {
  try {
    await execFileAsync(
      ffmpegPath,
      ['-y', '-i', inputPath, '-c', 'copy', '-movflags', '+faststart', outputPath],
      { timeout: 180_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
    );
  } catch (error) {
    throw new MediaDeskError(
      'ERR_IO',
      'ffmpeg faststart 修复失败。',
      error instanceof Error ? error.message : undefined,
    );
  }
}
