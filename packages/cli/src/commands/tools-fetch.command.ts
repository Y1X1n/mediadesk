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

interface FetchFlags {
  url: string | undefined;
  maxChars: string;
}

const flags: FetchFlags = { url: undefined, maxChars: '50000' };

async function loadProviders(root: string) {
  const path = join(root, 'config', 'providers.json');
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch {
    throw new MdeskError('MD_CFG_MISSING', `未找到 ${path}`, {
      remediation: '复制 config/providers.example.json 为 config/providers.json 并启用 deepseek_tools.fetch',
    });
  }
  return parseProviders(JSON.parse(text) as unknown);
}

export const command = defineCommand({
  path: ['tools', 'fetch'],
  summary: 'DeepSeek Fetch：抓取单个 https 页面（拒内网/私有地址，按成功请求计费）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--url <https_url>', '要抓取的 https 页面 URL');
    cmd.option('--max-chars <n>', '正文最大字符数（超出截断）', '50000');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as { url?: string; maxChars?: string };
      flags.url = opts.url;
      flags.maxChars = opts.maxChars ?? '50000';
    });
  },
  async run(_argv, ctx) {
    const providers = await loadProviders(ctx.root);
    const status = resolveDeepseekTools(providers);
    if (!status.tools.fetch) {
      throw new MdeskError('MD_DS_TOOLS_DISABLED', 'DeepSeek Fetch 未启用', {
        remediation: '在 providers.json 设置 deepseek_tools.enabled=true 且 fetch.enabled=true',
        details: { tool: 'fetch' },
      });
    }
    const tools = providers.deepseek_tools;
    if (tools === undefined) {
      throw new MdeskError('MD_DS_TOOLS_DISABLED', 'DeepSeek 工具未配置', { details: { tool: 'fetch' } });
    }
    const maxChars = Number(flags.maxChars);
    if (!Number.isInteger(maxChars) || maxChars < 1) {
      throw new MdeskError('MD_USAGE', '--max-chars 必须为正整数', { details: { field: 'max_chars' } });
    }
    const appDir = resolveAppStateDir({ env: ctx.env });
    const { DeepseekToolsClient, toolsConfigFromProviders, fetchPage } = await import(
      '@mediadesk/deepseek-tools'
    );
    const client = new DeepseekToolsClient({
      config: toolsConfigFromProviders(tools, ctx.env),
      env: ctx.env,
      logger: ctx.logger,
    });
    const result = await fetchPage({
      client,
      url: flags.url ?? '',
      maxContentChars: maxChars,
      denyPrivateHosts: tools.fetch.deny_private_hosts,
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
    // 仅返回标题/正文（不落盘全文；CLI 输出供人阅读/复核）。
    return {
      data: {
        url: result.url,
        title: result.title,
        content: result.content,
        truncated: result.truncated,
        chars: result.chars,
        billed: result.billed,
      },
      human: `已抓取《${result.title || '(无标题)'}》（${String(result.chars)} 字符${result.truncated ? '，已截断' : ''}）\n${result.content}`,
    };
  },
});
