// 仅测试可见的夹具命令：验证命令自动发现，不进入生产 dist。
export const command = {
  path: ['fixture', 'ping'],
  summary: '测试夹具命令（仅测试可见）',
  run: async () => ({
    data: { fixture: true, ping: 'pong' },
    warnings: [],
  }),
};