import { MdeskError, runDoctor, type DoctorResult } from '@mediadesk/core';
import { defineCommand } from '../define.js';
import type { Command } from 'commander';

const doctorFlags = {
  strict: false,
  online: false,
  requireJianying: false,
};

function doctorFailureCode(id: string | undefined): string {
  if (id === 'node.version') {
    return 'MD_ENV_NODE';
  }
  if (id === 'root.exists') {
    return 'MD_ROOT_MISSING';
  }
  if (id === 'root.writable') {
    return 'MD_ROOT_NOT_WRITABLE';
  }
  return 'MD_CFG_INVALID';
}

function formatDoctorHuman(result: DoctorResult): string {
  const lines = [
    `doctor 检查结果：pass ${result.summary.pass} / warn ${result.summary.warn} / fail ${result.summary.fail}`,
  ];
  for (const check of result.checks) {
    lines.push(`[${check.status}] ${check.id}: ${check.message}`);
  }
  return lines.join('\n');
}

export const command = defineCommand({
  path: ['doctor'],
  summary: '环境与配置诊断',
  configure(cmd: Command) {
    cmd.option('--strict', '将 warning 视为失败');
    cmd.option('--online', '执行无凭证 HTTPS 可达性检查');
    cmd.option('--require-jianying', '剪映草稿目录缺失视为失败');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as {
        strict?: boolean;
        online?: boolean;
        requireJianying?: boolean;
      };
      doctorFlags.strict = opts.strict === true;
      doctorFlags.online = opts.online === true;
      doctorFlags.requireJianying = opts.requireJianying === true;
    });
  },
  async run(_argv, ctx) {
    const result = await runDoctor({
      root: ctx.root,
      strict: doctorFlags.strict,
      online: doctorFlags.online,
      requireJianying: doctorFlags.requireJianying,
      env: ctx.env,
    });
    if (result.summary.fail > 0) {
      const firstFail = result.checks.find((check) => check.status === 'fail');
      throw new MdeskError(
        doctorFailureCode(firstFail?.id),
        `doctor 检查未通过：${result.summary.fail} 项失败`,
        {
          remediation: '按 checks[].remediation 修复后重试',
          details: result,
        },
      );
    }
    const warnings = result.checks
      .filter((check) => check.status === 'warn')
      .map((check) => `${check.id}: ${check.message}`);
    return {
      data: result,
      warnings,
      human: formatDoctorHuman(result),
    };
  },
});