// Platform title-formula templates (distilled from docs/NEW-MEDIA-SOP.md:
// Douyin creator academy hook patterns, Xiaohongshu title formulas,
// WeChat headline sentence patterns). {topic} and {audience} are slots.
export interface TitleFormula {
  id: string;
  platform: 'douyin' | 'xiaohongshu' | 'wechat' | 'generic';
  name: string;
  template: string;
}

export const TITLE_FORMULAS: TitleFormula[] = [
  // Douyin: hook-first, suspense/pain/contrast within the scrolling feed.
  { id: 'dy-pain', platform: 'douyin', name: '痛点悬念', template: '你还在为{topic}发愁吗？看完这条全明白了' },
  { id: 'dy-number', platform: 'douyin', name: '数字避坑', template: '{topic}的3个错误做法，第2个最容易踩坑' },
  { id: 'dy-contrast', platform: 'douyin', name: '反差结果', template: '没想到{topic}最后是这个结果…' },
  { id: 'dy-audience', platform: 'douyin', name: '人群点名', template: '{audience}天天被{topic}困扰？这条给你答案' },
  // Xiaohongshu: audience tag + pain + solution, numbers, anti-common-sense.
  { id: 'xhs-pain', platform: 'xiaohongshu', name: '人群+痛点+方案', template: '{audience}必看！{topic}的3个避坑要点' },
  { id: 'xhs-number', platform: 'xiaohongshu', name: '数字+结果', template: '7个{topic}技巧，亲测真的有效' },
  { id: 'xhs-reverse', platform: 'xiaohongshu', name: '反常识警示', template: '不要再乱用这招了，90%的人在{topic}上都踩坑' },
  { id: 'xhs-question', platform: 'xiaohongshu', name: '提问代入', template: '有没有人和我一样，{topic}越弄越糟？' },
  // WeChat articles: question / list / contrast / story sentence patterns.
  { id: 'wx-question', platform: 'wechat', name: '问题式', template: '{topic}到底该怎么做？一篇讲透' },
  { id: 'wx-list', platform: 'wechat', name: '清单式', template: '关于{topic}，你必须知道的5件事' },
  { id: 'wx-contrast', platform: 'wechat', name: '对比式', template: '{topic}：普通做法 vs 正确做法，差距到底在哪' },
  { id: 'wx-story', platform: 'wechat', name: '故事式', template: '我用30天验证了{topic}，结果出乎意料' },
  // Generic fallbacks reusable on any platform.
  { id: 'gn-howto', platform: 'generic', name: '教程式', template: '{topic}完整教程：一步一步讲清楚' },
  { id: 'gn-mistake', platform: 'generic', name: '误区式', template: '关于{topic}，这3个误区千万别踩' },
];

export function applyTitleFormula(formula: TitleFormula, topic: string, audience = '新手'): string {
  const cleanTopic = topic.trim() || '这个话题';
  return formula.template.replaceAll('{topic}', cleanTopic).replaceAll('{audience}', audience.trim() || '新手');
}

export function formulasForPlatform(platform: string): TitleFormula[] {
  const key = platform === 'xiaohongshu' ? 'xiaohongshu' : platform === 'wechat' ? 'wechat' : 'douyin';
  return [...TITLE_FORMULAS.filter((f) => f.platform === key), ...TITLE_FORMULAS.filter((f) => f.platform === 'generic')];
}
