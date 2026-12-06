import { describe, expect, it } from 'vitest';
import {
  WECHAT_THEMES,
  WECHAT_THEME_LABELS,
  parseWechatArticle,
  wechatArticleSchema,
} from '../src/schema/index.js';

const BASE = {
  schema_version: 1,
  article_id: 'wa_0123abcd',
  title: '标题',
  author: '作者',
  digest: '摘要',
  html: '<p>正文</p>',
  theme: 'minimal',
  title_candidates: Array.from({ length: 6 }, () => ({ title: '候选', style: 'result' as const })),
  images: [],
  status: 'draft' as const,
  created_at: '2026-01-07T00:00:00.000Z',
  updated_at: '2026-01-07T00:00:00.000Z',
};

describe('wechat_article 契约（V22-WX1）', () => {
  it('5 套主题与中文标签齐全', () => {
    expect(WECHAT_THEMES).toEqual(['minimal', 'magazine', 'warm', 'tech', 'editorial']);
    for (const theme of WECHAT_THEMES) {
      expect(WECHAT_THEME_LABELS[theme].length).toBeGreaterThan(0);
    }
  });

  it('合法文章通过；6 标题/图片/状态约束', () => {
    const article = parseWechatArticle(BASE);
    expect(article.article_id).toBe('wa_0123abcd');
    expect(article.title_candidates).toHaveLength(6);
    expect(() =>
      parseWechatArticle({ ...BASE, title_candidates: BASE.title_candidates.slice(0, 5) }),
    ).toThrow();
    expect(() => parseWechatArticle({ ...BASE, article_id: 'wa_short' })).toThrow();
    expect(() => parseWechatArticle({ ...BASE, theme: 'unknown' })).toThrow();
    expect(() => parseWechatArticle({ ...BASE, status: 'published' })).toThrow();
  });

  it('图片体积/类型约束；外链标记允许', () => {
    const image = { name: '封面', path: 'images/a.png', mime: 'image/png', bytes: 1024, external: false };
    expect(parseWechatArticle({ ...BASE, images: [image] }).images).toHaveLength(1);
    expect(() =>
      parseWechatArticle({ ...BASE, images: [{ ...image, bytes: 1024 * 1024 + 1 }] }),
    ).toThrow();
    expect(() =>
      parseWechatArticle({ ...BASE, images: [{ ...image, mime: 'image/gif' }] }),
    ).toThrow();
    const external = parseWechatArticle({
      ...BASE,
      images: [
        {
          name: '外链',
          path: 'https://example.com/a.jpg',
          mime: 'image/jpeg',
          bytes: 10,
          external: true,
          source_url: 'https://example.com/a.jpg',
        },
      ],
    });
    expect(external.images[0]?.external).toBe(true);
    // external 标记与 URL 不一致：两种都拒绝。
    expect(() =>
      parseWechatArticle({
        ...BASE,
        images: [{ ...image, path: 'images/a.png', external: true }],
      }),
    ).toThrow();
    expect(() =>
      parseWechatArticle({
        ...BASE,
        images: [{ ...image, path: 'https://example.com/a.png', external: false }],
      }),
    ).toThrow();
  });

  it('正文超 20000 字符/超 1MB 被 schema 拒绝', () => {
    const tooLong = wechatArticleSchema.safeParse({ ...BASE, html: `<p>${'长'.repeat(20_001)}</p>` });
    expect(tooLong.success).toBe(false);
    const tooBig = wechatArticleSchema.safeParse({ ...BASE, html: `<p>${'a'.repeat(1_048_577)}</p>` });
    expect(tooBig.success).toBe(false);
  });

  it('标题/作者/摘要上限', () => {
    expect(() => parseWechatArticle({ ...BASE, title: '标'.repeat(33) })).toThrow();
    expect(() => parseWechatArticle({ ...BASE, author: '作'.repeat(17) })).toThrow();
    expect(() => parseWechatArticle({ ...BASE, digest: '摘'.repeat(121) })).toThrow();
  });
});
