import { initAccount } from '@mediadesk/core';
import type { Command } from 'commander';
import { defineCommand } from '../define.js';

interface AccountInitFlags {
  id: string;
  mode: number;
  name: string | undefined;
  role: string | undefined;
  audience: string | undefined;
  cta: string | undefined;
  matrixGroup: string | undefined;
}

const accountInitFlags: AccountInitFlags = {
  id: '',
  mode: 0,
  name: undefined,
  role: undefined,
  audience: undefined,
  cta: undefined,
  matrixGroup: undefined,
};

export const command = defineCommand({
  path: ['account', 'init'],
  summary: '初始化账号（Mode-1/2/3）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--id <id>', '账号 ID（^[a-z][a-z0-9_]{2,31}$）');
    cmd.requiredOption('--mode <mode>', '运营模式：1、2 或 3');
    cmd.option('--name <name>', '显示名（缺省=账号 ID）');
    cmd.option('--role <role>', '出镜人设（缺省为待补充占位）');
    cmd.option('--audience <audience>', '目标受众（缺省为待补充占位）');
    cmd.option('--cta <text>', '转化口播 CTA');
    cmd.option('--matrix-group <id>', 'Mode-3 矩阵组 ID（缺省=账号 ID）');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as {
        id?: string;
        mode?: string;
        name?: string;
        role?: string;
        audience?: string;
        cta?: string;
        matrixGroup?: string;
      };
      accountInitFlags.id = opts.id ?? '';
      accountInitFlags.mode = Number(opts.mode);
      accountInitFlags.name = opts.name;
      accountInitFlags.role = opts.role;
      accountInitFlags.audience = opts.audience;
      accountInitFlags.cta = opts.cta;
      accountInitFlags.matrixGroup = opts.matrixGroup;
    });
  },
  async run(_argv, ctx) {
    const result = await initAccount({
      root: ctx.root,
      id: accountInitFlags.id,
      mode: accountInitFlags.mode,
      ...(accountInitFlags.name === undefined ? {} : { name: accountInitFlags.name }),
      ...(accountInitFlags.role === undefined ? {} : { role: accountInitFlags.role }),
      ...(accountInitFlags.audience === undefined
        ? {}
        : { audience: accountInitFlags.audience }),
      ...(accountInitFlags.cta === undefined ? {} : { cta: accountInitFlags.cta }),
      ...(accountInitFlags.matrixGroup === undefined
        ? {}
        : { matrixGroup: accountInitFlags.matrixGroup }),
    });
    return {
      data: {
        accountId: result.accountId,
        mode: result.mode,
        paths: result.paths,
      },
      warnings: result.warnings,
      human: `已创建账号 ${result.accountId}（Mode-${result.mode}）`,
    };
  },
});