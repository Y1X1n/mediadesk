import { readFile } from 'node:fs/promises';
import { MdeskError } from '@mediadesk/core';
import {
  MATERIAL_STORE_INVALID,
  MaterialsStore,
  parseUserExportFile,
  type MaterialLicense,
  type UserExportRecord,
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

interface MaterialsImportFlags {
  file: string | undefined;
  url: string | undefined;
  title: string | undefined;
  summary: string | undefined;
  license: string | undefined;
  account: string | undefined;
  tags: string[] | undefined;
}

const materialsImportFlags: MaterialsImportFlags = {
  file: undefined,
  url: undefined,
  title: undefined,
  summary: undefined,
  license: undefined,
  account: undefined,
  tags: undefined,
};

function parseLicense(value: string | undefined): MaterialLicense | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!MATERIAL_LICENSES.has(value as MaterialLicense)) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'license 非法', {
      remediation: '使用 public_domain/licensed_api/user_owned/user_authorized/unknown',
      details: { field: 'license' },
    });
  }
  return value as MaterialLicense;
}

export const command = defineCommand({
  path: ['materials', 'import'],
  summary: '导入用户提供的 JSON/链接元数据（不访问网络）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.option('--file <path>', '用户导出 JSON 文件');
    cmd.option('--url <url>', '链接元数据 URL');
    cmd.option('--title <title>', '链接标题');
    cmd.option('--summary <summary>', '链接摘要');
    cmd.option('--license <license>', '许可证');
    cmd.option('--account <id>', '关联账号（可选）');
    cmd.option('--tag <tag...>', '标签（可多个）');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as {
        file?: string;
        url?: string;
        title?: string;
        summary?: string;
        license?: string;
        account?: string;
        tag?: string | string[];
      };
      materialsImportFlags.file = opts.file;
      materialsImportFlags.url = opts.url;
      materialsImportFlags.title = opts.title;
      materialsImportFlags.summary = opts.summary;
      materialsImportFlags.license = opts.license;
      materialsImportFlags.account = opts.account;
      materialsImportFlags.tags =
        opts.tag === undefined ? undefined : Array.isArray(opts.tag) ? opts.tag : [opts.tag];
    });
  },
  async run(_argv, ctx) {
    if (materialsImportFlags.file !== undefined && materialsImportFlags.url !== undefined) {
      throw new MdeskError('MD_SCHEMA_INVALID', '--file 与 --url 互斥', {
        details: { field: 'input' },
      });
    }
    let records: UserExportRecord[];
    if (materialsImportFlags.file !== undefined) {
      let text: string;
      try {
        text = await readFile(materialsImportFlags.file, 'utf8');
      } catch (error) {
        throw new MdeskError(MATERIAL_STORE_INVALID, '用户导出文件不可读', {
          cause: error,
          exitCode: 1,
          remediation: '检查 --file 路径与权限',
        });
      }
      let raw: unknown;
      try {
        raw = JSON.parse(text) as unknown;
      } catch {
        throw new MdeskError(MATERIAL_STORE_INVALID, '用户导出文件不是合法 JSON', {
          exitCode: 1,
          remediation: '修正 JSON 语法后重试',
        });
      }
      records = parseUserExportFile(raw);
    } else if (materialsImportFlags.url !== undefined) {
      if (
        materialsImportFlags.title === undefined ||
        materialsImportFlags.summary === undefined
      ) {
        throw new MdeskError('MD_SCHEMA_INVALID', '--url 需要 --title 与 --summary', {
          details: { field: 'title/summary' },
        });
      }
      records = [
        {
          canonical_url: materialsImportFlags.url,
          title: materialsImportFlags.title,
          summary: materialsImportFlags.summary,
          ...(materialsImportFlags.license === undefined
            ? { license: 'unknown' as const }
            : { license: parseLicense(materialsImportFlags.license) as MaterialLicense }),
          ...(materialsImportFlags.tags === undefined
            ? {}
            : { tags: materialsImportFlags.tags }),
        },
      ];
    } else {
      throw new MdeskError('MD_SCHEMA_INVALID', '需要 --file 或 --url', {
        details: { field: 'input' },
      });
    }

    const store = new MaterialsStore({ root: ctx.root });
    const saved = await store.importUserExport(records, {
      ...(materialsImportFlags.account === undefined
        ? {}
        : { accountId: materialsImportFlags.account }),
      actor: ctx.env['USERNAME'] ?? ctx.env['USER'] ?? 'cli',
    });
    return {
      data: {
        imported: saved.length,
        items: saved.map((result) => ({
          materialId: result.item.material_id,
          duplicate: result.duplicate,
          title: result.item.title,
          license: result.item.license,
          status: result.item.status,
        })),
      },
      human: `已导入 ${saved.length} 条素材元数据`,
    };
  },
});