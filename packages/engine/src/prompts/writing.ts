export interface VariantAngle {
  key: string;
  label: string;
  directive: string;
}

export const VARIANT_ANGLES: ReadonlyArray<VariantAngle> = [
  {
    key: 'pain_reversal',
    label: '痛点反转',
    directive:
      '开头直接点出目标受众最痛的具体场景，然后反转归因：问题不在大家以为的地方，给出可执行的解法。',
  },
  {
    key: 'true_story',
    label: '真实故事',
    directive:
      '用一个真实、有时间地点人物的小故事开场，讲清楚冲突与转折，最后落回对观众有用的经验。',
  },
  {
    key: 'practical_list',
    label: '干货清单',
    directive:
      '用清晰的口播清单给出 3-5 条能马上照做的做法，每条都带具体动作或数字，避免空泛大道理。',
  },
];

export const WRITING_SYSTEM_PROMPT = `你是中文口播稿编导。你写出来的稿子要像真人开口说话，而不是公众号文章。

硬性要求：
1. 开头 3 秒必须有钩子，直接说人话，不铺垫背景。
2. 句子短，能一口气读完；避免「不仅…而且」「综上所述」「赋能」「闭环」等套话与公文腔。
3. 具体优先：数字、场景、动作、对话，少用形容词堆砌。
4. 结构清晰，用空行分段；不使用 Emoji 与感叹号堆叠。
5. 只输出稿件正文，不要解释创作思路。`;

export function buildVariantUserPrompt(input: {
  projectTitle: string;
  goal: string;
  accountName: string;
  roleDesc: string;
  audience: string;
  toneStyle: string;
  catchphrases: string[];
  tabooWords: string[];
  referenceTitle: string;
  referenceContent: string;
  deconstructJson: string;
  angleStatement: string;
  angleNotes: string;
  directive: string;
  label: string;
}): string {
  const lines = [
    `请写一版 60-90 秒的中文口播稿，切入角：${input.label}。`,
    `本版要求：${input.directive}`,
    '',
    `项目标题：${input.projectTitle}`,
    input.goal.length > 0 ? `项目目标：${input.goal}` : '',
    input.accountName.length > 0 ? `账号人设：${input.accountName}` : '',
    input.roleDesc.length > 0 ? `角色定位：${input.roleDesc}` : '',
    input.audience.length > 0 ? `目标受众：${input.audience}` : '',
    input.toneStyle.length > 0 ? `语气风格：${input.toneStyle}` : '',
    input.catchphrases.length > 0 ? `可用口癖：${input.catchphrases.join('、')}` : '',
    input.tabooWords.length > 0 ? `禁用词（绝不能出现）：${input.tabooWords.join('、')}` : '',
    input.angleStatement.length > 0 ? `本版切入角度：${input.angleStatement}` : '',
    input.angleNotes.length > 0 ? `角度备注：${input.angleNotes}` : '',
    input.referenceTitle.length > 0 ? `参考作品：${input.referenceTitle}` : '',
    input.referenceContent.length > 0
      ? `参考正文（只学方法，不抄原句）：\n${input.referenceContent.slice(0, 3000)}`
      : '',
    input.deconstructJson.length > 0
      ? `爆款拆解要点：\n${input.deconstructJson.slice(0, 2500)}`
      : '',
    '',
    '直接输出完整口播稿正文。',
  ];
  return lines.filter((line) => line.length > 0).join('\n');
}

export const DEAI_REWRITE_SYSTEM_PROMPT = `你是中文口语润色编辑。你要把一段带 AI 味、公文腔的稿子改写成真人开口说话的口播稿。

要求：
1. 保留原意与信息量，不新增事实。
2. 拆长句为短句；去掉套话、公文词、机械排比与过度书面表达。
3. 按给定账号口癖与语气改写；避开禁用词。
4. 只输出改写后的正文，不要解释。`;

export function buildDeaiRewritePrompt(input: {
  content: string;
  hits: string[];
  toneStyle: string;
  catchphrases: string[];
  tabooWords: string[];
}): string {
  return [
    input.toneStyle.length > 0 ? `语气风格：${input.toneStyle}` : '',
    input.catchphrases.length > 0 ? `可用口癖：${input.catchphrases.join('、')}` : '',
    input.tabooWords.length > 0 ? `禁用词：${input.tabooWords.join('、')}` : '',
    input.hits.length > 0 ? `已检测到的问题表达（必须清除或改写）：${input.hits.join('、')}` : '',
    '',
    '待改写正文：',
    '---',
    input.content,
    '---',
    '请输出改写后的完整正文。',
  ]
    .filter((line) => line.length > 0)
    .join('\n');
}

export const PREP_DOCS_SYSTEM_PROMPT = `你是拍摄执行编导。你要基于当前口播稿，产出提词稿与分镜拍摄清单。

严格输出 JSON（不要 Markdown 代码围栏、不要解释文字）：
{
  "teleprompter": "适合提词器朗读的大字分段口播稿。用空行分段；在需要停顿的地方单独一行写 [停顿 0.5s]；对需要重读的词用 **词** 标记。只保留要念出来的内容。",
  "shotList": "Markdown 表格，表头为：| 镜号 | 景别 | 画面内容 | 对应台词 | 道具/环境 | 预计时长 |。每行一个镜头，景别使用近景/中景/特写/全景。"
}

要求：镜头与台词必须一一对应；中文回答。`;

export function buildPrepDocsPrompt(input: { projectTitle: string; content: string }): string {
  return [
    `项目：${input.projectTitle}`,
    '当前口播稿：',
    '---',
    input.content.slice(0, 8000),
    '---',
    '请按约定 JSON 输出提词稿与拍摄清单。',
  ].join('\n');
}
