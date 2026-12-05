import { createSheet, type GoalType } from '@mediadesk/core';
import type { Command } from 'commander';
import { defineCommand } from '../define.js';

interface SheetNewFlags {
  account: string;
  idea: string;
  goal: string | undefined;
  framework: string | undefined;
  corpusIds: string[] | undefined;
}

const sheetNewFlags: SheetNewFlags = {
  account: '',
  idea: '',
  goal: undefined,
  framework: undefined,
  corpusIds: undefined,
};

export const command = defineCommand({
  path: ['sheet', 'new'],
  summary: '创建首张 1_brief 制片单',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--account <id>', '账号 ID');
    cmd.requiredOption('--idea <idea>', '真实素材（1–2000 字）');
    cmd.option('--goal <goal>', 'traffic|persona|conversion');
    cmd.option('--framework <path>', 'public_pool/frameworks/ 下相对路径');
    cmd.option('--corpus <id...>', '本账号已有语料 ID');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as {
        account?: string;
        idea?: string;
        goal?: string;
        framework?: string;
        corpus?: string | string[];
      };
      sheetNewFlags.account = opts.account ?? '';
      sheetNewFlags.idea = opts.idea ?? '';
      sheetNewFlags.goal = opts.goal;
      sheetNewFlags.framework = opts.framework;
      sheetNewFlags.corpusIds =
        opts.corpus === undefined
          ? undefined
          : Array.isArray(opts.corpus)
            ? opts.corpus
            : [opts.corpus];
    });
  },
  async run(_argv, ctx) {
    const result = await createSheet({
      root: ctx.root,
      accountId: sheetNewFlags.account,
      idea: sheetNewFlags.idea,
      ...(sheetNewFlags.goal === undefined
        ? {}
        : { goal: sheetNewFlags.goal as GoalType }),
      ...(sheetNewFlags.framework === undefined
        ? {}
        : { framework: sheetNewFlags.framework }),
      ...(sheetNewFlags.corpusIds === undefined
        ? {}
        : { corpusIds: sheetNewFlags.corpusIds }),
    });
    return {
      data: {
        sheetId: result.sheetId,
        accountId: result.accountId,
        status: result.status,
        path: result.path,
      },
      human: [
        `已创建制片单 ${result.sheetId}（1_brief）`,
        '下一步：mdesk sheet script（S2）',
      ].join('\n'),
    };
  },
});