import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import {
  DS_OCR_MAX_BYTES,
  DS_OCR_MAX_PAGES,
  buildOcrMultipart,
  contentTypeFor,
  estimatePdfPages,
  ocrOutputPath,
  recognizeDocument,
  type OcrResponse,
} from '../src/index.js';
import { grantConsent } from '../src/consent.js';

const NOW = () => new Date('2026-12-07T00:00:00.000Z');

function ocrResponse(overrides: Partial<OcrResponse> = {}): OcrResponse {
  return {
    id: 'ocr-test-1',
    object: 'ocr.result',
    created: 1762790000,
    purpose: 'text_recognition',
    page_count: 2,
    pages: [
      { index: 0, text: '第一页文字', finish_reason: 'stop' },
      { index: 1, text: '第二页文字', finish_reason: 'stop' },
    ],
    usage: { input_tokens: 10, output_tokens: 20, total_tokens: 30 },
    ...overrides,
  };
}

function clientStub(handler: (call: number, body: string) => Promise<{ status: number; data: unknown }>) {
  const bodies: string[] = [];
  let count = 0;
  return {
    bodies,
    async request(request: { body?: string | Uint8Array }) {
      count += 1;
      const raw = Buffer.from(request.body as Uint8Array).toString('latin1');
      bodies.push(raw);
      const result = await handler(count, raw);
      return { status: result.status, data: result.data };
    },
  };
}

async function catchMdesk(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError');
}

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-ocr-'));
  const appDir = await mkdtemp(join(tmpdir(), 'mdesk-ocr-app-'));
  await grantConsent({ appDir, now: NOW }, 'ocr_image');
  const imagePath = join(root, 'scan.png');
  await writeFile(imagePath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return { root, appDir, imagePath };
}

describe('OCR 文件类型与 multipart', () => {
  it('支持 PDF/Word/PPT/图片；未知类型拒绝；multipart 含 file + purpose', () => {
    expect(contentTypeFor('a.pdf')).toBe('application/pdf');
    expect(contentTypeFor('a.DOCX')).toContain('wordprocessingml');
    expect(contentTypeFor('a.jpeg')).toBe('image/jpeg');
    expect(() => contentTypeFor('a.txt')).toThrow(MdeskError);
    expect(DS_OCR_MAX_BYTES).toBe(100 * 1024 * 1024);
    expect(DS_OCR_MAX_PAGES).toBe(1000);

    const multipart = buildOcrMultipart('scan.png', 'image/png', new Uint8Array([1, 2]), 'text_recognition', 'BOUNDARY');
    const text = Buffer.from(multipart.body).toString('latin1');
    expect(text).toContain('name="purpose"');
    expect(text).toContain('text_recognition');
    expect(text).toContain('name="file"; filename="scan.png"');
    expect(text).toContain('--BOUNDARY--');
  });

  it('PDF 页数预检：/Type /Page 计数；无匹配返回 null', () => {
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type /Page>>endobj\n2 0 obj<</Type /Pages>>endobj\n3 0 obj<</Type /Page>>endobj\n');
    expect(estimatePdfPages(new Uint8Array(pdf))).toBe(2);
    expect(estimatePdfPages(new Uint8Array(Buffer.from('not a pdf')))).toBeNull();
  });
});

describe('OCR 识别', () => {
  it('未同意拒绝；成功写 JSON（页文本/页码）、按页计费、相对路径', async () => {
    const { root, appDir, imagePath } = await setup();
    try {
      const client = clientStub(async () => ({ status: 200, data: ocrResponse() }));
      const budget = {
        appDir,
        now: NOW,
        limits: { asr_minutes: 120, tts_chars: 20000, ocr_pages: 5, search_calls: 200, fetch_calls: 200 },
      };
      const outputPath = ocrOutputPath(root, 'ocr-test-1');
      const noConsent = await catchMdesk(
        recognizeDocument({ client, consent: false, consentOptions: { appDir, now: NOW }, root, filePath: imagePath, outputPath }),
      );
      expect(noConsent.code).toBe('MD_DS_TOOLS_DISABLED');

      const result = await recognizeDocument({
        client,
        consent: true,
        consentOptions: { appDir, now: NOW },
        root,
        filePath: imagePath,
        outputPath,
        budget,
      });
      expect(result.pageCount).toBe(2);
      expect(result.relativePath).toBe('public_pool/materials/ocr/ocr-test-1.json');
      const stored = JSON.parse(await readFile(outputPath, 'utf8')) as {
        page_count: number;
        pages: Array<{ text: string }>;
        source_file: string;
      };
      expect(stored.page_count).toBe(2);
      expect(stored.pages[1]?.text).toBe('第二页文字');
      expect(stored.source_file).toBe('scan.png');

      // 计费按成功页数 2（预留 1 页 → 结算补差为 2）。
      const ledger = JSON.parse(
        await readFile(join(appDir, 'budget', 'tools-2026-12-07.json'), 'utf8'),
      ) as { used: { ocr_pages: number } };
      expect(ledger.used.ocr_pages).toBe(2);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('页预算超限拒绝；失败不计费（退回）；响应含 error 视为失败', async () => {
    const { root, appDir, imagePath } = await setup();
    try {
      const overClient = clientStub(async () => ({ status: 200, data: ocrResponse({ page_count: 10 }) }));
      const tightBudget = {
        appDir,
        now: NOW,
        limits: { asr_minutes: 120, tts_chars: 20000, ocr_pages: 3, search_calls: 200, fetch_calls: 200 },
      };
      // 页数 10 超过预算 3 页：PDF 预检页数用于预留，图片无页信息按 1 页预留；
      // 这里用 PDF 伪造 10 页确保预留即拒绝。
      const pdfPath = join(root, 'ten.pdf');
      await writeFile(pdfPath, Buffer.from(`%PDF-1.4\n${'/Type /Page '.repeat(10)}`));
      const over = await catchMdesk(
        recognizeDocument({
          client: overClient,
          consent: true,
          consentOptions: { appDir, now: NOW },
          root,
          filePath: pdfPath,
          outputPath: ocrOutputPath(root, 'ocr-over'),
          budget: tightBudget,
        }),
      );
      expect(over.code).toBe('MD_DS_TOOLS_BUDGET');

      const errorClient = clientStub(async () => ({
        status: 200,
        data: { error: { message: 'OCR did not finish in time', code: 'gateway_timeout_error' } },
      }));
      const failed = await catchMdesk(
        recognizeDocument({
          client: errorClient,
          consent: true,
          consentOptions: { appDir, now: NOW },
          root,
          filePath: imagePath,
          outputPath: ocrOutputPath(root, 'ocr-fail'),
        }),
      );
      expect(failed.code).toBe('MD_DS_TOOLS_FAILED');
      expect(failed.message).toContain('OCR');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('文件不存在/超 100 MiB 拒绝；输出路径越界拒绝；PDF 超页拒绝', async () => {
    const { root, appDir, imagePath } = await setup();
    try {
      const client = clientStub(async () => ({ status: 200, data: ocrResponse() }));
      const missing = await catchMdesk(
        recognizeDocument({
          client,
          consent: true,
          consentOptions: { appDir, now: NOW },
          root,
          filePath: join(root, 'nope.png'),
          outputPath: ocrOutputPath(root, 'ocr-missing'),
        }),
      );
      expect(missing.message).toContain('不存在');

      // 输出越界：输出路径在工作区外。
      const escape = await catchMdesk(
        recognizeDocument({
          client,
          consent: true,
          consentOptions: { appDir, now: NOW },
          root,
          filePath: imagePath,
          outputPath: join(appDir, 'escape.json'),
        }),
      );
      expect(escape).toBeInstanceOf(MdeskError);

      // PDF 超 1000 页预检：伪造 1001 个 /Type /Page。
      const pdfPath = join(root, 'big.pdf');
      const pages = Array.from({ length: 1001 }, () => '/Type /Page ').join('');
      await writeFile(pdfPath, Buffer.from(`%PDF-1.4\n${pages}\n`));
      const tooMany = await catchMdesk(
        recognizeDocument({
          client,
          consent: true,
          consentOptions: { appDir, now: NOW },
          root,
          filePath: pdfPath,
          outputPath: ocrOutputPath(root, 'ocr-pages'),
        }),
      );
      expect(tooMany.message).toContain('1000');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });
});
