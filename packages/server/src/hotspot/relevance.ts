const STOPWORDS = new Set([
  '我们',
  '你们',
  '他们',
  '内容',
  '用户',
  '观众',
  '普通',
  '进行',
  '可以',
  '如何',
  '这个',
  '那个',
  '一个',
  '以及',
  '或者',
  '因为',
  '所以',
  '如果',
  '时候',
  '已经',
  '需要',
  '自己',
  '就是',
  '不是',
]);

function cjkBigrams(text: string): string[] {
  const runs = text.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
  const result: string[] = [];
  for (const run of runs) {
    if (run.length <= 4) {
      result.push(run);
      continue;
    }
    for (let index = 0; index + 2 <= run.length; index += 1) {
      const gram = run.slice(index, index + 2);
      if (!STOPWORDS.has(gram)) {
        result.push(gram);
      }
    }
  }
  return result;
}

/** 轻量中文/英文分词：短语 + CJK 二元组 + 英文单词，全部去重。 */
export function tokenizePersona(text: string): string[] {
  const lower = text.toLowerCase();
  const phrases = lower
    .split(/[\s,，、;；:：/|·()（）\-—]+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2 && !STOPWORDS.has(token));
  const english = lower.match(/[a-z][a-z0-9+#.-]{1,}/g) ?? [];
  const tokens = [...phrases, ...english, ...cjkBigrams(lower)];
  return [...new Set(tokens)];
}

export interface RelevanceResult {
  score: number;
  matched: string[];
}

/**
 * 赛道相关度：命中的赛道关键词每个 +35，人设 audience/role_desc 分词每个 +8，封顶 100。
 * 纯确定性规则，可单测；AI 借势只在此之后做增强。
 */
export function scoreRelevance(input: {
  title: string;
  summary?: string;
  keywords: string[];
  personaText?: string;
}): RelevanceResult {
  const haystack = `${input.title}\n${input.summary ?? ''}`.toLowerCase();
  const keywords = input.keywords
    .map((keyword) => keyword.trim())
    .filter((keyword) => keyword.length > 0);
  const keywordHits = keywords.filter((keyword) => haystack.includes(keyword.toLowerCase()));
  const keywordLower = new Set(keywordHits.map((keyword) => keyword.toLowerCase()));
  const personaTokens = tokenizePersona(input.personaText ?? '');
  const personaHits = personaTokens
    .filter((token) => haystack.includes(token))
    .filter((token) => !keywordLower.has(token))
    .slice(0, 6);
  const matched = [...new Set([...keywordHits, ...personaHits])];
  const score = Math.min(100, keywordHits.length * 35 + personaHits.length * 8);
  return { score, matched };
}
