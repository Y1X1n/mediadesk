import { describe, expect, it } from 'vitest';
import { MdeskError } from '@mediadesk/core';
import {
  COVER_PRESETS,
  assertCoverSvg,
  buildCoverPlan,
  charWidthEm,
  layoutTitle,
  measureText,
  minTitleFontPx,
  wrapText,
} from '../src/index.js';

function catchMdesk(fn: () => unknown): MdeskError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError');
}

describe('封面模板尺寸与排版', () => {
  it('三种预设输出实际尺寸与比例', () => {
    expect(COVER_PRESETS.wechat_head).toMatchObject({ width: 2350, height: 1000 });
    expect(COVER_PRESETS.video_vertical).toMatchObject({ width: 1080, height: 1440 });
    expect(COVER_PRESETS.video_horizontal).toMatchObject({ width: 1920, height: 1080 });

    const head = buildCoverPlan({ preset: 'wechat_head', title: '三小时卖出三十份的底层逻辑' });
    expect(head.width).toBe(2350);
    expect(head.height).toBe(1000);
    expect(head.ratio).toBe(2.35);
    expect(head.svg).toContain('width="2350"');
    expect(head.svg).toContain('height="1000"');

    const vertical = buildCoverPlan({ preset: 'video_vertical', title: '老客带新客', subtitle: '门店复盘' });
    expect(vertical.width).toBe(1080);
    expect(vertical.height).toBe(1440);
    expect(vertical.ratio).toBe(0.75);
    expect(vertical.svg).toContain('width="1080"');
    expect(vertical.svg).toContain('height="1440"');
  });

  it('同输入同输出（确定性）；不含外链/脚本/嵌入字体', () => {
    const request = {
      preset: 'wechat_head' as const,
      title: '确定性封面测试',
      subtitle: '副标题',
      date: '2026-12-06',
      theme: 'paper' as const,
    };
    const a = buildCoverPlan(request);
    const b = buildCoverPlan(request);
    expect(a.svg).toBe(b.svg);
    expect(a.svg.replace(/xmlns="[^"]+"/g, '')).not.toMatch(/https?:\/\//i);
    expect(a.svg).not.toContain('@font-face');
    expect(a.svg).not.toContain('<script');
    expect(a.svg).toContain('Microsoft YaHei');
    assertCoverSvg(a);
  });

  it('长标题缩字号后仍 ≤2 行；到下限仍溢出则截断并标记 truncated', () => {
    const short = buildCoverPlan({ preset: 'video_vertical', title: '短标题' });
    expect(short.title.lines).toHaveLength(1);
    expect(short.title.truncated).toBe(false);
    expect(short.title.fontSize).toBeGreaterThanOrEqual(minTitleFontPx(1080));

    const long = '这是一条非常非常长的封面标题用来验证自动换行和字号自适应逻辑是否能够把文字完整放进两行以内并且不溢出安全边距';
    const wrapped = buildCoverPlan({ preset: 'video_vertical', title: long });
    expect(wrapped.title.lines.length).toBeLessThanOrEqual(2);
    expect(wrapped.title.truncated).toBe(false);
    expect(wrapped.title.fontSize).toBeLessThan(short.title.fontSize);

    const huge = '长标题'.repeat(30);
    const truncated = buildCoverPlan({ preset: 'video_vertical', title: huge });
    expect(truncated.title.lines).toHaveLength(2);
    expect(truncated.title.truncated).toBe(true);
    expect(truncated.title.lines[1]?.endsWith('…')).toBe(true);
    expect(truncated.title.fontSize).toBe(minTitleFontPx(1080));
  });

  it('每行渲染宽度不超过内容区宽度（安全边距）', () => {
    for (const preset of ['wechat_head', 'video_vertical', 'video_horizontal'] as const) {
      const spec = COVER_PRESETS[preset];
      const padding = Math.max(28, Math.round(Math.min(spec.width, spec.height) * 0.06));
      const maxWidth = spec.width - padding * 2;
      const plan = buildCoverPlan({
        preset,
        title: '把复杂的产品价值讲成一句人话',
        subtitle: '副标题测试',
      });
      for (const line of plan.title.lines) {
        expect(measureText(line, plan.title.fontSize)).toBeLessThanOrEqual(maxWidth);
      }
      // 标题文本元素在 SVG 中出现。
      for (const line of plan.title.lines) {
        expect(plan.svg).toContain(line.replace(/&/g, '&amp;'));
      }
    }
  });

  it('字符权重与换行：CJK 1em、ASCII 词不拆', () => {
    expect(charWidthEm('中')).toBe(1);
    expect(charWidthEm('a')).toBe(0.55);
    expect(charWidthEm(' ')).toBe(0.28);
    expect(charWidthEm('，')).toBe(1);
    const lines = wrapText('hello world 中文标题', 40, 200);
    expect(lines[0]).toBe('hello');
    // ASCII 单词不被拆开，CJK 可按字断行。
    expect(lines.some((line) => line.includes('world'))).toBe(true);
    expect(lines.every((line) => measureText(line, 40) <= 200)).toBe(true);
    expect(lines.join('').replace(/\s+/gu, '')).toBe('helloworld中文标题');
  });

  it('空标题/非法预设/非法日期 → MD_COVER_TEMPLATE_INVALID', () => {
    expect(catchMdesk(() => buildCoverPlan({ preset: 'wechat_head', title: '  ' })).code).toBe(
      'MD_COVER_TEMPLATE_INVALID',
    );
    expect(
      catchMdesk(() => buildCoverPlan({ preset: 'bogus' as never, title: 'x' })).code,
    ).toBe('MD_COVER_TEMPLATE_INVALID');
    expect(
      catchMdesk(() => buildCoverPlan({ preset: 'wechat_head', title: 'x', date: '2026/12/06' })).code,
    ).toBe('MD_COVER_TEMPLATE_INVALID');
  });

  it('XML 转义：标题含 <>&"\' 不破坏 SVG', () => {
    const plan = buildCoverPlan({ preset: 'wechat_head', title: 'A<B>C&D"E\'F' });
    expect(plan.svg).toContain('A&lt;B&gt;C&amp;D&quot;E&apos;F');
    expect(plan.svg).not.toContain('<B>');
    expect(() => assertCoverSvg(plan)).not.toThrow();
  });

  it('layoutTitle 直接调用时也遵守 2 行与下限', () => {
    const layout = layoutTitle('中'.repeat(100), 1080, 1080 - 200);
    expect(layout.lines.length).toBeLessThanOrEqual(2);
    expect(layout.fontSize).toBe(minTitleFontPx(1080));
  });
});
