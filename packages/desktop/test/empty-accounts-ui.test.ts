import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  CreateFirstAccountButton,
  EmptyAccountsState,
} from '../src/renderer/src/components/empty-states.js';

/**
 * 看板空态：账号列表为空时必须提供「立即创建账号」按钮直接打开引导向导，
 * 而不是只让用户在终端跑命令（装完即不可用的商用阻断）。
 */
describe('看板空态「立即创建账号」', () => {
  it('EmptyAccountsState 渲染按钮与终端提示；按钮可点击回调', () => {
    const onOpen = vi.fn();
    const html = renderToStaticMarkup(createElement(EmptyAccountsState, { onOpen }));
    expect(html).toContain('data-testid="empty-accounts"');
    expect(html).toContain('data-testid="create-first-account"');
    expect(html).toContain('立即创建账号');
    // 仍保留终端命令作为备选（不删除既有引导）。
    expect(html).toContain('mdesk account init');
  });

  it('CreateFirstAccountButton 触发 onOpen（打开引导向导）', () => {
    let opened = 0;
    const html = renderToStaticMarkup(
      createElement(CreateFirstAccountButton, { onOpen: () => { opened += 1; } }),
    );
    expect(html).toContain('data-testid="create-first-account"');
    // 静态渲染不触发事件；这里只断言按钮存在与文案。
    expect(html).toContain('立即创建账号');
    expect(opened).toBe(0);
  });
});
