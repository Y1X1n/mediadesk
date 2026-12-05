import { describe, expect, it } from 'vitest';
import type { ExtensionToolContext } from '@earendil-works/pi-coding-agent';
import {
  engineTools,
  mdeskDedupCheckTool,
  mdeskDeaiRewriteTool,
  mdeskDeconstructSubmitTool,
  mdeskRewriteReviewTool,
  mdeskRewriteScoreTool,
  mdeskScriptGenerateTool,
  mdeskScriptSelectTool,
  mdeskTaskStatusTool,
} from '../src/tools/engine.js';

const CTX = {} as ExtensionToolContext;
const SHEET = '20260101_120000_abcd';

describe('S2 AI 工具骨架', () => {
  it('注册五个 mdesk_* 工具，名称唯一', () => {
    const names = engineTools.map((tool) => tool.name);
    expect(names).toEqual([
      'mdesk_script_generate',
      'mdesk_script_select',
      'mdesk_deai_rewrite',
      'mdesk_dedup_check',
      'mdesk_deconstruct_submit',
      'mdesk_rewrite_review',
      'mdesk_rewrite_score',
      'mdesk_task_status',
    ]);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) {
      expect(name.startsWith('mdesk_')).toBe(true);
    }
  });

  it('直接 execute 均返回 content + details，不写文件/不联网', async () => {
    const generate = await mdeskScriptGenerateTool.execute(
      'call-1',
      { account_id: 'acc_a', sheet_id: SHEET, angles: ['story', 'data'] },
      undefined,
      undefined,
      CTX,
    );
    expect(generate.isError).not.toBe(true);
    expect(generate.content).toEqual([{ type: 'text', text: expect.any(String) }]);
    expect(generate.details).toMatchObject({
      ok: true,
      tool: 'mdesk_script_generate',
      status: 'skeleton',
      accountId: 'acc_a',
      sheetId: SHEET,
      angles: ['story', 'data'],
    });

    const select = await mdeskScriptSelectTool.execute(
      'call-2',
      { account_id: 'acc_a', sheet_id: SHEET, variant_id: 'v2' },
      undefined,
      undefined,
      CTX,
    );
    expect(select.details).toMatchObject({
      ok: true,
      tool: 'mdesk_script_select',
      variantId: 'v2',
    });

    const deai = await mdeskDeaiRewriteTool.execute(
      'call-3',
      { text: '把复杂句拆成短句。' },
      undefined,
      undefined,
      CTX,
    );
    expect(deai.details).toMatchObject({
      ok: true,
      tool: 'mdesk_deai_rewrite',
      textLength: 9,
    });

    const dedup = await mdeskDedupCheckTool.execute(
      'call-4',
      { text: '同一段文本' },
      undefined,
      undefined,
      CTX,
    );
    expect(dedup.details).toMatchObject({
      ok: true,
      tool: 'mdesk_dedup_check',
      textLength: 5,
    });

    const status = await mdeskTaskStatusTool.execute(
      'call-5',
      {},
      undefined,
      undefined,
      CTX,
    );
    expect(status.details).toMatchObject({
      ok: true,
      tool: 'mdesk_task_status',
      state: 'idle',
    });
  });

  it('非法 account_id / sheet_id 返回 isError + 稳定码', async () => {
    const badAccount = await mdeskScriptGenerateTool.execute(
      'call-bad-1',
      { account_id: 'Bad-ID', sheet_id: SHEET },
      undefined,
      undefined,
      CTX,
    );
    expect(badAccount.isError).toBe(true);
    expect(badAccount.details).toMatchObject({
      ok: false,
      code: 'MD_ACC_INVALID_ID',
    });

    const badSheet = await mdeskScriptSelectTool.execute(
      'call-bad-2',
      { account_id: 'acc_a', sheet_id: 'bad', variant_id: 'v1' },
      undefined,
      undefined,
      CTX,
    );
    expect(badSheet.isError).toBe(true);
    expect(badSheet.details).toMatchObject({
      ok: false,
      code: 'MD_SCHEMA_INVALID',
    });
  });

  it('其余参数校验失败均返回 isError + 稳定码', async () => {
    const badDeaiAccount = await mdeskDeaiRewriteTool.execute(
      'call-bad-deai-account',
      { text: '文本', account_id: 'Bad-ID' },
      undefined,
      undefined,
      CTX,
    );
    expect(badDeaiAccount.details).toMatchObject({ code: 'MD_ACC_INVALID_ID' });

    const blankDeai = await mdeskDeaiRewriteTool.execute(
      'call-bad-deai-text',
      { text: '   ' },
      undefined,
      undefined,
      CTX,
    );
    expect(blankDeai.details).toMatchObject({ code: 'MD_SCHEMA_INVALID' });

    const badDedup = await mdeskDedupCheckTool.execute(
      'call-bad-dedup',
      { text: '文本', account_id: 'Bad-ID' },
      undefined,
      undefined,
      CTX,
    );
    expect(badDedup.details).toMatchObject({ code: 'MD_ACC_INVALID_ID' });

    const blankDedup = await mdeskDedupCheckTool.execute(
      'call-blank-dedup',
      { text: ' ' },
      undefined,
      undefined,
      CTX,
    );
    expect(blankDedup.details).toMatchObject({ code: 'MD_SCHEMA_INVALID' });

    const badTask = await mdeskTaskStatusTool.execute(
      'call-bad-task',
      { task_id: 'bad' },
      undefined,
      undefined,
      CTX,
    );
    expect(badTask.details).toMatchObject({ code: 'MD_SCHEMA_INVALID' });

    const badVariant = await mdeskScriptSelectTool.execute(
      'call-bad-variant',
      { account_id: 'acc_a', sheet_id: SHEET, variant_id: 'v4' } as never,
      undefined,
      undefined,
      CTX,
    );
    expect(badVariant.details).toMatchObject({ code: 'MD_SCHEMA_INVALID' });

    const blankIdea = await mdeskScriptGenerateTool.execute(
      'call-bad-idea',
      { account_id: 'acc_a', sheet_id: SHEET, idea: '   ' },
      undefined,
      undefined,
      CTX,
    );
    expect(blankIdea.details).toMatchObject({ code: 'MD_SHEET_INVALID_IDEA' });

    const tooManyAngles = await mdeskScriptGenerateTool.execute(
      'call-too-many-angles',
      {
        account_id: 'acc_a',
        sheet_id: SHEET,
        angles: ['story', 'data', 'cta', 'conflict'],
      } as never,
      undefined,
      undefined,
      CTX,
    );
    expect(tooManyAngles.details).toMatchObject({ code: 'MD_SCHEMA_INVALID' });
  });

  it('abort signal 直接中止', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      mdeskScriptGenerateTool.execute(
        'call-abort',
        { account_id: 'acc_a', sheet_id: SHEET },
        controller.signal,
        undefined,
        CTX,
      ),
    ).rejects.toThrow('aborted');
  });
});

describe('V22 拆解工具', () => {
  it('授权评论通过；重复 id/空文本拒绝', async () => {
    const ok = await mdeskDeconstructSubmitTool.execute(
      'dec-1',
      {
        account_id: 'acc_a',
        sheet_id: SHEET,
        comments: [{ id: 'c1', text: '求备料清单', source: 'user_export', authorized: true }],
      },
      undefined,
      undefined,
      CTX,
    );
    expect(ok.isError).not.toBe(true);
    expect(ok.details).toMatchObject({
      ok: true,
      tool: 'mdesk_deconstruct_submit',
      comments: 1,
      source: 'authorized_only',
    });

    const duplicate = await mdeskDeconstructSubmitTool.execute(
      'dec-2',
      {
        account_id: 'acc_a',
        sheet_id: SHEET,
        comments: [
          { id: 'c1', text: 'a', source: 'official_api', authorized: true },
          { id: 'c1', text: 'b', source: 'official_api', authorized: true },
        ],
      },
      undefined,
      undefined,
      CTX,
    );
    expect(duplicate.isError).toBe(true);

    const empty = await mdeskDeconstructSubmitTool.execute(
      'dec-3',
      {
        account_id: 'acc_a',
        sheet_id: SHEET,
        comments: [{ id: 'c1', text: '  ', source: 'official_api', authorized: true }],
      },
      undefined,
      undefined,
      CTX,
    );
    expect(empty.isError).toBe(true);
  });
});

describe('V22 改写过检/评分工具', () => {
  it('过检返回风险与修复建议，不承诺过审', async () => {
    const result = await mdeskRewriteReviewTool.execute(
      'review-1',
      { text: '加微信 abc123 免费领取，绝对第一。' },
      undefined,
      undefined,
      CTX,
    );
    expect(result.isError).not.toBe(true);
    expect(result.details).toMatchObject({
      ok: true,
      tool: 'mdesk_rewrite_review',
      passed: false,
    });
    const risks = (result.details as { risks: Array<{ category: string; suggestion: string }> }).risks;
    expect(risks.some((risk) => risk.category === 'violation')).toBe(true);
    expect(risks.every((risk) => risk.suggestion.length > 0)).toBe(true);
    expect(JSON.stringify(result.details)).toContain('不替代平台审核');
  });

  it('评分四项之和且不承诺爆款', async () => {
    const result = await mdeskRewriteScoreTool.execute(
      'score-1',
      {
        hook: '三小时卖出三十份，我却差点关门。',
        pain: '老客带新客排队，后厨只剩一个人。',
        solution: '把备料拆成三个时段。',
        evidence: '当天出餐三十份。',
        turn: '真正的问题是动线乱。',
        action: '评论区说说你的做法。',
        body: '我是店主，当天出餐三十份。',
      },
      undefined,
      undefined,
      CTX,
    );
    expect(result.isError).not.toBe(true);
    const details = result.details as {
      total: number;
      items: Array<{ score: number }>;
      disclaimer: string;
    };
    expect(details.total).toBe(details.items.reduce((sum, item) => sum + item.score, 0));
    expect(details.items).toHaveLength(4);
    expect(details.disclaimer).toContain('不代表平台流量');
  });
});
