import { MdeskError } from '@mediadesk/core';
import { defineCommand } from '../define.js';

export const command = defineCommand({
  path: ['corpus', 'add'],
  summary: '导入语料（I5 实现，当前为占位）',
  run(): never {
    throw new MdeskError('MD_NOT_IMPLEMENTED', 'corpus add 尚未实现', {
      remediation: '该命令将在 I5 中实现；当前仅提供命令发现与帮助',
      details: { issue: 5 },
    });
  },
});