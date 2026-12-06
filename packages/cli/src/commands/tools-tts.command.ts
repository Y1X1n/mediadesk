import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  MdeskError,
  parseProviders,
  resolveAppStateDir,
  resolveDeepseekTools,
} from '@mediadesk/core';
import type { Command } from 'commander';
import { defineCommand } from '../define.js';

interface TtsFlags {
  account: string | undefined;
  sheet: string | undefined;
  text: string | undefined;
  file: string | undefined;
  run: string;
  voice: string | undefined;
  format: string | undefined;
  consent: boolean;
}

const flags: TtsFlags = {
  account: undefined,
  sheet: undefined,
  text: undefined,
  file: undefined,
  run: 'tts',
  voice: undefined,
  format: undefined,
  consent: false,
};

async function loadProviders(root: string) {
  const path = join(root, 'config', 'providers.json');
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch {
    throw new MdeskError('MD_CFG_MISSING', `未找到 ${path}`, {
      remediation: '复制 config/providers.example.json 为 config/providers.json 并启用 deepseek_tools.tts',
    });
  }
  return parseProviders(JSON.parse(text) as unknown);
}

export const command = defineCommand({
  path: ['tools', 'tts'],
  summary: 'DeepSeek TTS：文本合成语音（按字符计费，需显式同意）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--account <id>', '账号 ID');
    cmd.requiredOption('--sheet <sheet_id>', '制片单 ID');
    cmd.option('--text <text>', '要合成的文本（或使用 --file）');
    cmd.option('--file <path>', '文本文件路径（与 --text 二选一）');
    cmd.option('--run <name>', '输出子目录名（prep/tts/<run>）', 'tts');
    cmd.option('--voice <voice>', 'stella|tide（覆盖 tts.voice）');
    cmd.option('--format <format>', 'wav|pcm（覆盖 tts.format）');
    cmd.option('--consent', '确认将文本上传到 DeepSeek TTS（必须显式提供）');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as {
        account?: string;
        sheet?: string;
        text?: string;
        file?: string;
        run?: string;
        voice?: string;
        format?: string;
        consent?: boolean;
      };
      flags.account = opts.account;
      flags.sheet = opts.sheet;
      flags.text = opts.text;
      flags.file = opts.file;
      flags.run = opts.run ?? 'tts';
      flags.voice = opts.voice;
      flags.format = opts.format;
      flags.consent = opts.consent === true;
    });
  },
  async run(_argv, ctx) {
    if (flags.text === undefined && flags.file === undefined) {
      throw new MdeskError('MD_USAGE', '需要 --text 或 --file', {
        remediation: 'mdesk tools tts --account <id> --sheet <sheet_id> --text "..." --consent',
      });
    }
    const providers = await loadProviders(ctx.root);
    const status = resolveDeepseekTools(providers);
    if (!status.tools.tts) {
      throw new MdeskError('MD_DS_TOOLS_DISABLED', 'DeepSeek TTS 未启用', {
        remediation: '在 providers.json 设置 deepseek_tools.enabled=true 且 tts.enabled=true',
        details: { tool: 'tts' },
      });
    }
    const tools = providers.deepseek_tools;
    if (tools === undefined) {
      throw new MdeskError('MD_DS_TOOLS_DISABLED', 'DeepSeek 工具未配置', { details: { tool: 'tts' } });
    }
    const appDir = resolveAppStateDir({ env: ctx.env });
    const { DeepseekToolsClient, toolsConfigFromProviders, synthesizeSpeech, ttsOutputDir, grantConsent, hasConsent } =
      await import('@mediadesk/deepseek-tools');
    const consentOptions = { appDir, vendor: 'deepseek' };
    if (flags.consent) {
      if (!(await hasConsent(consentOptions, 'tts_text'))) {
        await grantConsent(consentOptions, 'tts_text');
      }
    }
    const text =
      flags.text ?? (await readFile(flags.file as string, 'utf8')).toString();
    const client = new DeepseekToolsClient({
      config: toolsConfigFromProviders(tools, ctx.env),
      env: ctx.env,
      logger: ctx.logger,
    });
    const result = await synthesizeSpeech({
      client,
      consent: flags.consent || ctx.env['MEDIADESK_TTS_CONSENT'] === '1',
      consentOptions,
      root: ctx.root,
      outputDir: ttsOutputDir(ctx.root, flags.account as string, flags.sheet as string, flags.run),
      text,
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
      ...(flags.voice === undefined ? {} : { voice: flags.voice }),
      ...(flags.format === undefined ? {} : { format: flags.format }),
      logger: ctx.logger,
    });
    return {
      data: {
        accountId: flags.account,
        sheetId: flags.sheet,
        relativePath: result.relativePath,
        bytes: result.bytes,
        chars: result.chars,
        segments: result.segments,
        voice: result.voice,
        format: result.format,
        sha256: result.sha256,
      },
      human: `已合成语音 ${result.relativePath}（${String(result.chars)} 计费字符，${String(result.segments)} 段，${String(result.bytes)} 字节）`,
    };
  },
});
