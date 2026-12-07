import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import type { Command } from 'commander';
import { defineCommand } from '../define.js';

interface VersionFlags {
  account: string | undefined;
  sheet: string | undefined;
  record: boolean;
  list: boolean;
  select: string | undefined;
  teleprompter: string | undefined;
  origin: string | undefined;
  file: string | undefined;
  facts: string | undefined;
  expectedRevision: string | undefined;
  confirmFacts: boolean;
  author: string | undefined;
}

const flags: VersionFlags = {
  account: undefined,
  sheet: undefined,
  record: false,
  list: false,
  select: undefined,
  teleprompter: undefined,
  origin: undefined,
  file: undefined,
  facts: undefined,
  expectedRevision: undefined,
  confirmFacts: false,
  author: undefined,
};

async function readJson(path: string | undefined, field: string): Promise<unknown> {
  if (path === undefined) {
    return undefined;
  }
  try {
    return JSON.parse(await readFile(resolve(path), 'utf8')) as unknown;
  } catch (error) {
    throw new MdeskError('MD_SCRIPT_VERSION_INVALID', `${field} 文件不可读或不是合法 JSON`, {
      cause: error,
      details: { field },
    });
  }
}

export const command = defineCommand({
  path: ['script', 'version'],
  summary: '脚本版本：记录模型初稿/人工修改、选定定稿、事实复核与提词稿导出',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--account <id>', '账号 ID');
    cmd.requiredOption('--sheet <sheet_id>', '制片单 ID');
    cmd.option('--record', '记录一个新版本');
    cmd.option('--origin <model|human>', '版本来源（model 初稿 / human 人工修改）');
    cmd.option('--file <path>', '版本正文 markdown 文件');
    cmd.option('--facts <path>', '已确认事实 JSON 数组（字符串）');
    cmd.option('--expected-revision <n>', '迟到闸门：模型任务开始时的 revision');
    cmd.option('--author <who>', '作者标识');
    cmd.option('--list', '列出全部版本（三态）');
    cmd.option('--select <version_id>', '选定/定稿某版本');
    cmd.option('--teleprompter <version_id>', '导出提词稿纯文本');
    cmd.option('--confirm-facts', '事实被改动时显式确认复核（选定定稿用）');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as {
        account?: string;
        sheet?: string;
        record?: boolean;
        list?: boolean;
        select?: string;
        teleprompter?: string;
        origin?: string;
        file?: string;
        facts?: string;
        expectedRevision?: string;
        confirmFacts?: boolean;
        author?: string;
      };
      flags.account = opts.account;
      flags.sheet = opts.sheet;
      flags.record = opts.record === true;
      flags.list = opts.list === true;
      flags.select = opts.select;
      flags.teleprompter = opts.teleprompter;
      flags.origin = opts.origin;
      flags.file = opts.file;
      flags.facts = opts.facts;
      flags.expectedRevision = opts.expectedRevision;
      flags.confirmFacts = opts.confirmFacts === true;
      flags.author = opts.author;
    });
  },
  async run(_argv, ctx) {
    const accountId = flags.account ?? '';
    const sheetId = flags.sheet ?? '';
    if (accountId.length === 0 || sheetId.length === 0) {
      throw new MdeskError('MD_USAGE', '需要 --account 与 --sheet', {
        remediation: 'mdesk script version --account <id> --sheet <sheet_id> [--record|--list|--select|--teleprompter]',
      });
    }
    const {
      checkFactsChanged,
      readScriptVersionContent,
      readScriptVersionIndex,
      recordScriptVersion,
      selectScriptVersion,
      toTeleprompterText,
    } = await import('@mediadesk/core');

    if (flags.record) {
      if (flags.origin !== 'model' && flags.origin !== 'human') {
        throw new MdeskError('MD_USAGE', '--record 需要 --origin model|human', {
          details: { field: 'origin' },
        });
      }
      if (flags.file === undefined) {
        throw new MdeskError('MD_USAGE', '--record 需要 --file <markdown>', {
          details: { field: 'file' },
        });
      }
      let content: string;
      try {
        content = await readFile(resolve(flags.file), 'utf8');
      } catch (error) {
        throw new MdeskError('MD_SCRIPT_VERSION_INVALID', '版本正文不可读', {
          cause: error,
          details: { field: 'file' },
        });
      }
      if (content.trim().length === 0) {
        throw new MdeskError('MD_SCRIPT_VERSION_INVALID', '版本正文不能为空', {
          details: { field: 'file' },
        });
      }
      const factsRaw = await readJson(flags.facts, 'facts');
      if (factsRaw !== undefined && (!Array.isArray(factsRaw) || factsRaw.some((v) => typeof v !== 'string'))) {
        throw new MdeskError('MD_SCRIPT_VERSION_INVALID', '--facts 必须是字符串数组', {
          details: { field: 'facts' },
        });
      }
      const expectedRevision =
        flags.expectedRevision === undefined ? undefined : Number(flags.expectedRevision);
      if (
        expectedRevision !== undefined &&
        (!Number.isInteger(expectedRevision) || expectedRevision < 0)
      ) {
        throw new MdeskError('MD_SCRIPT_VERSION_INVALID', '--expected-revision 必须是非负整数', {
          details: { field: 'expected_revision' },
        });
      }
      const result = await recordScriptVersion({
        root: ctx.root,
        accountId,
        sheetId,
        origin: flags.origin,
        author: flags.author ?? (flags.origin === 'human' ? 'editor' : 'model'),
        content,
        ...(factsRaw === undefined ? {} : { factRefs: factsRaw as string[] }),
        ...(expectedRevision === undefined ? {} : { expectedRevision }),
      });
      if (result.dropped) {
        return {
          data: { dropped: true, reason: result.reason, revision: result.index.revision },
          human: `迟到结果已丢弃：${result.reason ?? '人工修改优先'}（当前 revision ${String(result.index.revision)}）`,
        };
      }
      return {
        data: {
          dropped: false,
          version: result.version,
          revision: result.index.revision,
          factChanges: checkFactsChanged(result.version?.fact_refs ?? [], content),
        },
        human: `已记录版本 ${result.version?.version_id ?? ''}（${flags.origin}，revision ${String(result.index.revision)}）`,
      };
    }

    if (flags.select !== undefined) {
      const index = await readScriptVersionIndex(ctx.root, accountId, sheetId);
      const target = index.versions.find((version) => version.version_id === flags.select);
      if (target === undefined) {
        throw new MdeskError('MD_SCRIPT_VERSION_INVALID', '脚本版本不存在', {
          details: { version_id: flags.select },
        });
      }
      const content = await readScriptVersionContent(ctx.root, accountId, sheetId, target.version_id);
      const factChanges = checkFactsChanged(target.fact_refs, content);
      if (factChanges.length > 0 && !flags.confirmFacts) {
        throw new MdeskError('MD_SCRIPT_FACT_REVIEW_REQUIRED', '已确认事实被改动，需人工复核', {
          remediation: '核对事实后使用 --confirm-facts 重新选定',
          details: { version_id: target.version_id, changes: factChanges },
        });
      }
      const selected = await selectScriptVersion({
        root: ctx.root,
        accountId,
        sheetId,
        versionId: flags.select,
        ...(flags.confirmFacts ? { confirmFacts: true } : {}),
      });
      return {
        data: { version: selected.version, index: selected.index, factChanges },
        human: `已定稿版本 ${selected.version.version_id}${factChanges.length > 0 ? '（已确认事实改动）' : ''}`,
      };
    }

    if (flags.teleprompter !== undefined) {
      const content = await readScriptVersionContent(ctx.root, accountId, sheetId, flags.teleprompter);
      const text = toTeleprompterText(content);
      return {
        data: { versionId: flags.teleprompter, text },
        human: text,
      };
    }

    // 默认/--list：列出三态。
    const index = await readScriptVersionIndex(ctx.root, accountId, sheetId);
    return {
      data: {
        revision: index.revision,
        selectedVersionId: index.selected_version_id,
        finalized: index.finalized,
        versions: index.versions,
      },
      human:
        index.versions.length === 0
          ? '暂无脚本版本；先 mdesk sheet script 生成模型初稿'
          : index.versions
              .map(
                (version) =>
                  `${version.version_id} [${version.origin}] rev${String(version.revision)}${version.finalized ? ' ★定稿' : ''} ${version.content_ref}`,
              )
              .join('\n'),
    };
  },
});
