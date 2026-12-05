import type { RewriteRisk, RewriteSection, RewriteSixPoint } from '../../schema/rewrite.js';

export const REVIEW_DISCLAIMER =
  '本地规则检查，不替代平台审核或法务意见；结果仅供参考，不代表必然过审。';

export const SCORE_DISCLAIMER =
  '本地可解释评分，不代表平台流量或爆款承诺。';

const VIOLATION_TERMS = [
  '赌博',
  '诈骗',
  '洗钱',
  '代开发票',
  '办证',
  '加微信',
  '加VX',
  '私信领取',
  '扫码进群',
  '点击链接',
  '免费领取',
];

const SUPERLATIVE_TERMS = [
  '第一',
  '最好',
  '最强',
  '最高级',
  '顶级',
  '国家级',
  '绝无仅有',
  '史无前例',
  '万能',
  '百分百',
  '100%',
  '永久有效',
];

const DIVERSION_PATTERNS = [
  /(?:微信|vx|wx|qq|电话|手机号)\s*[:：]?\s*[A-Za-z0-9_-]{4,}/i,
  /https?:\/\/[^\s]+/i,
  /(?:扫码|二维码|主页链接|简介链接)/,
];

const RATE_LIMIT_TERMS = [
  '点赞关注抽奖',
  '转发抽奖',
  '评论区刷屏',
  '私信轰炸',
  '极限词',
];

export interface LocalReviewInput {
  text: string;
  /** Mode-3 同组查重结果（0–1）；未提供表示未查重。 */
  dedupMaxSimilarity?: number;
  dedupThreshold: number;
}

function excerptAround(text: string, index: number, length: number): string {
  const start = Math.max(0, index - 8);
  const end = Math.min(text.length, index + length + 8);
  return text.slice(start, end).replace(/\s+/g, ' ').trim();
}

function findTerms(
  text: string,
  terms: readonly string[],
  category: RewriteRisk['category'],
  severity: RewriteRisk['severity'],
  suggestion: (term: string) => string,
  allowSuffix: RegExp | null = null,
): RewriteRisk[] {
  const risks: RewriteRisk[] = [];
  const seen = new Set<string>();
  for (const term of terms) {
    let index = text.indexOf(term);
    while (index !== -1) {
      const suffix = allowSuffix === null ? '' : text.slice(index + term.length, index + term.length + 1);
      if (allowSuffix !== null && allowSuffix.test(suffix)) {
        index = text.indexOf(term, index + term.length);
        continue;
      }
      const excerpt = excerptAround(text, index, term.length);
      if (!seen.has(`${category}:${excerpt}`)) {
        seen.add(`${category}:${excerpt}`);
        risks.push({
          category,
          severity,
          excerpt: excerpt.slice(0, 200),
          suggestion: suggestion(term),
        });
      }
      index = text.indexOf(term, index + term.length);
    }
  }
  return risks;
}

/** 本地过检：违规词/极限词/导流/限流风险/重复；输出风险与修复建议，不承诺过审。 */
export function reviewText(input: LocalReviewInput): { passed: boolean; risks: RewriteRisk[] } {
  const risks: RewriteRisk[] = [];
  risks.push(
    ...findTerms(input.text, VIOLATION_TERMS, 'violation', 'high', (term) =>
      `移除或替换「${term}」等违规引导表述`,
    ),
  );
  risks.push(
    ...findTerms(
      input.text,
      SUPERLATIVE_TERMS,
      'superlative',
      'medium',
      (term) => `「${term}」属极限用语，改为可核对的事实或删除`,
      // “第一次/第一年/第三天”等序数不是极限词。
      /^[次天年周月日回趟届]/,
    ),
  );
  for (const pattern of DIVERSION_PATTERNS) {
    const match = pattern.exec(input.text);
    if (match !== null) {
      risks.push({
        category: 'diversion',
        severity: 'high',
        excerpt: excerptAround(input.text, match.index, match[0].length).slice(0, 200),
        suggestion: '移除站外导流/联系方式，改为平台内合规引导',
      });
    }
  }
  risks.push(
    ...findTerms(input.text, RATE_LIMIT_TERMS, 'rate_limit', 'medium', (term) =>
      `「${term}」可能触发限流，改为自然互动引导`,
    ),
  );
  if (
    input.dedupMaxSimilarity !== undefined &&
    input.dedupMaxSimilarity > input.dedupThreshold
  ) {
    risks.push({
      category: 'duplicate',
      severity: 'medium',
      excerpt: `同组相似度 ${(input.dedupMaxSimilarity * 100).toFixed(1)}%`,
      suggestion: '调整开场与结构，降低与同组近期稿件的相似度',
    });
  }
  return { passed: risks.length === 0, risks };
}

export interface ScoreInput {
  sixPoint: RewriteSixPoint;
  body: string;
}

export interface ScoreResult {
  total: number;
  items: Array<{
    key: 'hook' | 'resonance' | 'speakability' | 'structure';
    score: number;
    reason: string;
  }>;
  disclaimer: string;
}

const SECTION_WEIGHTS: Record<RewriteSection, number> = {
  hook: 0,
  pain: 0,
  solution: 0,
  evidence: 0,
  turn: 0,
  action: 0,
};

function charCount(value: string): number {
  return Array.from(value).length;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** 可解释 rubric：钩子/共鸣/口播/结构，各 0–25，总分四项之和。 */
export function scoreRewrite(input: ScoreInput): ScoreResult {
  const sections = Object.keys(SECTION_WEIGHTS) as RewriteSection[];
  const present = sections.filter((section) => input.sixPoint[section].trim().length > 0).length;

  const hookLength = charCount(input.sixPoint.hook.trim());
  const hookScore = clamp(
    (hookLength >= 8 && hookLength <= 40 ? 18 : hookLength > 0 ? 10 : 0) +
      (/(?:为什么|怎么|结果|反转|居然|别再|三小时|一天)/.test(input.sixPoint.hook) ? 7 : 0),
    0,
    25,
  );
  const resonanceScore = clamp(
    (input.sixPoint.pain.trim().length >= 8 ? 12 : input.sixPoint.pain.trim().length > 0 ? 6 : 0) +
      (input.sixPoint.evidence.trim().length >= 8 ? 8 : input.sixPoint.evidence.trim().length > 0 ? 4 : 0) +
      (input.sixPoint.action.trim().length > 0 ? 5 : 0),
    0,
    25,
  );
  const bodyChars = charCount(input.body.replace(/\s+/g, ''));
  const speakabilityScore = clamp(
    (bodyChars > 0 && bodyChars <= 260 ? 15 : bodyChars <= 400 ? 10 : 5) +
      (input.sixPoint.action.trim().length > 0 ? 5 : 0) +
      (/(?:你|我们|大家)/.test(input.body) ? 5 : 0),
    0,
    25,
  );
  const structureScore = clamp(present * 4 + (input.sixPoint.turn.trim().length > 0 ? 1 : 0), 0, 25);
  const items: ScoreResult['items'] = [
    {
      key: 'hook',
      score: hookScore,
      reason:
        hookLength === 0
          ? '缺少钩子'
          : `钩子 ${hookLength} 字，${hookScore >= 18 ? '长度与张力合适' : '建议更具体的结果/冲突'}`,
    },
    {
      key: 'resonance',
      score: resonanceScore,
      reason: `痛点/证据/行动完整度 ${resonanceScore}/25`,
    },
    {
      key: 'speakability',
      score: speakabilityScore,
      reason: `正文 ${bodyChars} 字，${speakabilityScore >= 18 ? '口播节奏合适' : '建议更口语、更短句'}`,
    },
    {
      key: 'structure',
      score: structureScore,
      reason: `六点完整度 ${present}/6`,
    },
  ];
  return {
    total: items.reduce((sum, item) => sum + item.score, 0),
    items,
    disclaimer: SCORE_DISCLAIMER,
  };
}

const TITLE_TEMPLATES: Array<{
  style: 'curiosity' | 'result' | 'conflict' | 'howto' | 'question' | 'list';
  build: (subject: string, result: string) => string;
}> = [
  { style: 'result', build: (_subject, result) => `${result}的真实一天` },
  { style: 'curiosity', build: (subject) => `为什么${subject}反而更受欢迎` },
  { style: 'conflict', build: (subject) => `${subject}：被误解的现场细节` },
  { style: 'howto', build: (subject) => `我是怎么把${subject}讲清楚的` },
  { style: 'question', build: (subject) => `${subject}真的值得吗？` },
  { style: 'list', build: (_subject, result) => `${result}背后的细节` },
];

/** 标题候选：基于原文事实模板生成，不编造数字；不承诺爆款。 */
export function buildTitleCandidates(
  sixPoint: RewriteSixPoint,
): Array<{ title: string; style: 'curiosity' | 'result' | 'conflict' | 'howto' | 'question' | 'list' }> {
  const subject = (sixPoint.pain.trim() || sixPoint.hook.trim()).replace(/[。！？!?，,；;：:]/g, '').slice(0, 16);
  const result = (sixPoint.evidence.trim() || sixPoint.solution.trim()).replace(/[。！？!?，,；;：:]/g, '').slice(0, 16);
  return TITLE_TEMPLATES.map((template) => ({
    title: template.build(subject || '这件事', result || '真实结果').slice(0, 60),
    style: template.style,
  }));
}

/** 话题候选：从专名/数字/关键词抽取，限制长度与数量。 */
export function buildTopicCandidates(text: string): string[] {
  const topics = new Set<string>();
  const patterns = [
    /[A-Za-z][A-Za-z0-9.+#-]{2,20}/g,
    /\d+(?:\.\d+)?\s*(?:万|亿|小时|分钟|天|份|元|人|次|%|w|k)/gi,
    /[\u4e00-\u9fa5]{2,6}(?:店|单|号|课|法|术|局|场|城|区|行)/g,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const value = match[0].trim();
      if (value.length >= 2 && value.length <= 30) {
        topics.add(value);
      }
      if (topics.size >= 8) {
        break;
      }
    }
    if (topics.size >= 8) {
      break;
    }
  }
  if (topics.size === 0) {
    topics.add('真实记录');
  }
  return [...topics].slice(0, 8);
}
