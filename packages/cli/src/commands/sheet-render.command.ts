import { runSheetRender } from '@mediadesk/render';
import type { Command } from 'commander';
import { defineCommand } from '../define.js';

interface SheetRenderFlags {
  account: string | undefined;
  sheet: string;
  manifest: string | undefined;
  subtitle: string | undefined;
  runId: string | undefined;
  retries: number | undefined;
}

const sheetRenderFlags: SheetRenderFlags = {
  account: undefined,
  sheet: '',
  manifest: undefined,
  subtitle: undefined,
  runId: undefined,
  retries: undefined,
};

export const command = defineCommand({
  path: ['sheet', 'render'],
  summary: '按 render_manifest 渲染 9:16 成片并 ffprobe 验收（S3-5）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--sheet <id>', '制片单 ID');
    cmd.option('--account <id>', '账号 ID（缺省自动定位）');
    cmd.option('--manifest <path>', 'render_manifest.json 相对制片单路径（缺省自动发现或由 edit_plan 转换）');
    cmd.option('--subtitle <path>', 'ASS 字幕相对制片单路径（缺省 asr.ass）');
    cmd.option('--run-id <id>', '渲染批次 ID（run_ 前缀；缺省按 UTC 时间生成）');
    cmd.option('--retries <n>', '失败重试次数（0 或 1，默认 1）', (value: string) => Number.parseInt(value, 10));
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as {
        account?: string;
        sheet?: string;
        manifest?: string;
        subtitle?: string;
        runId?: string;
        retries?: number;
      };
      sheetRenderFlags.account = opts.account;
      sheetRenderFlags.sheet = opts.sheet ?? '';
      sheetRenderFlags.manifest = opts.manifest;
      sheetRenderFlags.subtitle = opts.subtitle;
      sheetRenderFlags.runId = opts.runId;
      sheetRenderFlags.retries = opts.retries;
    });
  },
  async run(_argv, ctx) {
    const result = await runSheetRender({
      root: ctx.root,
      sheetId: sheetRenderFlags.sheet,
      ...(sheetRenderFlags.account === undefined ? {} : { accountId: sheetRenderFlags.account }),
      ...(sheetRenderFlags.manifest === undefined ? {} : { manifestPath: sheetRenderFlags.manifest }),
      ...(sheetRenderFlags.subtitle === undefined ? {} : { subtitleFile: sheetRenderFlags.subtitle }),
      ...(sheetRenderFlags.runId === undefined ? {} : { runId: sheetRenderFlags.runId }),
      ...(sheetRenderFlags.retries === undefined ? {} : { retries: sheetRenderFlags.retries }),
      env: ctx.env,
    });
    return {
      data: {
        accountId: result.accountId,
        sheetId: result.sheetId,
        runId: result.runId,
        outputFile: result.outputFile,
        manifestFile: result.manifestFile,
        ffprobeFile: result.ffprobeFile,
        logFile: result.logFile,
        loudnessFile: result.loudnessFile,
        attempts: result.attempts,
        durationMs: result.durationMs,
        targetDurationMs: result.targetDurationMs,
        specPassed: result.specPassed,
        loudness: result.loudness,
        subtitleUsed: result.subtitleUsed,
      },
      human: [
        `已渲染 ${result.outputFile}（${String(result.durationMs)}ms / 目标 ${String(result.targetDurationMs)}ms，尝试 ${String(result.attempts)} 次）`,
        `ffprobe 验收：${result.specPassed ? '通过' : '未通过'}；响度 ${result.loudness.measured ? String(result.loudness.output_i) : '静音源'} LUFS`,
      ].join('\n'),
    };
  },
});
