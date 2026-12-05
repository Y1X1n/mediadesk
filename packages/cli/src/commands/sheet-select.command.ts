import {
  MdeskError,
  selectScriptVariant,
  type ScriptVariantId,
} from '@mediadesk/core';
import type { Command } from 'commander';
import { defineCommand } from '../define.js';

interface SheetSelectFlags {
  account: string | undefined;
  sheet: string;
  variant: string;
}

const sheetSelectFlags: SheetSelectFlags = {
  account: undefined,
  sheet: '',
  variant: '',
};

function requireVariantId(value: string): ScriptVariantId {
  if (value === 'v1' || value === 'v2' || value === 'v3') {
    return value;
  }
  throw new MdeskError('MD_SCHEMA_INVALID', 'variant 必须为 v1/v2/v3', {
    remediation: '使用 --variant v1|v2|v3',
    details: { field: 'variant' },
  });
}

export const command = defineCommand({
  path: ['sheet', 'select'],
  summary: '人工选定一版脚本并推进到 2_scripted（S2-2）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--sheet <sheet_id>', '制片单 ID');
    cmd.option('--account <id>', '账号 ID（缺省自动定位）');
    cmd.requiredOption('--variant <variant>', 'v1|v2|v3');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as {
        account?: string;
        sheet?: string;
        variant?: string;
      };
      sheetSelectFlags.account = opts.account;
      sheetSelectFlags.sheet = opts.sheet ?? '';
      sheetSelectFlags.variant = opts.variant ?? '';
    });
  },
  async run(_argv, ctx) {
    const result = await selectScriptVariant({
      root: ctx.root,
      sheetId: sheetSelectFlags.sheet,
      variantId: requireVariantId(sheetSelectFlags.variant),
      ...(sheetSelectFlags.account === undefined
        ? {}
        : { accountId: sheetSelectFlags.account }),
    });
    return {
      data: {
        accountId: result.accountId,
        sheetId: result.sheetId,
        variantId: result.variantId,
        status: result.status,
        path: result.scriptFinalPath,
      },
      human: [
        `已选定 ${result.variantId}，写入 script_final.md`,
        `制片单 ${result.sheetId} 已推进到 2_scripted`,
      ].join('\n'),
    };
  },
});