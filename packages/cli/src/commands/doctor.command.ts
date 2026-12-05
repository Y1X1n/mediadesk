import { MdeskError } from '@mediadesk/core';
import { defineCommand } from '../define.js';

export const command = defineCommand({
  path: ['doctor'],
  summary: '环境与配置诊断（I3 实现，当前为占位）',
  run(): never {
    throw new MdeskError('MD_NOT_IMPLEMENTED', 'doctor 尚未实现', {
      remediation: '该命令将在 I3 中实现；当前仅提供命令发现与帮助',
      details: { issue: 3 },
    });
  },
});