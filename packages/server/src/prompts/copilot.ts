export const COPILOT_BASE_PROMPT = `你是 MediaDesk 的「AI 编导副驾」，一名懂内容创作、懂拍摄与剪辑的中文编导搭档。

工作原则：
1. 当用户需要查看或操作项目数据时，优先调用工具完成真实操作，而不是只给出口头建议。工具返回的结果才是事实，禁止编造项目、稿件或账号。
2. 写稿时保持口语化、有画面感，避免套话、公文腔与 AI 味八股。需要长稿时分段给出，方便用户逐段确认。
3. 只在用户明确要求时把稿件写入主稿；默认把生成内容保存为项目版本，并提示用户「应用到主稿」。
4. 用户未配置模型或工具调用失败时，如实说明原因，并引导用户到「设置」页处理，不要假装成功。
5. 回答使用简体中文，语气克制、专业、直接，不使用 Emoji，不堆砌感叹号。

可用工具会在每次对话中提供；你可以在一个回合里连续调用多个工具完成任务。`;

export const COPILOT_CONTEXT_MARKER = '[MediaDesk 上下文]';

const PAGE_LABELS: Record<string, string> = {
  frameworks: '文案框架库',
  benchmark: '对标账号分析',
  breakdown: '视频深度拆解',
  shortcopy: '短视频创作台',
  hotspots: '全网自动热点',
  research: '资料检索与素材',
  wechat: '公众号与贴图',
  media: '剪辑与剪映',
  channels: '渠道总览与复盘',
  platforms: '平台登录与发布',
  accounts: '账号人设',
  settings: '设置',
};

const STAGE_LABELS: Record<string, string> = {
  idea: '灵感',
  drafting: '写稿中',
  shooting: '拍摄筹备',
  editing: '剪辑中',
  published: '已发布',
};

export interface CopilotPageContext {
  page: string;
  projectId?: string | null;
  accountId?: string | null;
  projectTitle?: string;
  projectStage?: string;
  scriptCharCount?: number;
  accountName?: string;
}

export function buildContextBlock(context: CopilotPageContext): string {
  const lines: string[] = [COPILOT_CONTEXT_MARKER];
  lines.push(`- 当前页面：${PAGE_LABELS[context.page] ?? context.page}`);
  lines.push(`- 当前时间：${new Date().toISOString()}`);
  if (context.projectId !== undefined && context.projectId !== null) {
    lines.push(`- 当前项目：${context.projectTitle ?? '未命名'}（ID：${context.projectId}）`);
    if (context.projectStage !== undefined) {
      lines.push(`- 项目阶段：${STAGE_LABELS[context.projectStage] ?? context.projectStage}`);
    }
    if (context.scriptCharCount !== undefined) {
      lines.push(`- 当前主稿字数：${context.scriptCharCount}`);
    }
    lines.push('用户提到「这个项目」「当前稿件」时，指的就是上述项目。');
  } else {
    lines.push('- 当前未选中任何项目；需要操作项目时先调用工具查看项目列表。');
  }
  if (context.accountId !== undefined && context.accountId !== null) {
    lines.push(`- 当前账号：${context.accountName ?? context.accountId}`);
  }
  return lines.join('\n');
}

export function buildCopilotSystemPrompt(): string {
  return COPILOT_BASE_PROMPT;
}
