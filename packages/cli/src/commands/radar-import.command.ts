import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import type { Command } from 'commander';
import { defineCommand } from '../define.js';

interface RadarImportFlags {
  account: string | undefined;
  file: string | undefined;
}

const radarImportFlags: RadarImportFlags = {
  account: undefined,
  file: undefined,
};

export const command = defineCommand({
  path: ['radar', 'import'],
  summary: '导入授权 CSV/JSON 参考数据（逐行校验、按来源+ID/URL 去重）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--account <id>', '归属账号（跨账号隔离）');
    cmd.requiredOption('--file <path>', 'CSV 或 JSON 文件路径');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as { account?: string; file?: string };
      radarImportFlags.account = opts.account;
      radarImportFlags.file = opts.file;
    });
  },
  async run(_argv, ctx) {
    const accountId = radarImportFlags.account ?? '';
    const file = radarImportFlags.file;
    if (file === undefined || file.length === 0) {
      throw new MdeskError('MD_USAGE', '缺少 --file', {
        remediation: 'mdesk radar import --account <id> --file <csv|json>',
      });
    }
    let content: string;
    try {
      content = await readFile(resolve(file), 'utf8');
    } catch (error) {
      throw new MdeskError('MD_RADAR_STORE_INVALID', '参考数据文件不可读', {
        cause: error,
        remediation: '检查 --file 路径与读取权限',
        details: { field: 'file' },
      });
    }
    // 懒加载雷达包：避免所有 CLI 命令启动时都装载 materials/radar 依赖。
    const { importReferences, SUPPORTED_REFERENCE_SOURCES } = await import('@mediadesk/radar');
    // F01/#81：未登记源整行失败，不得入库（合规要求）。
    const result = await importReferences({
      root: ctx.root,
      content,
      accountId,
      allowedSources: SUPPORTED_REFERENCE_SOURCES,
    });
    return {
      data: {
        accountId,
        added: result.added,
        updated: result.updated,
        duplicate: result.duplicate,
        failed: result.failed,
        total: result.total,
        batchId: result.batchId,
      },
      human: [
        `参考导入完成：新增 ${String(result.added)} · 更新 ${String(result.updated)} · 重复 ${String(result.duplicate)} · 失败 ${String(result.failed.length)}（共 ${String(result.total)} 行）`,
        ...result.failed.map((entry) => `  第 ${String(entry.line)} 行：${entry.reason}`),
      ].join('\n'),
    };
  },
});
