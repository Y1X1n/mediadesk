export interface DeaiBlacklist {
  schemaVersion: 1;
  terms: string[];
  patterns: string[];
}

/** 增强版去 AI 味黑名单：公文词、AI 套话与机械句式。 */
export const DEFAULT_DEAI_BLACKLIST: DeaiBlacklist = {
  schemaVersion: 1,
  terms: [
    '赋能',
    '闭环',
    '抓手',
    '底层逻辑',
    '颠覆式',
    '极致体验',
    '沉浸式',
    '一键解锁',
    '释放潜能',
    '综合来看',
    '值得注意的是',
    '在这个快速变化的时代',
    '综上所述',
    '不仅仅是',
    '更是',
    '悄悄',
    '狠狠',
    '绝绝子',
    'yyds',
    '家人们',
    '宝子们',
    '总而言之',
    '毋庸置疑',
    '显而易见',
    '众所周知',
  ],
  patterns: [
    '不仅.{0,12}而且',
    '不是.{0,8}而是',
    '首先.{0,40}其次.{0,40}(最后|最终)',
    '一方面.{0,40}另一方面',
    '随着.{0,20}的(不断|快速)发展',
    '在.{0,12}的今天',
    '让我们.{0,20}(一起|共同)',
    '既.{0,20}又.{0,20}还',
    '与其说.{0,30}不如说',
    '从.{0,10}角度看',
    '—{2,}',
  ],
};

export interface DeaiHit {
  kind: 'term' | 'pattern';
  text: string;
  index: number;
  length: number;
  excerpt: string;
}

export interface DeaiScanResult {
  hits: DeaiHit[];
  termCount: number;
  patternCount: number;
  risk: 'clean' | 'low' | 'medium' | 'high';
  totalChars: number;
}

function excerptAround(text: string, index: number, length: number): string {
  const start = Math.max(0, index - 12);
  const end = Math.min(text.length, index + length + 12);
  return text.slice(start, end).replace(/\s+/g, ' ').trim();
}

export function scanDeaiText(
  text: string,
  blacklist: DeaiBlacklist = DEFAULT_DEAI_BLACKLIST,
): DeaiScanResult {
  const hits: DeaiHit[] = [];
  const lowered = text.toLowerCase();
  for (const term of blacklist.terms) {
    if (term.trim().length === 0) {
      continue;
    }
    const needle = term.toLowerCase();
    let from = 0;
    while (from <= lowered.length) {
      const index = lowered.indexOf(needle, from);
      if (index === -1) {
        break;
      }
      hits.push({
        kind: 'term',
        text: term,
        index,
        length: term.length,
        excerpt: excerptAround(text, index, term.length),
      });
      from = index + Math.max(needle.length, 1);
    }
  }
  for (const pattern of blacklist.patterns) {
    if (pattern.trim().length === 0) {
      continue;
    }
    let regex: RegExp;
    try {
      regex = new RegExp(pattern, 'gi');
    } catch {
      continue;
    }
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      if (match[0].length === 0) {
        regex.lastIndex += 1;
        continue;
      }
      hits.push({
        kind: 'pattern',
        text: match[0],
        index: match.index,
        length: match[0].length,
        excerpt: excerptAround(text, match.index, match[0].length),
      });
      if (hits.length > 500) {
        break;
      }
    }
  }
  hits.sort((a, b) => a.index - b.index);
  const termCount = hits.filter((hit) => hit.kind === 'term').length;
  const patternCount = hits.filter((hit) => hit.kind === 'pattern').length;
  const density =
    text.length > 0 ? (termCount + patternCount * 2) / Math.max(text.length / 200, 1) : 0;
  const risk =
    hits.length === 0
      ? 'clean'
      : density >= 6 || hits.length >= 12
        ? 'high'
        : density >= 2 || hits.length >= 5
          ? 'medium'
          : 'low';
  return {
    hits: hits.slice(0, 200),
    termCount,
    patternCount,
    risk,
    totalChars: text.length,
  };
}
