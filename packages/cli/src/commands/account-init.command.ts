import { MdeskError } from '@mediadesk/core';
import { defineCommand } from '../define.js';

export const command = defineCommand({
  path: ['account', 'init'],
  summary: '初始化账号（I4 实现，当前为占位）',
  run(): never {
    throw new MdeskError('MD_NOT_IMPLEMENTED', 'account init 尚未实现', {
      remediation: '该命令将在 I4 中实现；当前仅提供命令发现与帮助',
      details: { issue: 4 },
    });
  },
});