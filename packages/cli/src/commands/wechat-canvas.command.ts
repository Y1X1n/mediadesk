import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { MdeskError, WECHAT_THEMES, type WechatTheme } from '@mediadesk/core';
import {
  buildTitlesFor,
  buildWechatArticle,
  exportWechatArticle,
  humanizeMarkdown,
  importWechatMarkdown,
  isWechatTheme,
  previewThemes,
  type WechatHumanizeEngine,
} from '@mediadesk/wechat';
import type { Command } from 'commander';
import { defineCommand } from '../define.js';

interface WechatCanvasFlags {
  account: string;
  sheet: string | undefined;
  input: string;
  title: string;
  author: string;
  digest: string;
  theme: string;
  images: string | undefined;
  humanize: boolean;
  export: boolean;
  out: string | undefined;
}

const flags: WechatCanvasFlags = {
  account: '',
  sheet: undefined,
  input: '',
  title: '',
  author: '',
  digest: '',
  theme: 'minimal',
  images: undefined,
  humanize: false,
  export: false,
  out: undefined,
};

/** 离线 fixture 人味引擎：不联网；仅做确定性口语化，数字保持。 */
export function createWechatFixtureEngine(): WechatHumanizeEngine {
  return {
    async humanize(input) {
      return input.text;
    },
    async deaiQa(input) {
      return input.text;
    },
  };
}

interface ImageMeta {
  path: string;
  bytes: number;
  alt?: string;
}

function parseImageMeta(raw: string | undefined): ImageMeta[] {
  if (raw === undefined || raw.trim().length === 0) {
    return [];
  }
  let value: unknown;
  try {
    value = JSON.parse(raw) as unknown;
  } catch (error) {
    throw new MdeskError('MD_WECHAT_INVALID', '--images 必须是 JSON 数组', {
      cause: error,
      details: { field: 'images' },
    });
  }
  if (!Array.isArray(value)) {
    throw new MdeskError('MD_WECHAT_INVALID', '--images 必须是 JSON 数组', {
      details: { field: 'images' },
    });
  }
  return value.map((entry, index) => {
    const record = entry as Record<string, unknown> | null;
    if (
      typeof record !== 'object' ||
      record === null ||
      typeof record['path'] !== 'string' ||
      record['path'].length === 0
    ) {
      throw new MdeskError('MD_WECHAT_INVALID', '图片条目缺少 path', {
        details: { index },
      });
    }
    const bytes = Number(record['bytes']);
    return {
      path: record['path'],
      bytes: Number.isFinite(bytes) ? bytes : 0,
      ...(typeof record['alt'] === 'string' ? { alt: record['alt'] } : {}),
    };
  });
}

export const command = defineCommand({
  path: ['wechat', 'canvas'],
  summary: '公众号本地画布：md/txt 导入、排版、6 标题、2.35:1 封面、导出（V22-WX1）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--account <id>', '账号 ID');
    cmd.option('--sheet <id>', '制片单 ID（可选；缺省写账号级 wechat/）');
    cmd.requiredOption('--input <path>', '输入 .md/.txt 绝对或工作区相对路径');
    cmd.option('--title <title>', '标题（≤32）', '未命名文章');
    cmd.option('--author <author>', '作者（≤16）', '主理人');
    cmd.option('--digest <digest>', '摘要（≤120）', '本地画布草稿');
    cmd.option('--theme <theme>', `排版主题：${WECHAT_THEMES.join('|')}`, 'minimal');
    cmd.option('--images <json>', '图片元数据 JSON：[{path,bytes,alt}]');
    cmd.option('--humanize', '启用人味改写（离线 fixture）');
    cmd.option('--export', '导出 HTML/封面/图片清单/ZIP');
    cmd.option('--out <dir>', '导出目录（可选，仅用于提示）');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as {
        account?: string;
        sheet?: string;
        input?: string;
        title?: string;
        author?: string;
        digest?: string;
        theme?: string;
        images?: string;
        humanize?: boolean;
        export?: boolean;
        out?: string;
      };
      flags.account = opts.account ?? '';
      flags.sheet = opts.sheet;
      flags.input = opts.input ?? '';
      flags.title = opts.title ?? '未命名文章';
      flags.author = opts.author ?? '主理人';
      flags.digest = opts.digest ?? '本地画布草稿';
      flags.theme = opts.theme ?? 'minimal';
      flags.images = opts.images;
      flags.humanize = opts.humanize === true;
      flags.export = opts.export === true;
      flags.out = opts.out;
    });
  },
  async run(_argv, ctx) {
    return runWechatCanvas(ctx.root, flags);
  },
});

export async function runWechatCanvas(
  root: string,
  options: WechatCanvasFlags,
): Promise<{ data: Record<string, unknown>; human: string }> {
    const flags = options;
    if (flags.account.length === 0) {
      throw new MdeskError('MD_WECHAT_INVALID', '需要 --account', {
        details: { field: 'account_id' },
      });
    }
    if (!isWechatTheme(flags.theme)) {
      throw new MdeskError('MD_WECHAT_INVALID', 'theme 非法', {
        remediation: `使用 ${WECHAT_THEMES.join('/')}`,
        details: { field: 'theme' },
      });
    }
    const theme = flags.theme as WechatTheme;
    const inputPath = flags.input;
    if (!/\.(md|markdown|txt)$/i.test(extname(inputPath))) {
      throw new MdeskError('MD_WECHAT_IMPORT', '仅支持 .md/.markdown/.txt', {
        details: { field: 'input' },
      });
    }
    const raw = await readFile(inputPath, 'utf8').catch((error: unknown) => {
      throw new MdeskError('MD_WECHAT_IMPORT', '输入文件不可读', {
        cause: error,
        details: { field: 'input' },
      });
    });
    const images = parseImageMeta(flags.images);
    const imported = importWechatMarkdown({ source: raw, images });
    let source = raw;
    if (flags.humanize) {
      source = await humanizeMarkdown(raw, {
        engine: createWechatFixtureEngine(),
        accountId: flags.account,
        sheetId: flags.sheet ?? 'wechat',
      });
    }
    const parsed = flags.humanize
      ? importWechatMarkdown({ source, images }).parsed
      : imported.parsed;
    const built = await buildWechatArticle({
      root,
      accountId: flags.account,
      ...(flags.sheet === undefined ? {} : { sheetId: flags.sheet }),
      title: flags.title,
      author: flags.author,
      digest: flags.digest,
      theme,
      parsed,
    });
    const previews = previewThemes(parsed, WECHAT_THEMES);
    let exported:
      | { exportDir: string; zipPath: string; files: string[] }
      | undefined;
    if (flags.export) {
      exported = await exportWechatArticle({
        root,
        accountId: flags.account,
        ...(flags.sheet === undefined ? {} : { sheetId: flags.sheet }),
        article: built.article,
        cover: built.cover,
      });
    }
    return {
      data: {
        articleId: built.article.article_id,
        accountId: flags.account,
        sheetId: flags.sheet ?? null,
        title: built.article.title,
        theme,
        articlePath: built.articlePath,
        titles: buildTitlesFor(built.article.title, parsed),
        images: built.article.images,
        warnings: built.warnings,
        cover: { width: built.cover.width, height: built.cover.height, ratio: built.cover.ratio },
        themes: previews.map((preview) => preview.theme),
        exported: exported ?? null,
      },
      human: [
        `已生成公众号草稿：${built.articlePath}`,
        `主题 ${theme}；标题候选 ${String(built.article.title_candidates.length)} 组；封面 ${String(built.cover.width)}×${String(built.cover.height)}（2.35:1）`,
        exported === undefined
          ? '未导出（加 --export 生成 HTML/封面/图片清单/ZIP）'
          : `已导出：${exported.exportDir}（${exported.files.join(', ')}）`,
      ].join('\n'),
    };
}
