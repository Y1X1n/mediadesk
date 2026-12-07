import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type {
  WechatArticlePreviewDto,
  WechatCredentialStatusDto,
  WechatPublishResultDto,
} from '../src/shared/ipc.js';
import { WechatPanel } from '../src/renderer/src/components/WechatPanel.js';
import {
  deriveWechatButtons,
  describeWechatProgress,
  describeWechatReadback,
  wechatErrorMessage,
} from '../src/renderer/src/components/wechat-ui.js';

function credential(configured: boolean): WechatCredentialStatusDto {
  return {
    configured,
    platformAccountId: configured ? 'pa_12345678' : null,
    displayName: configured ? '认证公众号' : null,
    status: configured ? 'connected' : 'missing',
    missing: configured ? [] : ['app_id', 'app_secret'],
    message: configured ? '已配置' : '未配置公众号凭据（AppID/AppSecret），发布按钮已禁用',
  };
}

function article(status: WechatArticlePreviewDto['status'] = 'draft'): WechatArticlePreviewDto {
  return {
    accountId: 'acc_wx',
    sheetId: '20261207_120000_wx3a',
    articleId: 'wa_12345678',
    title: '标题',
    author: '作者',
    digest: '摘要',
    theme: 'minimal',
    themeLabel: '极简',
    html: '<p>正文</p>',
    coverSvg: '<svg></svg>',
    coverWidth: 940,
    coverHeight: 400,
    coverRatio: 2.35,
    titleCandidates: [],
    images: { total: 2, local: 2, external: 0 },
    status,
    draftMediaId: null,
    coverMediaId: null,
    publishId: null,
    readbackUrl: null,
    lastError: null,
  };
}

function result(overrides: Partial<WechatPublishResultDto> = {}): WechatPublishResultDto {
  return {
    articleId: 'wa_12345678',
    draftMediaId: 'draft-1',
    coverMediaId: 'thumb-1',
    publishId: 'pub-1',
    status: 'ready',
    readback: { status: 0, statusLabel: '发布成功', articleUrl: 'https://mp.weixin.qq.com/s/x' },
    images: { uploaded: 2, total: 2, external: 0 },
    coverUploaded: true,
    draftPushed: true,
    published: true,
    alreadySubmitted: false,
    articlePath: 'wechat_article.json',
    ...overrides,
  };
}

describe('公众号发布 UI 状态', () => {
  it('无凭据/无草稿/进行中全部禁用；已发布禁止重复提交', () => {
    expect(deriveWechatButtons({ credential: null, article: article(), busy: false })).toMatchObject({
      draftDisabled: true,
      publishDisabled: true,
    });
    expect(
      deriveWechatButtons({ credential: credential(false), article: article(), busy: false }),
    ).toMatchObject({
      draftDisabled: true,
      publishDisabled: true,
      reason: expect.stringContaining('未配置公众号凭据'),
    });
    expect(
      deriveWechatButtons({ credential: credential(true), article: null, busy: false }),
    ).toMatchObject({ draftDisabled: true, publishDisabled: true });

    const unverified = deriveWechatButtons({
      credential: { ...credential(true), status: 'unverified' },
      article: article(),
      busy: false,
    });
    expect(unverified).toMatchObject({ draftDisabled: false, publishDisabled: true });
    expect(unverified.reason).toContain('仅可保存草稿/手工发布');

    const busy = deriveWechatButtons({ credential: credential(true), article: article(), busy: true });
    expect(busy).toMatchObject({ draftDisabled: true, publishDisabled: true });

    const ready = deriveWechatButtons({ credential: credential(true), article: article('ready'), busy: false });
    expect(ready).toMatchObject({ draftDisabled: false, publishDisabled: true });
    expect(ready.reason).toContain('重复点击不会再次提交');
  });

  it('回读清单：图片 N/N、封面已上传、草稿已推送、发布状态', () => {
    const lines = describeWechatReadback(result());
    expect(lines).toContain('图片 2/2 已转存');
    expect(lines).toContain('封面已上传');
    expect(lines).toContain('草稿已推送');
    expect(lines).toContain('发布状态：发布成功');
    expect(lines).toContain('发布链接：https://mp.weixin.qq.com/s/x');

    const draft = describeWechatReadback(
      result({
        status: 'draft',
        readback: null,
        published: false,
        coverUploaded: false,
        images: { uploaded: 1, total: 3, external: 1 },
      }),
    );
    expect(draft).toContain('图片 1/3 已转存（外链 1 张未转存）');
    expect(draft).toContain('封面未上传');
  });

  it('组件初始态：无账号时给出选择提示（SSR 不依赖 window）', () => {
    const html = renderToStaticMarkup(createElement(WechatPanel, { accountId: null, accounts: [] }));
    expect(html).toContain('先选择账号');
    expect(html).toContain('wechat-page');
  });

  it('进度与错误文案：图片按张推进，错误含修复建议', () => {
    expect(describeWechatProgress({ accountId: 'a', sheetId: 's', step: 'upload_image', label: '转存正文图片', index: 2, total: 4 })).toEqual({
      label: '转存正文图片（2/4）',
      percent: 30,
    });
    expect(describeWechatProgress({ accountId: 'a', sheetId: 's', step: 'done', label: '完成' })).toEqual({
      label: '完成',
      percent: 100,
    });
    const text = wechatErrorMessage({ code: 'MD_WECHAT_IP_NOT_ALLOWED', message: '40164', remediation: '加入 IP 白名单' });
    expect(text).toContain('MD_WECHAT_IP_NOT_ALLOWED');
    expect(text).toContain('修复建议：加入 IP 白名单');
  });
});
