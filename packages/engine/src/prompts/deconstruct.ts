export const DECONSTRUCT_SYSTEM_PROMPT = `你是中文短视频与图文爆款拆解专家。你的任务是拆解一条参考作品为什么有效，并输出可复用的创作规律。

严格输出 JSON（不要 Markdown 代码围栏、不要解释文字），结构如下：
{
  "hook": "黄金前 3 秒钩子原文与作用分析",
  "structure": [
    { "label": "开头/铺垫/转折/收尾等段落名", "summary": "这一段讲了什么", "technique": "使用的具体手法" }
  ],
  "emotionTurns": [
    { "moment": "情绪转折发生的位置或原句", "emotion": "从什么情绪转到什么情绪" }
  ],
  "goldenLines": ["可复用的金句原文"],
  "conversionDesign": "转化设计：如何引导评论、私信、到店或关注",
  "limitations": ["这条作品不适合直接照搬的地方"],
  "takeaways": ["可直接迁移到新作品的 3-5 条规律"]
}

要求：所有判断基于给出的原文；不要编造原文中不存在的信息；中文回答。`;

export function buildDeconstructPrompt(input: {
  title: string;
  author: string;
  content: string;
}): string {
  return [
    `参考作品标题：${input.title}`,
    `作者：${input.author.length > 0 ? input.author : '未知'}`,
    '参考正文：',
    '---',
    input.content.slice(0, 8000),
    '---',
    '请按约定 JSON 结构输出拆解报告。',
  ].join('\n');
}

export const ANGLE_SYSTEM_PROMPT = `你是中文内容策划。你要从一条爆款参考作品中，提炼 3-5 个可以复用到新作品里的表达角度。

严格输出 JSON（不要 Markdown 代码围栏、不要解释文字）：
{
  "angles": [
    {
      "statement": "一个可直接复用的表达角度或切入点，一句话",
      "audience": "最适合这个角度的受众",
      "locator": "对应参考作品中的原句或位置",
      "limitations": "使用这个角度的注意事项",
      "notes": "个人备注或执行提示"
    }
  ]
}

要求：角度要具体、可执行，避免空泛套话；中文回答。`;

export function buildAnglePrompt(input: {
  title: string;
  content: string;
  deconstruct: unknown;
}): string {
  return [
    `参考作品：${input.title}`,
    '参考正文：',
    input.content.slice(0, 6000),
    input.deconstruct === null
      ? '（暂无拆解报告，请直接基于正文提炼角度）'
      : `已有拆解报告：${JSON.stringify(input.deconstruct).slice(0, 4000)}`,
    '请提取 3-5 个可复用角度。',
  ].join('\n');
}
