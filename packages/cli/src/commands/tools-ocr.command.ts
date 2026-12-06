import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  MdeskError,
  parseProviders,
  resolveAppStateDir,
  resolveDeepseekTools,
} from '@mediadesk/core';
import type { Command } from 'commander';
import { defineCommand } from '../define.js';

interface OcrFlags {
  file: string | undefined;
  purpose: string;
  out: string | undefined;
  consent: boolean;
}

const flags: OcrFlags = {
  file: undefined,
  purpose: 'text_recognition',
  out: undefined,
  consent: false,
};

async function loadProviders(root: string) {
  const path = join(root, 'config', 'providers.json');
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch {
    throw new MdeskError('MD_CFG_MISSING', `未找到 ${path}`, {
      remediation: '复制 config/providers.example.json 为 config/providers.json 并启用 deepseek_tools.ocr',
    });
  }
  return parseProviders(JSON.parse(text) as unknown);
}

export const command = defineCommand({
  path: ['tools', 'ocr'],
  summary: 'DeepSeek OCR：图片/PDF/Office 文字识别（按页计费，需显式同意）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--file <path>', '本地图片/PDF/Word/PPT 文件');
    cmd.option('--purpose <purpose>', 'text_recognition（默认）| rich_layout_recognition', 'text_recognition');
    cmd.option('--out <name>', '输出 JSON 名（public_pool/materials/ocr/<name>.json；缺省用文件基名）');
    cmd.option('--consent', '确认将图片/文档上传到 DeepSeek OCR（必须显式提供）');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as {
        file?: string;
        purpose?: string;
        out?: string;
        consent?: boolean;
      };
      flags.file = opts.file;
      flags.purpose = opts.purpose ?? 'text_recognition';
      flags.out = opts.out;
      flags.consent = opts.consent === true;
    });
  },
  async run(_argv, ctx) {
    const file = flags.file;
    if (file === undefined) {
      throw new MdeskError('MD_USAGE', '需要 --file', {
        remediation: 'mdesk tools ocr --file <image|pdf> --consent',
      });
    }
    const providers = await loadProviders(ctx.root);
    const status = resolveDeepseekTools(providers);
    if (!status.tools.ocr) {
      throw new MdeskError('MD_DS_TOOLS_DISABLED', 'DeepSeek OCR 未启用', {
        remediation: '在 providers.json 设置 deepseek_tools.enabled=true 且 ocr.enabled=true',
        details: { tool: 'ocr' },
      });
    }
    const tools = providers.deepseek_tools;
    if (tools === undefined) {
      throw new MdeskError('MD_DS_TOOLS_DISABLED', 'DeepSeek 工具未配置', { details: { tool: 'ocr' } });
    }
    if (flags.purpose !== 'text_recognition' && flags.purpose !== 'rich_layout_recognition') {
      throw new MdeskError('MD_USAGE', 'purpose 非法', {
        remediation: '使用 text_recognition 或 rich_layout_recognition',
        details: { field: 'purpose' },
      });
    }
    const appDir = resolveAppStateDir({ env: ctx.env });
    const {
      DeepseekToolsClient,
      toolsConfigFromProviders,
      recognizeDocument,
      ocrOutputPath,
      grantConsent,
      hasConsent,
    } = await import('@mediadesk/deepseek-tools');
    const consentOptions = { appDir, vendor: 'deepseek' };
    if (flags.consent) {
      if (!(await hasConsent(consentOptions, 'ocr_image'))) {
        await grantConsent(consentOptions, 'ocr_image');
      }
    }
    const outId =
      flags.out ?? basename(file).replace(/\.[^.]+$/, '').replace(/[^a-z0-9_-]/gi, '_').slice(0, 64);
    const client = new DeepseekToolsClient({
      config: toolsConfigFromProviders(tools, ctx.env),
      env: ctx.env,
      logger: ctx.logger,
    });
    const result = await recognizeDocument({
      client,
      consent: flags.consent || ctx.env['MEDIADESK_OCR_CONSENT'] === '1',
      consentOptions,
      root: ctx.root,
      filePath: file,
      outputPath: ocrOutputPath(ctx.root, outId),
      purpose: flags.purpose,
      budget: {
        appDir,
        limits: {
          asr_minutes: providers.budget_guard.daily_asr_minutes,
          tts_chars: providers.budget_guard.daily_tts_chars,
          ocr_pages: providers.budget_guard.daily_ocr_pages,
          search_calls: providers.budget_guard.daily_search_calls,
          fetch_calls: providers.budget_guard.daily_fetch_calls,
        },
      },
      logger: ctx.logger,
    });
    return {
      data: {
        id: result.id,
        relativePath: result.relativePath,
        pageCount: result.pageCount,
        purpose: result.purpose,
        pages: result.pages.map((page) => ({ index: page.index, chars: page.text.length, finishReason: page.finish_reason })),
      },
      human: `已识别 ${String(result.pageCount)} 页 → ${result.relativePath}`,
    };
  },
});
