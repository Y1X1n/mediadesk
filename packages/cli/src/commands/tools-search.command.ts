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

interface SearchFlags {
  query: string | undefined;
  count: string;
  needContent: boolean;
  localization: string | undefined;
  oriQuestion: string | undefined;
}

const flags: SearchFlags = {
  query: undefined,
  count: '10',
  needContent: false,
  localization: undefined,
  oriQuestion: undefined,
};

async function loadProviders(root: string) {
  const path = join(root, 'config', 'providers.json');
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch {
    throw new MdeskError('MD_CFG_MISSING', `未找到 ${path}`, {
      remediation: '复制 config/providers.example.json 为 config/providers.json 并启用 deepseek_tools.search',
    });
  }
  return parseProviders(JSON.parse(text) as unknown);
}

export const command = defineCommand({
  path: ['tools', 'search'],
  summary: 'DeepSeek Search：关键词检索（仅元数据+链接，按成功请求计费）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--query <text>', '搜索关键词（1–128 字符）');
    cmd.option('--count <n>', '结果条数（1–50）', '10');
    cmd.option('--need-content', '同时返回页面正文（默认仅元数据+链接）');
    cmd.option('--localization <ip>', '本地化搜索结果 IP（官方 localization）');
    cmd.option('--ori-question <text>', '触发搜索的用户原始问题（≤128 字符）');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as {
        query?: string;
        count?: string;
        needContent?: boolean;
        localization?: string;
        oriQuestion?: string;
      };
      flags.query = opts.query;
      flags.count = opts.count ?? '10';
      flags.needContent = opts.needContent === true;
      flags.localization = opts.localization;
      flags.oriQuestion = opts.oriQuestion;
    });
  },
  async run(_argv, ctx) {
    const providers = await loadProviders(ctx.root);
    const status = resolveDeepseekTools(providers);
    if (!status.tools.search) {
      throw new MdeskError('MD_DS_TOOLS_DISABLED', 'DeepSeek Search 未启用', {
        remediation: '在 providers.json 设置 deepseek_tools.enabled=true 且 search.enabled=true；或使用用户导入',
        details: { tool: 'search' },
      });
    }
    const tools = providers.deepseek_tools;
    if (tools === undefined) {
      throw new MdeskError('MD_DS_TOOLS_DISABLED', 'DeepSeek 工具未配置', { details: { tool: 'search' } });
    }
    const count = Number(flags.count);
    const appDir = resolveAppStateDir({ env: ctx.env });
    const { DeepseekToolsClient, toolsConfigFromProviders, searchWeb } = await import(
      '@mediadesk/deepseek-tools'
    );
    const client = new DeepseekToolsClient({
      config: toolsConfigFromProviders(tools, ctx.env),
      env: ctx.env,
      logger: ctx.logger,
    });
    const result = await searchWeb({
      client,
      query: flags.query ?? '',
      count,
      needContent: flags.needContent,
      ...(flags.localization === undefined ? {} : { localization: flags.localization }),
      ...(flags.oriQuestion === undefined ? {} : { oriQuestion: flags.oriQuestion }),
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
        count: result.results.length,
        billed: result.billed,
        // 仅元数据+链接；不落正文入库。
        results: result.results.map((item) => ({
          title: item.title,
          url: item.url,
          snippet: item.snippet,
          siteName: item.site_name,
          date: item.date,
          authority: item.authority,
        })),
      },
      human:
        result.results.length === 0
          ? '无搜索结果（不计费）'
          : result.results
              .map((item, index) => `${String(index + 1)}. ${item.title} — ${item.url}`)
              .join('\n'),
    };
  },
});
