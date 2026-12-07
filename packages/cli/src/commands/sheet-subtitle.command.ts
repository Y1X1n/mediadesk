import { generateSubtitles } from '@mediadesk/subtitle';
import type { Command } from 'commander';
import { defineCommand } from '../define.js';

interface SheetSubtitleFlags {
  account: string | undefined;
  sheet: string;
  force: boolean;
}

const sheetSubtitleFlags: SheetSubtitleFlags = {
  account: undefined,
  sheet: '',
  force: false,
};

export const command = defineCommand({
  path: ['sheet', 'subtitle'],
  summary: '按 handbook 行宽断句并输出 asr.srt / asr.ass（S3-3）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--sheet <sheet_id>', '制片单 ID');
    cmd.option('--account <id>', '账号 ID（缺省自动定位）');
    cmd.option('--force', '强制覆盖已有 asr.srt/asr.ass（默认保护人工微调）');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as {
        account?: string;
        sheet?: string;
        force?: boolean;
      };
      sheetSubtitleFlags.account = opts.account;
      sheetSubtitleFlags.sheet = opts.sheet ?? '';
      sheetSubtitleFlags.force = opts.force === true;
    });
  },
  async run(_argv, ctx) {
    const result = await generateSubtitles({
      root: ctx.root,
      sheetId: sheetSubtitleFlags.sheet,
      ...(sheetSubtitleFlags.account === undefined
        ? {}
        : { accountId: sheetSubtitleFlags.account }),
      ...(sheetSubtitleFlags.force ? { force: true } : {}),
    });
    return {
      data: {
        accountId: result.accountId,
        sheetId: result.sheetId,
        srtFile: result.srtFile,
        assFile: result.assFile,
        metaFile: result.metaFile,
        timingMode: result.timingMode,
        cues: result.cues,
        lines: result.lines,
        maxLineWidth: result.maxLineWidth,
        maxCharsPerLine: result.maxCharsPerLine,
        rulesVersion: result.rulesVersion,
        skipped: result.skipped,
      },
      human: [
        result.skipped
          ? `已存在 ${result.srtFile}/${result.assFile}，保留人工微调（如需重生成加 --force）`
          : `已生成 ${result.srtFile} 与 ${result.assFile}`,
        `时间轴：${result.timingMode === 'estimated' ? '估算（非精确，剪片以原片为准）' : '精确'}`,
        `行宽上限 ${result.maxCharsPerLine}，最长行 ${result.maxLineWidth}，${result.cues} 条字幕`,
      ].join('\n'),
    };
  },
});
