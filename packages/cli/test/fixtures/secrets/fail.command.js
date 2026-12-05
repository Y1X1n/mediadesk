import { homedir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '@mediadesk/core';

export const command = {
  path: ['secret', 'fail'],
  summary: '脱敏失败夹具',
  run: async (_argv, ctx) => {
    throw new MdeskError(
      'MD_SCHEMA_INVALID',
      'failed for sk-supersecretvalue1234567890 and Bearer abc.def.ghi',
      {
        remediation: `检查 ${ctx.root} 与 ${join(homedir(), 'private-data.txt')}`,
        details: {
          token: 'plain-token-value',
          root: ctx.root,
          home: homedir(),
          privateKey:
            '-----BEGIN PRIVATE KEY-----\nsecretmaterial\n-----END PRIVATE KEY-----',
        },
      },
    );
  },
};