import { MdeskError } from '@mediadesk/core';

// 仅测试可见的未实现夹具命令：验证 MD_NOT_IMPLEMENTED/退出 6，不进入生产 dist。
export const command = {
  path: ['fixture', 'stub'],
  summary: '测试未实现夹具命令（仅测试可见）',
  run() {
    throw new MdeskError('MD_NOT_IMPLEMENTED', 'fixture stub 尚未实现', {
      remediation: '仅用于 CLI 桩命令测试',
      details: { fixture: true },
    });
  },
};
