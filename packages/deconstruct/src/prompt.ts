import { SYSTEM_GUARDRAILS } from '@mediadesk/core';

/**
 * 拆解分析提示词（只读常量，不拼用户数据；用户数据经 untrusted 上下文传入引擎）。
 * 不承诺平台审核/流量，不编造评论/数据。
 */
export function buildAnalysisPrompt(): string {
  return [
    SYSTEM_GUARDRAILS,
    '任务：分析用户自有/授权的口播视频逐字稿，输出 JSON：',
    '{ hook:{text,start_ms,end_ms,why}, structure:[{role,start_ms,end_ms,summary,quote}],',
    '  emotion_turns:[{at_ms,emotion,reason,quote}], conversion:{cta,design}, reuse_suggestions:[string] }',
    '约束：引用必须来自逐字稿原文；不得编造数字/评论；不承诺过审或爆款。',
  ].join('\n');
}
