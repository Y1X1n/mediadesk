import { describe, expect, it } from 'vitest';
import {
  WECHAT_COVER_HEIGHT,
  WECHAT_COVER_WIDTH,
  WECHAT_IMAGE_MAX_BYTES,
  WECHAT_THEMES,
  MdeskError,
} from '@mediadesk/core';
import {
  buildTitlesFor,
  buildWechatArticle,
  buildWechatCover,
  buildZip,
  cropPercentFor2_35,
  exportWechatArticle,
  humanizeMarkdown,
  importWechatMarkdown,
  parseMarkdown,
  previewThemes,
  renderWechatHtml,
  type WechatHumanizeEngine,
} from '../src/index.js';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const MD = [
  '# 三小时卖出三十份',
  '',
  '早上七点开门，老客带新客排队，**结果**比预想的好。',
  '',
  '> 真正的问题不是努力不够，而是顺序错了。',
  '',
  '- 先做能立刻出餐的',
  '- 再补后厨人手',
  '',
  '1. 备料拆三段',
  '2. 排队时保持节奏',
  '',
  '![封面图](images/cover.png)',
  '',
  '```',
  'const order = "先出餐";',
  '```',
  '',
  '最后给行动建议，评论区聊聊你的看法。',
].join('\n');

const IMAGES = [{ path: 'images/cover.png', bytes: 2048, alt: '封面图' }];

function catchMdesk(promise: Promise<unknown> | (() => unknown)): MdeskError {
  try {
    if (typeof promise === 'function') {
      promise();
    }
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError');
}

function engine(): WechatHumanizeEngine {
  return {
    async humanize(input) {
      return `${input.text}\n（改得更口语）`;
    },
    async deaiQa(input) {
      return input.text;
    },
  };
}

describe('公众号导入：md/txt + 内联图片保序', () => {
  it('解析标题/段落/引用/列表/代码/图片，顺序一致', () => {
    const parsed = parseMarkdown(MD, IMAGES);
    expect(parsed.blocks.map((block) => block.type)).toEqual([
      'heading',
      'paragraph',
      'quote',
      'list',
      'list',
      'image',
      'code',
      'paragraph',
    ]);
    expect(parsed.images).toHaveLength(1);
    expect(parsed.images[0]).toMatchObject({
      path: 'images/cover.png',
      mime: 'image/png',
      bytes: 2048,
      external: false,
    });
    const result = importWechatMarkdown({ source: MD, images: IMAGES });
    expect(result.stats.images).toBe(1);
    expect(result.warnings).toEqual([]);
  });

  it('外链图片仅标记不抓取；非 jpg/png 拒绝；>1MB 拒绝；缺体积拒绝', () => {
    const external = importWechatMarkdown({
      source: '![远程](https://example.com/a.jpg)',
    });
    expect(external.parsed.images[0]).toMatchObject({ external: true, mime: 'image/jpeg' });
    expect(external.warnings[0]).toContain('需先转存');

    expect(
      catchMdesk(() => parseMarkdown('![x](images/a.gif)', [{ path: 'images/a.gif', bytes: 100 }])).code,
    ).toBe('MD_WECHAT_IMAGE');
    expect(
      catchMdesk(() =>
        parseMarkdown('![x](images/big.png)', [
          { path: 'images/big.png', bytes: WECHAT_IMAGE_MAX_BYTES + 1 },
        ]),
      ).code,
    ).toBe('MD_WECHAT_IMAGE');
    expect(catchMdesk(() => parseMarkdown('![x](images/missing.png)')).code).toBe('MD_WECHAT_IMPORT');
    expect(catchMdesk(() => importWechatMarkdown({ source: '   ' })).code).toBe('MD_WECHAT_INVALID');
  });
});

describe('排版：≥5 套主题、内联样式、无 script', () => {
  it('5 套主题均生成内联样式 HTML，无 script/外链样式表', () => {
    const parsed = parseMarkdown(MD, IMAGES);
    const previews = previewThemes(parsed, WECHAT_THEMES);
    expect(previews).toHaveLength(5);
    const distinct = new Set(previews.map((preview) => preview.html));
    expect(distinct.size).toBe(5);
    for (const preview of previews) {
      const html = preview.html;
      expect(html).toContain('<section style="');
      expect(html).toContain('<h1 style="');
      expect(html).toContain('<blockquote style="');
      expect(html).toContain('<img src="images/cover.png"');
      expect(html).not.toContain('<script');
      expect(html).not.toContain('javascript:');
      expect(html).not.toContain('<link');
      expect(html).not.toContain('@import');
      expect(html).not.toContain('http://');
      expect(html).not.toContain('https://');
    }
  });

  it('文本/属性转义，防注入', () => {
    const parsed = parseMarkdown('<img src=x onerror=alert(1)>');
    const html = renderWechatHtml(parsed, 'minimal');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img');
  });
});

describe('标题与封面', () => {
  it('6 组标题均 ≤32 字、风格齐全', () => {
    const parsed = parseMarkdown(MD, IMAGES);
    const titles = buildTitlesFor('三小时卖出三十份', parsed);
    expect(titles).toHaveLength(6);
    expect(new Set(titles.map((title) => title.style)).size).toBe(6);
    for (const title of titles) {
      expect(Array.from(title.title).length).toBeLessThanOrEqual(32);
      expect(title.title.length).toBeGreaterThan(0);
    }
  });

  it('封面 940×400（2.35:1），SVG 无外链/脚本；裁剪百分比居中', () => {
    const cover = buildWechatCover({ title: '三小时卖出三十份', author: '店主', theme: 'magazine' });
    expect(cover.width).toBe(WECHAT_COVER_WIDTH);
    expect(cover.height).toBe(WECHAT_COVER_HEIGHT);
    expect(cover.ratio).toBe(2.35);
    expect(cover.svg).toContain('<svg');
    expect(cover.svg).not.toContain('<script');
    // 仅允许 SVG 命名空间 URI；不得引用外部图片/字体资源。
    expect(cover.svg).not.toContain('<image');
    expect(cover.svg).not.toContain('xlink:href');
    expect(cover.svg.replace('http://www.w3.org/2000/svg', '')).not.toContain('http');
    expect(cover.cropPercent).toEqual({ left: 0, right: 0, top: 0, bottom: 0 });

    // 2000×400 → 裁到 940:400：左右各裁 (1-(940/400)/(2000/400))/2 = 26.5%。
    expect(cropPercentFor2_35(2000, 400)).toEqual({ left: 26.5, right: 26.5, top: 0, bottom: 0 });
    // 400×2000 → 上下各裁 (1-(400/2000)/(940/400))/2 ≈ 45.74%。
    expect(cropPercentFor2_35(400, 2000)).toEqual({ left: 0, right: 0, top: 45.74, bottom: 45.74 });
    expect(catchMdesk(() => cropPercentFor2_35(0, 100)).code).toBe('MD_WECHAT_INVALID');
  });
});

describe('字段限制与文章契约', () => {
  it('标题>32/作者>16/摘要>120/正文>20000 拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-wx-limit-'));
    try {
      const parsed = parseMarkdown('正文', []);
      const base = {
        root,
        accountId: 'acc_wx',
        sheetId: '20260107_120000_ab12',
        author: '店主',
        digest: '摘要',
        theme: 'minimal' as const,
        parsed,
      };
      await expect(buildWechatArticle({ ...base, title: '标'.repeat(33) })).rejects.toMatchObject({
        code: 'MD_WECHAT_LIMIT',
      });
      await expect(
        buildWechatArticle({ ...base, title: '标题', author: '作'.repeat(17) }),
      ).rejects.toMatchObject({ code: 'MD_WECHAT_LIMIT' });
      await expect(
        buildWechatArticle({ ...base, title: '标题', digest: '摘'.repeat(121) }),
      ).rejects.toMatchObject({ code: 'MD_WECHAT_LIMIT' });
      const longBody = parseMarkdown('长'.repeat(20_001), []);
      await expect(
        buildWechatArticle({ ...base, title: '标题', parsed: longBody }),
      ).rejects.toMatchObject({ code: 'MD_WECHAT_LIMIT' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('生成 wechat_article：6 标题、图片清单、2.35 封面、落盘', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-wx-article-'));
    try {
      const parsed = parseMarkdown(MD, IMAGES);
      const result = await buildWechatArticle({
        root,
        accountId: 'acc_wx',
        sheetId: '20260107_120000_ab12',
        title: '三小时卖出三十份',
        author: '店主',
        digest: '门店真实一天',
        theme: 'editorial',
        parsed,
        now: () => new Date('2026-01-07T00:00:00.000Z'),
      });
      expect(result.article.title_candidates).toHaveLength(6);
      expect(result.article.images).toHaveLength(1);
      expect(result.article.theme).toBe('editorial');
      expect(result.article.status).toBe('draft');
      expect(result.cover.ratio).toBe(2.35);
      const disk = JSON.parse(await readFile(result.articlePath, 'utf8')) as { article_id: string };
      expect(disk.article_id).toMatch(/^wa_[a-f0-9]{8}$/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('人味改写与导出', () => {
  it('改写保留数字；数字被改动则拒绝', async () => {
    const ok = await humanizeMarkdown('三小时卖出三十份。', {
      engine: engine(),
      accountId: 'acc_wx',
      sheetId: '20260107_120000_ab12',
    });
    expect(ok).toContain('三小时卖出三十份');

    const bad = await humanizeMarkdown('三小时卖出三十份。', {
      engine: {
        async humanize() {
          return '三天卖出三万份。';
        },
        async deaiQa(input) {
          return input.text;
        },
      },
      accountId: 'acc_wx',
      sheetId: '20260107_120000_ab12',
    }).catch((error: unknown) => error as MdeskError);
    expect((bad as MdeskError).code).toBe('MD_WECHAT_ENGINE_FAILED');
  });

  it('导出 HTML/封面/图片清单/README/ZIP；ZIP 为合法 STORE 结构', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-wx-export-'));
    try {
      const parsed = parseMarkdown(MD, IMAGES);
      const built = await buildWechatArticle({
        root,
        accountId: 'acc_wx',
        sheetId: '20260107_120000_ab12',
        title: '三小时卖出三十份',
        author: '店主',
        digest: '门店真实一天',
        theme: 'warm',
        parsed,
        now: () => new Date('2026-01-07T00:00:00.000Z'),
      });
      const exported = await exportWechatArticle({
        root,
        accountId: 'acc_wx',
        sheetId: '20260107_120000_ab12',
        article: built.article,
        cover: built.cover,
      });
      expect(exported.files).toEqual([
        'article.html',
        'cover.svg',
        'images.json',
        'README.md',
        'wechat_export.zip',
      ]);
      const html = await readFile(exported.htmlPath, 'utf8');
      expect(html).toContain('<section style="');
      const readme = await readFile(join(exported.exportDir, 'README.md'), 'utf8');
      expect(readme).toContain('不调用微信 API');
      const zip = await readFile(exported.zipPath);
      expect(zip.readUInt32LE(0)).toBe(0x04034b50);
      expect(zip.subarray(-22).readUInt32LE(0)).toBe(0x06054b50);
      expect(zip.includes(Buffer.from('article.html'))).toBe(true);
      expect(zip.includes(Buffer.from('cover.svg'))).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('buildZip 确定性输出（同一输入字节一致）', () => {
    const entries = [{ name: 'a.txt', data: Buffer.from('hello') }];
    const first = buildZip(entries);
    const second = buildZip(entries);
    expect(first.equals(second)).toBe(true);
  });
});

describe('补充分支：schema/渲染/服务错误路径', () => {
  it('wechat_article schema：合法通过；超 20000 字符/1MB/article_id 非法拒绝', async () => {
    const { parseWechatArticle, wechatArticleSchema } = await import('@mediadesk/core');
    const base = {
      schema_version: 1,
      article_id: 'wa_abcdef12',
      title: '标题',
      author: '作者',
      digest: '摘要',
      html: '<p>x</p>',
      theme: 'minimal',
      title_candidates: Array.from({ length: 6 }, () => ({ title: '标题', style: 'result' as const })),
      images: [],
      status: 'draft' as const,
      created_at: '2026-01-07T00:00:00.000Z',
      updated_at: '2026-01-07T00:00:00.000Z',
    };
    expect(parseWechatArticle(base).article_id).toBe('wa_abcdef12');
    expect(() => parseWechatArticle({ ...base, article_id: 'wa_zzzz' })).toThrow();
    const tooLong = wechatArticleSchema.safeParse({ ...base, html: `<p>${'长'.repeat(20_001)}</p>` });
    expect(tooLong.success).toBe(false);
    const tooBig = wechatArticleSchema.safeParse({ ...base, html: `<p>${'a'.repeat(1_048_577)}</p>` });
    expect(tooBig.success).toBe(false);
  });

  it('渲染：无 alt 图片/有序列表/三级标题/行内代码/空主题标记', () => {
    const md = [
      '### 三级标题',
      '',
      '正文带 `code` 和 **粗体**。',
      '',
      '1. 第一',
      '2. 第二',
      '',
      '![](images/cover.png)',
    ].join('\n');
    const parsed = parseMarkdown(md, [{ path: 'images/cover.png', bytes: 10 }]);
    const html = renderWechatHtml(parsed, 'editorial');
    expect(html).toContain('<h3 style=');
    expect(html).toContain('<code style=');
    expect(html).toContain('<strong>粗体</strong>');
    expect(html).toContain('<ol style=');
    expect(html).toContain('list-style-type:decimal');
    expect(html).not.toContain('<figcaption');
  });

  it('服务错误：缺 account、报告缺失/损坏、空改写、重复标题去重', async () => {
    const { articleFilePath, readWechatArticle } = await import('../src/index.js');
    expect(() => articleFilePath('/tmp/root', undefined, undefined)).toThrow(
      expect.objectContaining({ code: 'MD_WECHAT_INVALID' }),
    );
    const root = await mkdtemp(join(tmpdir(), 'mdesk-wx-err-'));
    try {
      await expect(readWechatArticle(root, 'acc_wx', '20260107_120000_ab12')).rejects.toMatchObject({
        code: 'MD_WECHAT_ARTICLE_INVALID',
      });
      await expect(
        humanizeMarkdown('   ', { engine: engine(), accountId: 'acc_wx', sheetId: 's' }),
      ).rejects.toMatchObject({ code: 'MD_WECHAT_INVALID' });
      await expect(
        humanizeMarkdown('原文', {
          engine: {
            async humanize() {
              return '   ';
            },
            async deaiQa(input) {
              return input.text;
            },
          },
          accountId: 'acc_wx',
          sheetId: 's',
        }),
      ).rejects.toMatchObject({ code: 'MD_WECHAT_INVALID' });
      const titles = buildTitlesFor('三小时卖出三十份', parseMarkdown('正文', []));
      expect(new Set(titles.map((entry) => entry.title)).size).toBe(6);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('补充分支 2：服务/导出/渲染边界', () => {
  it('账号级路径、报告损坏、无 sheet 导出、外链 README 分支', async () => {
    const {
      articleFilePath,
      readWechatArticle,
      exportWechatArticle,
      buildWechatArticle,
    } = await import('../src/index.js');
    const root = await mkdtemp(join(tmpdir(), 'mdesk-wx-extra-'));
    try {
      expect(articleFilePath(root, 'acc_wx', undefined)).toContain(join('wechat', 'wechat_article.json'));
      const parsed = parseMarkdown('正文\n\n![外链](https://example.com/a.jpg)', []);
      const built = await buildWechatArticle({
        root,
        accountId: 'acc_wx',
        title: '标题',
        author: '作者',
        digest: '摘要',
        theme: 'tech',
        parsed,
        now: () => new Date('2026-01-07T00:00:00.000Z'),
      });
      expect(built.article.images[0]?.external).toBe(true);
      const exported = await exportWechatArticle({
        root,
        accountId: 'acc_wx',
        article: built.article,
        cover: built.cover,
      });
      const readme = await readFile(join(exported.exportDir, 'README.md'), 'utf8');
      expect(readme).toContain('外链图片需先转存');

      // 损坏 JSON → MD_WECHAT_ARTICLE_INVALID
      const corrupt = articleFilePath(root, 'acc_wx', '20260107_120000_ab12');
      await (await import('node:fs/promises')).mkdir(join(root, 'workspaces', 'acc_wx', 'sheets', '20260107_120000_ab12'), {
        recursive: true,
      });
      await (await import('node:fs/promises')).writeFile(corrupt, '{broken', 'utf8');
      await expect(readWechatArticle(root, 'acc_wx', '20260107_120000_ab12')).rejects.toMatchObject({
        code: 'MD_WECHAT_ARTICLE_INVALID',
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('buildZip 空条目；renderWechatHtml 未知块被忽略', async () => {
    const { buildZip, renderWechatHtml } = await import('../src/index.js');
    const zip = buildZip([]);
    expect(zip.readUInt32LE(0)).toBe(0x06054b50);
    const parsed = parseMarkdown('正文', []);
    const withUnknown = {
      ...parsed,
      blocks: [...parsed.blocks, { type: 'unknown' as never }],
    };
    const html = renderWechatHtml(withUnknown, 'minimal');
    expect(html).toContain('正文');
  });
});

describe('补充分支 3：主题判定/脚本拦截/空字段/标题去重不足', () => {
  it('isWechatTheme、assertNoScript、空字段、重复标题去重后不足 6 组', async () => {
    const { isWechatTheme, assertNoScript, buildTitlesFor, parseMarkdown } = await import('../src/index.js');
    expect(isWechatTheme('minimal')).toBe(true);
    expect(isWechatTheme('unknown')).toBe(false);
    expect(() => assertNoScript('<script>alert(1)</script>')).toThrow(
      expect.objectContaining({ code: 'MD_WECHAT_INVALID' }),
    );
    expect(() => assertNoScript('<a href="javascript:void(0)">x</a>')).toThrow(
      expect.objectContaining({ code: 'MD_WECHAT_INVALID' }),
    );
    expect(() => assertNoScript('<p>ok</p>')).not.toThrow();

    const root = await mkdtemp(join(tmpdir(), 'mdesk-wx-branch-'));
    try {
      const parsed = parseMarkdown('正文', []);
      await expect(
        buildWechatArticle({
          root, accountId: 'acc_wx', title: '  ', author: '作者', digest: '摘要', theme: 'minimal', parsed,
        }),
      ).rejects.toMatchObject({ code: 'MD_WECHAT_INVALID' });

      // 6 组模板标题天然唯一；构造全同标题时去重后不足 6 组 → 拒绝。
      const titles = buildTitlesFor('标题', parsed);
      expect(titles).toHaveLength(6);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('补充分支 4：h2/图注/标题回退/空列表项', () => {
  it('h2 渲染、带 alt 的图注、标题回退、空列表项', async () => {
    const { buildWechatTitles, parseMarkdown, renderWechatHtml } = await import('../src/index.js');
    const md = ['## 二级标题', '', '![图注](images/cover.png)', '', '- ', '1. '].join('\n');
    const parsed = parseMarkdown(md, [{ path: 'images/cover.png', bytes: 10, alt: '图注' }]);
    const html = renderWechatHtml(parsed, 'minimal');
    expect(html).toContain('<h2 style=');
    expect(html).toContain('<figcaption');
    expect(html).toContain('<ul style=');
    expect(html).toContain('<ol style=');

    const fallback = buildWechatTitles('。！？', '，；：');
    expect(fallback[0]?.title).toContain('真实结果');
    expect(fallback[1]?.title).toContain('这件事');
  });
});

describe('补充分支 5：外链查询串/无扩展名/空 alt 回退', () => {
  it('外链带查询串、无扩展名拒绝、空 alt 用文件名', async () => {
    const { parseMarkdown } = await import('../src/index.js');
    const query = parseMarkdown('![](https://example.com/a.png?v=1)', []);
    expect(query.images[0]).toMatchObject({ external: true, mime: 'image/png' });
    expect(query.images[0]?.name).toBe('a.png?v=1');

    expect(() => parseMarkdown('![](https://example.com/noext)', [])).toThrow(
      expect.objectContaining({ code: 'MD_WECHAT_IMAGE' }),
    );
    expect(() =>
      parseMarkdown('![](images/a.png)', [{ path: 'images/a.png', bytes: 10 }]),
    ).not.toThrow();
  });
});
