import { MdeskError } from '@mediadesk/core';
import { defineCommand } from '../define.js';

export const command = defineCommand({
  path: ['sheet', 'new'],
  summary: '创建制片单（I6 实现，当前为占位）',
  run(): never {
    throw new MdeskError('MD_NOT_IMPLEMENTED', 'sheet new 尚未实现', {
      remediation: '该命令将在 I6 中实现；当前仅提供命令发现与帮助',
      details: { issue: 6 },
    });
  },
});