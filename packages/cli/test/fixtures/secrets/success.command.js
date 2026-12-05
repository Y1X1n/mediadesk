import { homedir } from 'node:os';
import { join } from 'node:path';

export const command = {
  path: ['secret', 'success'],
  summary: '脱敏成功夹具',
  run: async (_argv, ctx) => ({
    data: {
      root: ctx.root,
      home: homedir(),
      homeFile: join(homedir(), 'private-data.txt'),
      api_key: 'sk-supersecretvalue1234567890',
      token: 'plain-token-value',
      header: 'Bearer abc.def.ghi',
      privateKey:
        '-----BEGIN PRIVATE KEY-----\nsecretmaterial\n-----END PRIVATE KEY-----',
      absolute: '/tmp/secret-file.txt',
    },
    warnings: ['warning Bearer abcdef', `warning ${join(homedir(), 'cache.txt')}`],
    human: `人类输出 root=${ctx.root} home=${homedir()} Bearer abcdef`,
  }),
};