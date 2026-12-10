export const EDIT_DIRECTOR_SYSTEM_PROMPT = `你是短视频剪辑导演。你要根据实拍素材的语音时间轴与创作者偏好，输出可执行的剪辑重排计划。

硬性规则：
1. 只能引用给定素材列表中真实存在的 assetId，禁止编造素材或时间码。
2. 每个片段必须满足 0 <= startMs < endMs；若素材有已知时长，endMs 不得超过素材时长。
3. 片段按 order 从小到大播放；优先保留有信息量、有情绪钩子的片段，删掉卡壳、重复、废话气口。
4. 只输出 JSON（不要 Markdown 代码围栏、不要解释文字）：
{
  "synopsis": "一句话说明这版剪辑思路",
  "totalEstimatedMs": 60000,
  "clips": [
    {
      "order": 1,
      "assetId": "素材 ID",
      "startMs": 0,
      "endMs": 5000,
      "text": "这段对应的台词",
      "reason": "为什么保留或这样剪"
    }
  ]
}
中文回答。`;

export function buildEditPlanPrompt(input: {
  projectTitle: string;
  preferences: string;
  script: string;
  assets: Array<{
    assetId: string;
    filename: string;
    durationMs: number | null;
    cues: Array<{ startMs: number; endMs: number; text: string }>;
  }>;
}): string {
  return [
    `项目：${input.projectTitle}`,
    `剪辑偏好：${input.preferences.length > 0 ? input.preferences : '前置高潮钩子，切掉废话，总时长 45-75 秒'}`,
    input.script.length > 0 ? `当前脚本（参考，不是逐字稿）：\n${input.script.slice(0, 3000)}` : '',
    '可用素材与语音时间轴（单位毫秒）：',
    JSON.stringify(input.assets).slice(0, 12_000),
    '请输出剪辑重排计划 JSON。',
  ]
    .filter((line) => line.length > 0)
    .join('\n');
}

export function buildEditPlanRepairPrompt(input: { previous: string; errors: string[] }): string {
  return [
    '上次输出未通过校验，请修正后重新输出完整 JSON。',
    `校验错误：${input.errors.join('；')}`,
    '上次输出：',
    input.previous.slice(0, 6000),
    '记得：只能使用真实 assetId，且 0 <= startMs < endMs，不得越界。',
  ].join('\n');
}
