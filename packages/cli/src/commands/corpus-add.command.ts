import { MdeskError, addCorpus, type CorpusSource } from '@mediadesk/core';
import type { Command } from 'commander';
import { defineCommand } from '../define.js';

interface CorpusAddFlags {
  account: string;
  file: string | undefined;
  text: string | undefined;
  title: string | undefined;
  source: string | undefined;
  tags: string[] | undefined;
}

const corpusAddFlags: CorpusAddFlags = {
  account: '',
  file: undefined,
  text: undefined,
  title: undefined,
  source: undefined,
  tags: undefined,
};

export const command = defineCommand({
  path: ['corpus', 'add'],
  summary: '导入语料（文件或文本，SHA-256 去重）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--account <id>', '账号 ID');
    cmd.option('--file <path>', '语料文件路径（可与 --text 二选一）');
    cmd.option('--text <text>', '语料文本（可与 --file 二选一）');
    cmd.option('--title <title>', '标题（缺省取首行/文件名）');
    cmd.option('--source <source>', 'voice_transcript|chat_log|jianying_txt|manual');
    cmd.option('--tags <tags>', '逗号分隔标签，如 开场,反转');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as {
        account?: string;
        file?: string;
        text?: string;
        title?: string;
        source?: string;
        tags?: string;
      };
      corpusAddFlags.account = opts.account ?? '';
      corpusAddFlags.file = opts.file;
      corpusAddFlags.text = opts.text;
      corpusAddFlags.title = opts.title;
      corpusAddFlags.source = opts.source;
      corpusAddFlags.tags =
        opts.tags === undefined
          ? undefined
          : opts.tags
              .split(',')
              .map((tag) => tag.trim())
              .filter((tag) => tag.length > 0);
    });
  },
  async run(_argv, ctx) {
    const hasFile = corpusAddFlags.file !== undefined;
    const hasText = corpusAddFlags.text !== undefined;
    if (hasFile === hasText) {
      throw new MdeskError('MD_CORPUS_INPUT', '--file 与 --text 必须二选一', {
        exitCode: 2,
        remediation: '只提供 --file 或 --text 其中一个',
      });
    }

    const result = await addCorpus({
      root: ctx.root,
      accountId: corpusAddFlags.account,
      ...(corpusAddFlags.file === undefined ? {} : { file: corpusAddFlags.file }),
      ...(corpusAddFlags.text === undefined ? {} : { text: corpusAddFlags.text }),
      ...(corpusAddFlags.title === undefined ? {} : { title: corpusAddFlags.title }),
      ...(corpusAddFlags.source === undefined
        ? {}
        : { source: corpusAddFlags.source as CorpusSource }),
      ...(corpusAddFlags.tags === undefined ? {} : { tags: corpusAddFlags.tags }),
    });
    return {
      data: {
        corpusId: result.corpusId,
        duplicate: result.duplicate,
        title: result.title,
        charCount: result.charCount,
        textFile: result.textFile,
      },
      warnings: result.warnings,
      human: result.duplicate
        ? `语料已存在 ${result.corpusId}（duplicate）`
        : `已入库语料 ${result.corpusId}`,
    };
  },
});