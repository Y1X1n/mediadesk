import { runSheetAsr } from '@mediadesk/asr';
import type { Command } from 'commander';
import { defineCommand } from '../define.js';

interface SheetAsrFlags {
  sheet: string;
  provider: string;
  consent: boolean;
  model: string | undefined;
}

const sheetAsrFlags: SheetAsrFlags = {
  sheet: '',
  provider: 'cloud',
  consent: false,
  model: undefined,
};

export const command = defineCommand({
  path: ['sheet', 'asr'],
  summary: '抽取音频并生成 asr.json v2 字幕源（云端 Whisper）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--sheet <id>', '制片单 ID');
    cmd.option('--provider <provider>', 'ASR 通道（当前仅 cloud）', 'cloud');
    cmd.option('--consent', '确认将音频上传到云端 ASR（必须显式提供）');
    cmd.option('--model <model>', '覆盖 asr.cloud.model');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as {
        sheet?: string;
        provider?: string;
        consent?: boolean;
        model?: string;
      };
      sheetAsrFlags.sheet = opts.sheet ?? '';
      sheetAsrFlags.provider = opts.provider ?? 'cloud';
      sheetAsrFlags.consent = opts.consent === true;
      sheetAsrFlags.model = opts.model;
    });
  },
  async run(_argv, ctx) {
    const result = await runSheetAsr({
      root: ctx.root,
      sheetId: sheetAsrFlags.sheet,
      provider: sheetAsrFlags.provider as 'cloud',
      consent:
        sheetAsrFlags.consent || ctx.env['MEDIADESK_ASR_CLOUD_CONSENT'] === '1',
      env: ctx.env,
      logger: ctx.logger,
      ...(sheetAsrFlags.model === undefined ? {} : { cloud: { model: sheetAsrFlags.model } }),
    });
    return {
      data: {
        sheetId: result.sheetId,
        accountId: result.accountId,
        asrFile: result.asrFile,
        segmentCount: result.segmentCount,
        durationMs: result.durationMs,
        provider: result.provider,
        model: result.model,
        language: result.language,
      },
      human: `已生成字幕源 ${result.asrFile}（${result.segmentCount} 段，${result.durationMs}ms）`,
    };
  },
});
