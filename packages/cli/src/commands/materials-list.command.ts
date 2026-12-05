import { MdeskError } from '@mediadesk/core';
import {
  MaterialsStore,
  type MaterialLicense,
} from '@mediadesk/materials';
import type { Command } from 'commander';
import { defineCommand } from '../define.js';

const MATERIAL_LICENSES = new Set<MaterialLicense>([
  'public_domain',
  'licensed_api',
  'user_owned',
  'user_authorized',
  'unknown',
]);

interface MaterialsListFlags {
  account: string | undefined;
  tag: string | undefined;
  license: string | undefined;
  status: string | undefined;
  includeExpired: boolean;
}

const materialsListFlags: MaterialsListFlags = {
  account: undefined,
  tag: undefined,
  license: undefined,
  status: undefined,
  includeExpired: false,
};

export const command = defineCommand({
  path: ['materials', 'list'],
  summary: '按账号/标签/许可证/状态检索公海素材（只读）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.option('--account <id>', '账号过滤');
    cmd.option('--tag <tag>', '标签过滤');
    cmd.option('--license <license>', '许可证过滤');
    cmd.option('--status <status>', 'metadata_only|authorized_asset');
    cmd.option('--include-expired', '包含已过期未 pin 素材');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as {
        account?: string;
        tag?: string;
        license?: string;
        status?: string;
        includeExpired?: boolean;
      };
      materialsListFlags.account = opts.account;
      materialsListFlags.tag = opts.tag;
      materialsListFlags.license = opts.license;
      materialsListFlags.status = opts.status;
      materialsListFlags.includeExpired = opts.includeExpired === true;
    });
  },
  async run(_argv, ctx) {
    if (
      materialsListFlags.license !== undefined &&
      !MATERIAL_LICENSES.has(materialsListFlags.license as MaterialLicense)
    ) {
      throw new MdeskError('MD_SCHEMA_INVALID', 'license 非法', {
        details: { field: 'license' },
      });
    }
    if (
      materialsListFlags.status !== undefined &&
      materialsListFlags.status !== 'metadata_only' &&
      materialsListFlags.status !== 'authorized_asset'
    ) {
      throw new MdeskError('MD_SCHEMA_INVALID', 'status 非法', {
        details: { field: 'status' },
      });
    }
    const store = new MaterialsStore({ root: ctx.root });
    const items = await store.list({
      ...(materialsListFlags.account === undefined
        ? {}
        : { accountId: materialsListFlags.account }),
      ...(materialsListFlags.tag === undefined ? {} : { tag: materialsListFlags.tag }),
      ...(materialsListFlags.license === undefined
        ? {}
        : { license: materialsListFlags.license as MaterialLicense }),
      ...(materialsListFlags.status === undefined
        ? {}
        : { status: materialsListFlags.status as 'metadata_only' | 'authorized_asset' }),
      includeExpired: materialsListFlags.includeExpired,
    });
    return {
      data: {
        count: items.length,
        items,
      },
      human: `公海素材 ${items.length} 条`,
    };
  },
});