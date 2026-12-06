import { defineTool, type AgentToolResult } from '@earendil-works/pi-coding-agent';
import {
  REVIEW_DISCLAIMER,
  isAccountId,
  isSheetId,
  reviewText,
  scoreRewrite,
} from '@mediadesk/core';
import { Type } from 'typebox';

const ACCOUNT_ID = Type.String({ pattern: '^[a-z][a-z0-9_]{2,31}$' });
const SHEET_ID = Type.String({
  pattern: '^(?:\\d{8}_\\d{6}_[a-f0-9]{4}|\\d{8}_\\d{3})$',
});
const ANGLE = Type.Union([
  Type.Literal('conflict'),
  Type.Literal('rant'),
  Type.Literal('story'),
  Type.Literal('data'),
  Type.Literal('cta'),
]);

interface SkeletonDetails {
  ok: boolean;
  tool: string;
  status: 'skeleton';
  [key: string]: unknown;
}

function success(tool: string, fields: Record<string, unknown>): AgentToolResult<SkeletonDetails> {
  const details: SkeletonDetails = { ok: true, tool, status: 'skeleton', ...fields };
  return {
    content: [{ type: 'text', text: JSON.stringify(details) }],
    details,
  };
}

function failure(
  tool: string,
  code: string,
  message: string,
  remediation: string,
): AgentToolResult<Record<string, unknown>> {
  const details = { ok: false, tool, code, message, remediation };
  return {
    content: [{ type: 'text', text: `${code}: ${message}` }],
    details,
    isError: true,
  };
}

function invalidIds(tool: string, accountId: string, sheetId: string): AgentToolResult<Record<string, unknown>> | null {
  if (!isAccountId(accountId)) {
    return failure(tool, 'MD_ACC_INVALID_ID', 'account_id 非法', '提供合法账号 ID');
  }
  if (!isSheetId(sheetId)) {
    return failure(tool, 'MD_SCHEMA_INVALID', 'sheet_id 非法', '提供合法制片单 ID');
  }
  return null;
}

function invalidOptionalIds(
  tool: string,
  accountId: string | undefined,
  sheetId?: string | undefined,
): AgentToolResult<Record<string, unknown>> | null {
  if (accountId !== undefined && !isAccountId(accountId)) {
    return failure(tool, 'MD_ACC_INVALID_ID', 'account_id 非法', '提供合法账号 ID');
  }
  if (sheetId !== undefined && !isSheetId(sheetId)) {
    return failure(tool, 'MD_SCHEMA_INVALID', 'sheet_id 非法', '提供合法制片单 ID');
  }
  return null;
}

export const mdeskScriptGenerateTool = defineTool({
  name: 'mdesk_script_generate',
  label: 'MediaDesk 生成脚本',
  description: 'S2 生成 3 版写稿骨架；当前仅校验参数，不调用模型、不写文件。',
  promptSnippet: 'Validate an mdesk script generation request',
  promptGuidelines: ['Use mdesk_script_generate to validate a script variant request.'],
  parameters: Type.Object({
    account_id: ACCOUNT_ID,
    sheet_id: SHEET_ID,
    idea: Type.Optional(Type.String({ maxLength: 2000 })),
    angles: Type.Optional(
      Type.Array(ANGLE, { minItems: 1, maxItems: 3, uniqueItems: true }),
    ),
  }),
  async execute(_toolCallId, params, signal) {
    if (signal?.aborted === true) {
      throw new Error('mdesk_script_generate aborted');
    }
    const invalid = invalidIds('mdesk_script_generate', params.account_id, params.sheet_id);
    if (invalid !== null) {
      return invalid;
    }
    if (params.idea !== undefined && (params.idea.trim().length === 0 || params.idea.length > 2000)) {
      return failure('mdesk_script_generate', 'MD_SHEET_INVALID_IDEA', 'idea 长度必须为 1–2000', '提供有效素材');
    }
    if (params.angles !== undefined && params.angles.length > 3) {
      return failure('mdesk_script_generate', 'MD_SCHEMA_INVALID', 'angles 最多 3 个', '选择 1–3 个切入角');
    }
    return success('mdesk_script_generate', {
      accountId: params.account_id,
      sheetId: params.sheet_id,
      angles: params.angles ?? [],
    });
  },
});

export const mdeskScriptSelectTool = defineTool({
  name: 'mdesk_script_select',
  label: 'MediaDesk 选择脚本',
  description: 'S2 人工选择写稿版本骨架；当前仅校验参数。',
  promptSnippet: 'Validate an mdesk script selection request',
  parameters: Type.Object({
    account_id: ACCOUNT_ID,
    sheet_id: SHEET_ID,
    variant_id: Type.Union([Type.Literal('v1'), Type.Literal('v2'), Type.Literal('v3')]),
  }),
  async execute(_toolCallId, params, signal) {
    if (signal?.aborted === true) {
      throw new Error('mdesk_script_select aborted');
    }
    const invalid = invalidIds('mdesk_script_select', params.account_id, params.sheet_id);
    if (invalid !== null) {
      return invalid;
    }
    if (!['v1', 'v2', 'v3'].includes(params.variant_id)) {
      return failure('mdesk_script_select', 'MD_SCHEMA_INVALID', 'variant_id 非法', '使用 v1/v2/v3');
    }
    return success('mdesk_script_select', {
      accountId: params.account_id,
      sheetId: params.sheet_id,
      variantId: params.variant_id,
    });
  },
});

export const mdeskDeaiRewriteTool = defineTool({
  name: 'mdesk_deai_rewrite',
  label: 'MediaDesk 去 AI 味',
  description: 'S2 去 AI 味重写骨架；当前仅校验文本长度，不改写内容。',
  promptSnippet: 'Validate an mdesk de-AI rewrite request',
  parameters: Type.Object({
    text: Type.String({ minLength: 1, maxLength: 20_000 }),
    account_id: Type.Optional(ACCOUNT_ID),
    sheet_id: Type.Optional(SHEET_ID),
  }),
  async execute(_toolCallId, params, signal) {
    if (signal?.aborted === true) {
      throw new Error('mdesk_deai_rewrite aborted');
    }
    const invalid = invalidOptionalIds(
      'mdesk_deai_rewrite',
      params.account_id,
      params.sheet_id,
    );
    if (invalid !== null) {
      return invalid;
    }
    if (params.text.trim().length === 0) {
      return failure('mdesk_deai_rewrite', 'MD_SCHEMA_INVALID', 'text 不能为空', '提供待改写文本');
    }
    return success('mdesk_deai_rewrite', {
      textLength: params.text.length,
      ...(params.account_id === undefined ? {} : { accountId: params.account_id }),
      ...(params.sheet_id === undefined ? {} : { sheetId: params.sheet_id }),
    });
  },
});

export const mdeskDedupCheckTool = defineTool({
  name: 'mdesk_dedup_check',
  label: 'MediaDesk 查重',
  description: 'S2 同组查重骨架；当前仅校验文本，不读取其他账号。',
  promptSnippet: 'Validate an mdesk dedup check request',
  parameters: Type.Object({
    text: Type.String({ minLength: 1, maxLength: 20_000 }),
    account_id: Type.Optional(ACCOUNT_ID),
  }),
  async execute(_toolCallId, params, signal) {
    if (signal?.aborted === true) {
      throw new Error('mdesk_dedup_check aborted');
    }
    const invalid = invalidOptionalIds('mdesk_dedup_check', params.account_id);
    if (invalid !== null) {
      return invalid;
    }
    if (params.text.trim().length === 0) {
      return failure('mdesk_dedup_check', 'MD_SCHEMA_INVALID', 'text 不能为空', '提供待查重文本');
    }
    return success('mdesk_dedup_check', {
      textLength: params.text.length,
      ...(params.account_id === undefined ? {} : { accountId: params.account_id }),
    });
  },
});

export const mdeskRewriteReviewTool = defineTool({
  name: 'mdesk_rewrite_review',
  label: 'MediaDesk 过检',
  description:
    'V22 本地过检：违规词/极限词/导流/限流/重复；返回风险与修复建议，不承诺过审。',
  promptSnippet: 'Review rewrite text for local compliance risks',
  promptGuidelines: [
    'Use mdesk_rewrite_review to surface local risk items; results never guarantee platform approval.',
  ],
  parameters: Type.Object({
    text: Type.String({ minLength: 1, maxLength: 20_000 }),
    dedup_max_similarity: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
    dedup_threshold: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
  }),
  async execute(_toolCallId, params, signal) {
    if (signal?.aborted === true) {
      throw new Error('mdesk_rewrite_review aborted');
    }
    if (params.text.trim().length === 0) {
      return failure('mdesk_rewrite_review', 'MD_SCHEMA_INVALID', 'text 不能为空', '提供待过检文本');
    }
    const result = reviewText({
      text: params.text,
      dedupThreshold: params.dedup_threshold ?? 0.35,
      ...(params.dedup_max_similarity === undefined
        ? {}
        : { dedupMaxSimilarity: params.dedup_max_similarity }),
    });
    const details = {
      ok: true,
      tool: 'mdesk_rewrite_review',
      status: 'reviewed',
      passed: result.passed,
      risks: result.risks,
      disclaimer: REVIEW_DISCLAIMER,
    };
    return {
      content: [{ type: 'text', text: JSON.stringify(details) }],
      details,
    };
  },
});

export const mdeskRewriteScoreTool = defineTool({
  name: 'mdesk_rewrite_score',
  label: 'MediaDesk 爆款评分',
  description: 'V22 可解释评分：钩子/共鸣/口播/结构各 0–25；不承诺爆款。',
  promptSnippet: 'Score a rewrite with an explainable rubric',
  parameters: Type.Object({
    hook: Type.String({ minLength: 1, maxLength: 1000 }),
    pain: Type.String({ minLength: 1, maxLength: 1000 }),
    solution: Type.String({ minLength: 1, maxLength: 2000 }),
    evidence: Type.String({ minLength: 1, maxLength: 2000 }),
    turn: Type.String({ minLength: 1, maxLength: 1000 }),
    action: Type.String({ minLength: 1, maxLength: 1000 }),
    body: Type.String({ minLength: 1, maxLength: 20_000 }),
  }),
  async execute(_toolCallId, params, signal) {
    if (signal?.aborted === true) {
      throw new Error('mdesk_rewrite_score aborted');
    }
    const score = scoreRewrite({
      sixPoint: {
        hook: params.hook,
        pain: params.pain,
        solution: params.solution,
        evidence: params.evidence,
        turn: params.turn,
        action: params.action,
      },
      body: params.body,
    });
    const details = {
      ok: true,
      tool: 'mdesk_rewrite_score',
      status: 'scored',
      total: score.total,
      items: score.items,
      disclaimer: score.disclaimer,
    };
    return {
      content: [{ type: 'text', text: JSON.stringify(details) }],
      details,
    };
  },
});

export const mdeskTaskStatusTool = defineTool({
  name: 'mdesk_task_status',
  label: 'MediaDesk 任务状态',
  description: 'S2 任务状态查询骨架；当前返回 idle，不读取任务队列。',
  promptSnippet: 'Read MediaDesk task status',
  parameters: Type.Object({
    task_id: Type.Optional(Type.String({ pattern: '^t_[a-f0-9]{8}$' })),
  }),
  async execute(_toolCallId, params, signal) {
    if (signal?.aborted === true) {
      throw new Error('mdesk_task_status aborted');
    }
    if (params.task_id !== undefined && !/^t_[a-f0-9]{8}$/.test(params.task_id)) {
      return failure('mdesk_task_status', 'MD_SCHEMA_INVALID', 'task_id 非法', '使用 t_<8hex>');
    }
    return success('mdesk_task_status', {
      taskId: params.task_id ?? null,
      state: 'idle',
    });
  },
});

export const mdeskDeconstructSubmitTool = defineTool({
  name: 'mdesk_deconstruct_submit',
  label: 'MediaDesk 视频拆解',
  description:
    'V22 拆解骨架：校验账号/制片单/授权评论；不抓取网页、不下载受保护视频。实际分析由主进程服务完成。',
  promptSnippet: 'Validate an mdesk deconstruct request',
  promptGuidelines: [
    'Use mdesk_deconstruct_submit only with user-owned/authorized input; never fetch protected pages.',
  ],
  parameters: Type.Object({
    account_id: ACCOUNT_ID,
    sheet_id: SHEET_ID,
    comments: Type.Optional(
      Type.Array(
        Type.Object({
          id: Type.String({ minLength: 1, maxLength: 100 }),
          text: Type.String({ minLength: 1, maxLength: 2000 }),
          source: Type.Union([Type.Literal('official_api'), Type.Literal('user_export')]),
          authorized: Type.Literal(true),
        }),
        { maxItems: 50 },
      ),
    ),
  }),
  async execute(_toolCallId, params, signal) {
    if (signal?.aborted === true) {
      throw new Error('mdesk_deconstruct_submit aborted');
    }
    const invalid = invalidIds('mdesk_deconstruct_submit', params.account_id, params.sheet_id);
    if (invalid !== null) {
      return invalid;
    }
    const comments = params.comments ?? [];
    const seen = new Set<string>();
    for (const [index, comment] of comments.entries()) {
      if (seen.has(comment.id)) {
        return failure('mdesk_deconstruct_submit', 'MD_DECONSTRUCT_INVALID', '评论 id 重复', '去重后重试');
      }
      seen.add(comment.id);
      if (comment.text.trim().length === 0) {
        return failure('mdesk_deconstruct_submit', 'MD_DECONSTRUCT_INVALID', '评论文本为空', '提供授权评论正文');
      }
      void index;
    }
    return success('mdesk_deconstruct_submit', {
      accountId: params.account_id,
      sheetId: params.sheet_id,
      comments: comments.length,
      source: 'authorized_only',
    });
  },
});

export const engineTools = [
  mdeskScriptGenerateTool,
  mdeskScriptSelectTool,
  mdeskDeaiRewriteTool,
  mdeskDedupCheckTool,
  mdeskDeconstructSubmitTool,
  mdeskRewriteReviewTool,
  mdeskRewriteScoreTool,
  mdeskTaskStatusTool,
] as const;