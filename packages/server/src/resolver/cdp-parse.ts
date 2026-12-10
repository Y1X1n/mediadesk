import type { ResolvedContentItem, ResolverPlatform, ShareMetrics } from './share.js';

export interface CdpItemRaw {
  pageUrl: string;
  title: string;
  author: string;
  authorAvatar: string;
  coverUrl: string;
  description: string;
  publishedText: string;
  metricsText: string;
  durationText: string;
  transcriptText: string;
  comments: string[];
}

export interface ItemSelectorConfig {
  title: string[];
  author: string[];
  avatar: string[];
  cover: string[];
  description: string[];
  published: string[];
  metrics: string[];
  comments: string[];
  transcript: string[];
}

export const ITEM_SELECTORS: Record<string, ItemSelectorConfig> = {
  douyin: {
    title: ['[data-e2e="video-desc"]', 'h1'],
    author: ['[data-e2e="video-author-name"]', '.author-name'],
    avatar: ['[data-e2e="video-author-avatar"] img', '.author-avatar img', 'img'],
    cover: ['video[poster]', 'meta[property="og:image"]'],
    description: ['[data-e2e="video-desc"]', '.video-desc'],
    published: ['[data-e2e="video-publish-time"]', '.publish-time'],
    metrics: ['[data-e2e="video-detail"]', '.video-detail', 'body'],
    comments: ['[data-e2e="comment-item"]', '.comment-item'],
    transcript: ['[class*="subtitle"]', '[data-e2e="video-subtitle"]'],
  },
  xiaohongshu: {
    title: ['.title', '.note-title', 'h1'],
    author: ['.author-wrapper .name', '.author .name', '.user-name'],
    avatar: ['.author-wrapper img', '.avatar img', 'img'],
    cover: ['meta[property="og:image"]', '.image-container img'],
    description: ['.note-content', '.desc', '#detail-desc'],
    published: ['.date', '.publish-date', '.bottom-container .date'],
    metrics: ['.engage-bar', '.interact-container', 'body'],
    comments: ['.comment-item', '.comment-inner', '.comment-list .item'],
    transcript: ['.note-content', '.desc'],
  },
  bilibili: {
    title: ['h1.video-title', '.video-title', 'h1'],
    author: ['.up-name', '.up-name__text', '.staff-name'],
    avatar: ['.up-avatar img', '.bili-avatar img', 'img'],
    cover: ['meta[property="og:image"]', '.video-cover img'],
    description: ['.basic-desc-info', '.video-desc', '.desc-info'],
    published: ['.video-info .pubdate', '.pubdate', '.video-pubdate'],
    metrics: ['.video-info', '.video-data', '.number', 'body'],
    comments: ['.reply-item', '.sub-reply-item', '.comment-item'],
    transcript: ['[class*="subtitle"]', '.bpx-player-subtitle-panel-text'],
  },
  wechat: {
    title: ['#activity-name', 'h1.rich_media_title', 'h1'],
    author: ['#js_name', '.rich_media_meta_nickname', '.account-name'],
    avatar: ['#js_head_img', '.rich_media_meta_avatar img', 'img'],
    cover: ['meta[property="og:image"]', '#js_content img'],
    description: ['#js_content', '.rich_media_content'],
    published: ['#publish_time', '.rich_media_meta_text'],
    metrics: ['#js_content', 'body'],
    comments: ['.comment-item', '.discuss_item'],
    transcript: ['#js_content', '.rich_media_content'],
  },
  youtube: {
    title: ['h1 yt-formatted-string', 'h1'],
    author: ['#owner #channel-name a', '#owner a', '.ytd-channel-name a'],
    avatar: ['#avatar img', '#owner img', 'img'],
    cover: ['meta[property="og:image"]', 'video[poster]'],
    description: ['#description', '#info-contents'],
    published: ['#info-strings', '.date'],
    metrics: ['#info-contents', '#top-row', 'body'],
    comments: ['ytd-comment-thread-renderer #content-text', '#content-text'],
    transcript: ['ytd-transcript-segment-renderer', '.ytp-caption-segment'],
  },
  web: {
    title: ['meta[property="og:title"]', 'h1', 'title'],
    author: ['meta[name="author"]', '.author', '[rel="author"]'],
    avatar: ['img'],
    cover: ['meta[property="og:image"]', 'article img'],
    description: ['article', 'main', '.article-content', '.post-content', 'body'],
    published: ['meta[property="article:published_time"]', 'time'],
    metrics: ['body'],
    comments: [],
    transcript: ['article', 'main', '.article-content', '.post-content'],
  },
};

export function buildItemScript(platform: string): string {
  const config = ITEM_SELECTORS[platform] ?? ITEM_SELECTORS['web'];
  return `(() => {
  const cfg = ${JSON.stringify(config)};
  const platform = ${JSON.stringify(platform)};
  const textOf = (el) => (el && (el.innerText || el.textContent)) ? (el.innerText || el.textContent).trim() : '';
  const pickText = (selectors) => {
    for (const selector of selectors) {
      const el = document.querySelector(selector);
      if (el) { const text = textOf(el); if (text) return text; }
    }
    return '';
  };
  const pickAttr = (selectors, attr) => {
    for (const selector of selectors) {
      const el = document.querySelector(selector);
      if (el) {
        const value = attr === 'src' ? (el.currentSrc || el.src) : el.getAttribute(attr);
        if (value) return String(value).trim();
      }
    }
    return '';
  };
  const comments = [];
  const seen = new Set();
  for (const selector of cfg.comments) {
    for (const el of Array.from(document.querySelectorAll(selector))) {
      const text = textOf(el).split('\\n').map((line) => line.trim()).filter(Boolean)[0] || '';
      if (text && !seen.has(text)) { seen.add(text); comments.push(text); }
      if (comments.length >= 30) break;
    }
    if (comments.length >= 30) break;
  }
  const title = pickText(cfg.title) || document.title;
  const description = pickText(cfg.description);
  const metricsText = pickText(cfg.metrics) || textOf(document.body).slice(0, 5000);
  const transcriptText = pickText(cfg.transcript);
  const cover = pickAttr(cfg.cover, 'content') || pickAttr(cfg.cover, 'poster') || pickAttr(cfg.cover, 'src');
  return {
    pageUrl: location.href,
    title,
    author: pickText(cfg.author),
    authorAvatar: pickAttr(cfg.avatar, 'src'),
    coverUrl: cover,
    description,
    publishedText: pickText(cfg.published),
    metricsText,
    durationText: pickText(['.duration', '[class*="duration"]', 'meta[property="og:video:duration"]']),
    transcriptText,
    comments,
  };
})()`;
}

function labelNumber(text: string, labels: string[]): number | null {
  for (const label of labels) {
    const before = new RegExp(`${label}[:：]?\\s*([\\d.,]+)\\s*([万亿wW]?)`).exec(text);
    if (before !== null && before[1] !== undefined) {
      return compact(before[1], before[2] ?? '');
    }
    const after = new RegExp(`([\\d.,]+)\\s*([万亿wW]?)\\s*${label}`).exec(text);
    if (after !== null && after[1] !== undefined) {
      return compact(after[1], after[2] ?? '');
    }
  }
  return null;
}

function compact(value: string, unit: string): number | null {
  const number = Number(value.replace(/,/g, ''));
  if (!Number.isFinite(number)) {
    return null;
  }
  const multiplier =
    unit === '亿' ? 100_000_000 : unit === '万' || unit === 'w' || unit === 'W' ? 10_000 : 1;
  return Math.round(number * multiplier);
}

function extractItemId(platform: ResolverPlatform, url: string): string | null {
  const patterns: Record<string, RegExp> = {
    douyin: /\/video\/(\d+)/,
    xiaohongshu: /\/(?:explore|discovery\/item)\/([^/?#]+)/,
    bilibili: /\/video\/(BV[0-9A-Za-z]+|av\d+)/,
    youtube: /[?&]v=([^&#]+)/,
  };
  const pattern = patterns[platform];
  return pattern === undefined ? null : (pattern.exec(url)?.[1] ?? null);
}

function parsePublished(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const full = /(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})/.exec(trimmed);
  if (full !== null) {
    return new Date(Date.UTC(Number(full[1]), Number(full[2]) - 1, Number(full[3]))).toISOString();
  }
  return null;
}

export function normalizeCdpItem(
  raw: CdpItemRaw,
  platform: ResolverPlatform,
  fallbackUrl: string,
  hintTitle: string,
): ResolvedContentItem {
  const canonicalUrl = raw.pageUrl.length > 0 ? raw.pageUrl : fallbackUrl;
  const metrics: ShareMetrics = {
    views: labelNumber(raw.metricsText, ['播放', '观看', '播放量', 'views']),
    likes: labelNumber(raw.metricsText, ['点赞', '赞', 'likes']),
    collects: labelNumber(raw.metricsText, ['收藏', 'collects']),
    comments: labelNumber(raw.metricsText, ['评论', 'comments']),
    shares: labelNumber(raw.metricsText, ['分享', '转发', 'shares']),
    fans: labelNumber(raw.metricsText, ['粉丝', 'fans']),
  };
  const transcriptRaw = raw.transcriptText.trim();
  const transcript =
    platform === 'wechat' || platform === 'xiaohongshu'
      ? transcriptRaw.length > 20
        ? transcriptRaw
        : null
      : transcriptRaw.length > 40
        ? transcriptRaw
        : null;
  const missingHints: string[] = [];
  if (metrics.views === null) missingHints.push('未读取到播放量');
  if (metrics.likes === null) missingHints.push('未读取到点赞数');
  if (raw.author.length === 0) missingHints.push('未读取到作者');
  const title = raw.title.trim().length > 0 ? raw.title.trim() : hintTitle || '未能解析的作品';
  return {
    platform,
    kind: 'item',
    canonicalUrl,
    itemId: extractItemId(platform, canonicalUrl),
    title,
    author: raw.author.trim(),
    authorId: null,
    authorAvatar: raw.authorAvatar.length > 0 ? raw.authorAvatar : null,
    coverUrl: raw.coverUrl.length > 0 ? raw.coverUrl : null,
    durationSec: parseDuration(raw.durationText),
    metrics,
    description: raw.description.trim(),
    publishedAt: parsePublished(raw.publishedText),
    transcript,
    transcriptSource:
      transcript === null
        ? null
        : platform === 'wechat' || platform === 'xiaohongshu'
          ? 'article_body'
          : 'official_subtitle',
    audioUrl: null,
    status:
      raw.title.trim().length > 0 && (raw.author.length > 0 || metrics.likes !== null)
        ? 'ok'
        : 'partial',
    missingHints,
    sourceLayer: 'chromium',
    ...(raw.comments.length > 0 ? { comments: raw.comments.slice(0, 30) } : {}),
  };
}

function parseDuration(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const clock = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (clock === null) {
    return null;
  }
  const first = Number(clock[1]);
  const second = Number(clock[2]);
  const third = clock[3] === undefined ? null : Number(clock[3]);
  return third === null ? first * 60 + second : first * 3600 + second * 60 + third;
}
