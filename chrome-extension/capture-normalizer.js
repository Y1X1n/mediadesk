'use strict';
// 网络 JSON 归一化：把四平台常见字段整理为投递契约里的作品、评论和账号指标。
// 由 background.js 通过 importScripts 加载；只做纯数据转换，不访问浏览器或网络。

// ---------- 结构化归一化（只投递 JSON 字段，不投递原始 HTML） ----------
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const normKey = (k) => String(k).toLowerCase().replace(/[^a-z0-9]/g, '');
function normMap(obj) {
  const map = new Map();
  if (isObj(obj)) for (const key of Object.keys(obj)) { const nk = normKey(key); if (!map.has(nk)) map.set(nk, obj[key]); }
  return map;
}
function pickNorm(obj, keys) {
  const map = normMap(obj);
  for (const want of keys) {
    const v = map.get(want);
    if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) continue;
    return v;
  }
  return undefined;
}
function pickText(obj, keys) {
  const map = normMap(obj);
  for (const want of keys) {
    const v = map.get(want);
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  }
  return '';
}
function pickUrl(obj, keys) {
  const v = pickNorm(obj, keys);
  if (typeof v !== 'string') return '';
  const text = v.trim();
  if (/^https?:\/\//i.test(text)) return text;
  if (text.startsWith('//')) return `https:${text}`;
  return '';
}
function toNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, Math.round(value));
  if (typeof value !== 'string') return 0;
  const match = value.trim().replace(/,/g, '').match(/^(\d+(?:\.\d+)?)\s*(万|w|k|m|b|亿)?/i);
  if (!match) return 0;
  const unit = (match[2] || '').toLowerCase();
  const scale = unit === '万' || unit === 'w' ? 10000 : unit === 'k' ? 1000 : unit === 'm' ? 1000000 : unit === 'b' || unit === '亿' ? 100000000 : 1;
  return Math.max(0, Math.round(Number(match[1]) * scale));
}
function toIsoTime(value) {
  if (typeof value === 'number' || (typeof value === 'string' && /^\d{9,13}$/.test(value.trim()))) {
    const number = Number(value);
    if (Number.isFinite(number) && number > 0) {
      const date = new Date(number < 1e12 ? number * 1000 : number);
      if (!Number.isNaN(date.getTime())) return date.toISOString();
    }
  }
  if (typeof value === 'string' && value.trim()) {
    const date = new Date(value.trim());
    return Number.isNaN(date.getTime()) ? value.trim() : date.toISOString();
  }
  return '';
}

const WK = {
  id: ['awemeid', 'itemid', 'tweetid', 'tweetidstr', 'restid', 'idstr', 'objectid', 'feedid', 'exportid', 'noteid', 'postid', 'cid', 'id'],
  url: ['shareurl', 'weburl', 'permalink', 'permalinkurl', 'itemurl', 'sharelink', 'shorturl', 'url', 'link'],
  time: ['createtime', 'createdat', 'createtimestamp', 'publishtime', 'publishedat', 'timestamp', 'postedat', 'publishdate', 'pubdate', 'date'],
  views: ['playcount', 'plays', 'play', 'viewcount', 'views', 'view', 'videoviewcount', 'videoviews', 'impressioncount', 'impressions', 'readcount', 'readnum', 'watchcount', 'playnum', 'viewnum'],
  likes: ['diggcount', 'likecount', 'likes', 'likedcount', 'heartcount', 'hearts', 'likenum', 'praisecount', 'praisenum'],
  xLikes: ['likecount', 'likes', 'likedcount', 'favoritedcount', 'favoritecount', 'heartcount', 'hearts', 'likenum'],
  comments: ['commentcount', 'replycount', 'commentnum', 'replynum', 'comments', 'replies', 'reply'],
  collects: ['collectcount', 'collects', 'collect', 'collectnum', 'favoritecount', 'favoritedcount', 'favcount', 'favnum', 'bookmarkcount', 'bookmarks'],
  xCollects: ['bookmarkcount', 'bookmarks', 'collectcount', 'collects', 'collect'],
  shares: ['sharecount', 'shares', 'share', 'sharenum', 'repostcount', 'reposts', 'repostnum', 'retweetcount', 'retweets', 'retweetnum', 'forwardcount', 'forwards', 'forwardnum'],
  handle: ['uniqueid', 'uniquename', 'handle', 'username', 'screenname', 'acct', 'account', 'accountid', 'shortid', 'nickname', 'displayname', 'name'],
  cText: ['text', 'content', 'commenttext', 'comment', 'message', 'fulltext', 'desc', 'title'],
  cLikes: ['diggcount', 'likecount', 'likes', 'likedcount', 'favoritedcount', 'favoritecount', 'heartcount', 'hearts', 'likenum', 'praisecount', 'praisenum', 'score', 'up']
};
const TITLE_KEYS = ['desc', 'description', 'title', 'caption', 'summary', 'sharetitle', 'content', 'objectdesc', 'feedtitle', 'objecttitle', 'worktitle', 'videotitle', 'posttitle'];
const MATCH_TITLE_KEYS = ['desc', 'description', 'title', 'caption', 'summary', 'sharetitle', 'objectdesc', 'feedtitle', 'objecttitle', 'worktitle', 'videotitle', 'posttitle'];
const METRIC_KEYS = new Set(['statistics', 'stats', 'stat', 'statistic', 'metrics', 'publicmetrics', 'counts', 'counter', 'interaction']);
const WORK_ARRAY_HINTS = new Set([
  'awamelist', 'itemlist', 'works', 'worklist', 'feed', 'feeds', 'feedlist', 'items', 'posts', 'postlist',
  'tweets', 'tweetlist', 'videos', 'videolist', 'objectlist', 'objects', 'notes', 'notelist', 'statuses',
  'statuslist', 'timeline', 'timelines', 'list', 'lists', 'data', 'results', 'records', 'contents',
  'contentlist', 'entries', 'programs', 'programlist', 'exports', 'exportlist', 'cards', 'cardlist', 'awemes', 'medias', 'medialist'
]);
const STRONG_WORK_ARRAYS = new Set(['awamelist', 'itemlist']);
const COMMENT_ARRAY_RE = /comment|repl(y|ies)/;
const USER_KEYS = new Set(['user', 'author', 'creator', 'account', 'contact', 'owner', 'profile', 'userinfo', 'accountinfo', 'creatorinfo', 'authorinfo', 'userprofile', 'legacy']);
const CK = {
  followers: ['followercount', 'followers', 'followerscount', 'followernum', 'followersnum', 'fanscount', 'fans', 'fansnum', 'subscribercount', 'subscribers'],
  totalWorks: ['awemecount', 'awemes', 'videocount', 'videonum', 'itemcount', 'workscount', 'worksnum', 'workcount', 'postcount', 'publicationcount', 'tweetcount', 'statusescount', 'works', 'videos', 'posts'],
  totalLikes: ['totalfavorited', 'totallikes', 'totallike', 'totallikecount', 'totalliked', 'likescount', 'likedcount', 'heart', 'heartcount', 'hearts'],
  following: ['followingcount', 'following', 'followcount', 'follows'],
  totalViews: ['totalviews', 'totalviewcount', 'viewscount', 'totalplaycount', 'playcounttotal'],
  totalComments: ['totalcomments', 'totalcommentcount', 'commenttotal'],
  totalShares: ['totalshares', 'totalsharecount', 'sharetotal'],
  totalCollects: ['totalcollects', 'totalcollectcount', 'collecttotal']
};

function handleFromUser(user) { return pickText(user, WK.handle); }
function safeEndpoint(urlStr) {
  try { const u = new URL(urlStr); return `${u.protocol}//${u.host}${u.pathname}`; } catch (_) { return ''; }
}
function fallbackWorkUrl(platform, id, handle) {
  const cleanId = encodeURIComponent(id || '');
  const cleanHandle = encodeURIComponent(String(handle || '').replace(/^@/, ''));
  if (platform === 'douyin' && cleanId) return `https://www.douyin.com/video/${cleanId}`;
  if (platform === 'tiktok' && cleanId) return `https://www.tiktok.com/@${cleanHandle || 'user'}/video/${cleanId}`;
  if (platform === 'x' && cleanId) return `https://x.com/${cleanHandle || 'i'}/status/${cleanId}`;
  return '';
}
function metricContainers(obj) {
  const containers = [];
  if (!isObj(obj)) return containers;
  for (const key of Object.keys(obj)) if (METRIC_KEYS.has(normKey(key)) && isObj(obj[key])) containers.push(obj[key]);
  containers.push(obj);
  return containers;
}
function firstNumber(containers, keys) {
  for (const container of containers) {
    if (!isObj(container)) continue;
    const value = pickNorm(container, keys);
    if (value === undefined) continue;
    let number = toNumber(value);
    // 兼容“指标名: {value/count/total: 数字}”这类后台统计包装。
    if (!number && isObj(value)) number = toNumber(pickNorm(value, ['value', 'count', 'total', 'num', 'current']));
    if (number > 0) return number;
  }
  return 0;
}
function nestedShare(raw) {
  if (!isObj(raw)) return null;
  for (const key of Object.keys(raw)) if (normKey(key) === 'shareinfo' && isObj(raw[key])) return raw[key];
  return null;
}
function isXTweetResult(obj) {
  if (!isObj(obj) || !isObj(obj.legacy)) return false;
  if (obj.rest_id !== undefined || obj.restId !== undefined || obj.tweetId !== undefined) return true;
  return !!(pickText(obj.legacy, ['idstr', 'fulltext', 'text']) || pickNorm(obj.legacy, ['idstr']));
}

function firstUrlIn(value) {
  if (typeof value === 'string') return pickUrl({ u: value }, ['u']);
  if (Array.isArray(value)) { for (const v of value) { const u = firstUrlIn(v); if (u) return u; } return ''; }
  if (isObj(value)) {
    const u = pickUrl(value, ['url', 'src', 'uri']);
    if (u) return u;
    for (const k of ['url_list', 'urlList', 'urls']) { if (Array.isArray(value[k])) { const r = firstUrlIn(value[k]); if (r) return r; } }
  }
  return '';
}
function pickCover(raw, legacy, shareInfo) {
  for (const node of [raw, legacy, shareInfo]) {
    if (!isObj(node)) continue;
    const direct = pickUrl(node, ['coverurl', 'cover', 'thumburl', 'thumbnail', 'poster', 'posterurl', 'imageurl', 'origincover', 'dynamiccover', 'coverimage']);
    if (direct) return direct;
    const video = isObj(node.video) ? node.video : null;
    if (video) {
      for (const ck of ['cover', 'origin_cover', 'originCover', 'dynamic_cover', 'dynamicCover', 'animated_cover', 'thumb', 'thumbnail', 'poster']) {
        const u = firstUrlIn(video[ck]); if (u) return u;
      }
    }
    for (const ck of ['cover', 'originCover', 'origin_cover', 'thumb', 'thumbnail', 'poster', 'coverInfo', 'cover_info']) {
      const u = firstUrlIn(node[ck]); if (u) return u;
    }
  }
  return '';
}
function pickDurationSec(raw, legacy) {
  for (const node of [raw, legacy]) {
    if (!isObj(node)) continue;
    const video = isObj(node.video) ? node.video : null;
    const candidates = [node.duration, node.durationSec, node.videoDuration,
      video && video.duration, video && video.play_addr && video.play_addr.duration, video && video.playAddr && video.playAddr.duration];
    for (const c of candidates) {
      const n = toNumber(c);
      if (n > 0) return n > 600 ? Math.round(n / 1000) : n;
    }
  }
  return 0;
}
function extractWork(raw, platform) {
  if (!isObj(raw)) return null;
  const legacy = isObj(raw.legacy) ? raw.legacy : null;
  const shareInfo = nestedShare(raw);
  const id = pickText(raw, WK.id) || (legacy ? pickText(legacy, ['idstr', 'id', 'tweetid']) : '');
  const titleKeys = platform === 'x' ? [...TITLE_KEYS, 'fulltext', 'text', 'message'] : [...TITLE_KEYS, 'text'];
  let title = pickText(raw, titleKeys);
  if (!title && legacy) title = pickText(legacy, ['fulltext', 'text', 'description', 'desc', 'content']);
  const noteRaw = raw.note_tweet_results || raw.noteTweetResults || (legacy && (legacy.note_tweet_results || legacy.noteTweetResults));
  if (!title && isObj(noteRaw)) title = pickText(noteRaw, ['text']);
  if (!title && shareInfo) title = pickText(shareInfo, ['sharetitle', 'title']);
  const core = raw.core && raw.core.user_results && raw.core.user_results.result;
  const authorNodes = [raw.author, raw.user, raw.owner, raw.account, raw.creator, raw.userInfo, raw.user_info, raw.contact, core && core.legacy, core && core.core, legacy && legacy.user];
  let handle = '';
  for (const node of authorNodes) {
    if (isObj(node)) { handle = handleFromUser(node); if (handle) break; }
  }
  if (!handle) handle = pickText(raw, ['authorhandle', 'accounthandle', 'uniqueid', 'username', 'screenname', 'nickname', 'handle']);
  const href = pickUrl(raw, WK.url) || (legacy ? pickUrl(legacy, WK.url) : '')
    || (shareInfo ? pickUrl(shareInfo, ['shareurl', 'url', 'shorturl', 'link']) : '')
    || fallbackWorkUrl(platform, id, handle);
  if (!id && !title && !href) return null;
  const containers = [...metricContainers(raw), ...(legacy ? metricContainers(legacy) : [])];
  const publishedRaw = pickNorm(raw, WK.time);
  const publishedAt = toIsoTime(publishedRaw !== undefined ? publishedRaw : (legacy ? pickNorm(legacy, WK.time) : ''));
  const work = {
    externalId: id, title, url: href,
    views: firstNumber(containers, WK.views),
    likes: firstNumber(containers, platform === 'x' ? WK.xLikes : WK.likes),
    comments: firstNumber(containers, WK.comments),
    collects: firstNumber(containers, platform === 'x' ? WK.xCollects : WK.collects),
    shares: firstNumber(containers, WK.shares),
    publishedAt
  };
  const transcript = pickText(raw, ['transcript', 'videotranscript', 'subtitletext', 'subtitlestext']);
  if (transcript) work.transcript = transcript;
  const cover = pickCover(raw, legacy, shareInfo);
  if (cover) work.coverUrl = cover;
  const durationSec = pickDurationSec(raw, legacy);
  if (durationSec) work.durationSec = durationSec;
  return { work, handle };
}

function extractComment(raw) {
  if (!isObj(raw)) return null;
  const legacy = isObj(raw.legacy) ? raw.legacy : null;
  const text = pickText(raw, WK.cText) || (legacy ? pickText(legacy, ['text', 'fulltext', 'content', 'comment', 'message']) : '');
  if (!text) return null;
  let likeValue = pickNorm(raw, WK.cLikes);
  if (likeValue === undefined && legacy) likeValue = pickNorm(legacy, WK.cLikes);
  if (isObj(likeValue)) likeValue = pickNorm(likeValue, ['value', 'count', 'total', 'num', 'current']);
  const likes = toNumber(likeValue === undefined ? 0 : likeValue);
  const core = raw.core && raw.core.user_results && raw.core.user_results.result;
  const authorNodes = [raw.user, raw.author, raw.commentUser, raw.comment_user, raw.commentUserInfo, raw.comment_user_info, raw.userInfo, raw.user_info, raw.from, raw.creator, core && core.legacy, core && core.core, legacy && legacy.user];
  let author = '';
  for (const node of authorNodes) {
    if (isObj(node)) { author = handleFromUser(node); if (author) break; }
  }
  if (!author) author = pickText(raw, ['author', 'authorname', 'nickname', 'username', 'uniqueid', 'screenname', 'handle']);
  const comment = { text, likes };
  if (author) comment.author = author;
  return comment;
}

function looksLikeWork(obj, platform) {
  if (!isObj(obj)) return false;
  if (isXTweetResult(obj)) return true;
  const titleKeys = platform === 'x' ? [...MATCH_TITLE_KEYS, 'fulltext', 'text'] : MATCH_TITLE_KEYS;
  if (!pickText(obj, WK.id) || !pickText(obj, titleKeys)) return false;
  const containers = metricContainers(obj);
  const hasMetric = firstNumber(containers, WK.views) > 0 || firstNumber(containers, WK.likes) > 0 || firstNumber(containers, WK.shares) > 0;
  const hasTime = !!pickText(obj, WK.time);
  const hasUrl = !!pickUrl(obj, WK.url);
  const hasAuthor = [obj.author, obj.user, obj.owner, obj.account, obj.creator, obj.contact].some(isObj);
  return hasMetric || hasTime || hasUrl || hasAuthor;
}

function collectWorks(json, platform) {
  const items = [], seen = new Set();
  let handle = '', visited = 0;
  const add = (raw) => {
    const extracted = extractWork(raw, platform);
    if (!extracted) return;
    if (!handle && extracted.handle) handle = extracted.handle;
    const work = extracted.work;
    const key = work.externalId || `${work.url}|${work.title}`;
    if (!key.replace(/\|/g, '').trim() || seen.has(key)) return;
    seen.add(key);
    items.push(work);
  };
  const walk = (node, depth, keyHint) => {
    if (!node || depth > 14 || visited > 6000) return;
    if (Array.isArray(node)) {
      const hint = normKey(keyHint || '');
      // 评论/回复数组整体跳过，避免把 X 的推文形评论误认成作品。
      if (COMMENT_ARRAY_RE.test(hint)) return;
      const sample = node.slice(0, 5).filter((item) => isObj(item));
      if (STRONG_WORK_ARRAYS.has(hint)) {
        for (const item of node.slice(0, 500)) if (isObj(item)) add(item);
      } else if (WORK_ARRAY_HINTS.has(hint) || sample.some((item) => looksLikeWork(item, platform))) {
        for (const item of node.slice(0, 500)) if (isObj(item) && looksLikeWork(item, platform)) add(item);
      }
      for (const item of node.slice(0, 100)) walk(item, depth + 1, '');
      return;
    }
    if (!isObj(node)) return;
    visited += 1;
    if (isXTweetResult(node)) add(node);
    for (const key of Object.keys(node)) if (node[key] && typeof node[key] === 'object') walk(node[key], depth + 1, key);
  };
  walk(json, 0, '');
  return { items, handle };
}

function collectComments(json) {
  const items = [], seen = new Set();
  let visited = 0;
  const walk = (node, depth, keyHint) => {
    if (!node || depth > 14 || visited > 6000) return;
    if (Array.isArray(node)) {
      if (COMMENT_ARRAY_RE.test(normKey(keyHint || ''))) {
        for (const item of node.slice(0, 800)) {
          const comment = extractComment(item);
          if (!comment) continue;
          const key = `${comment.text}|${comment.author || ''}|${comment.likes}`;
          if (seen.has(key)) continue;
          seen.add(key);
          items.push(comment);
        }
      }
      for (const item of node.slice(0, 100)) walk(item, depth + 1, '');
      return;
    }
    if (!isObj(node)) return;
    visited += 1;
    const inComment = COMMENT_ARRAY_RE.test(normKey(keyHint || ''));
    for (const key of Object.keys(node)) {
      // comments 外层再包一层对象时，让内层数组仍按评论处理。
      if (node[key] && typeof node[key] === 'object') walk(node[key], depth + 1, inComment ? 'comments' : key);
    }
  };
  walk(json, 0, '');
  return items;
}

function metricsFromObject(obj) {
  if (!isObj(obj)) return null;
  const followers = firstNumber([obj], CK.followers);
  const totalWorks = firstNumber([obj], CK.totalWorks);
  let totalLikes = firstNumber([obj], CK.totalLikes);
  const following = firstNumber([obj], CK.following);
  const totalViews = firstNumber([obj], CK.totalViews);
  const totalComments = firstNumber([obj], CK.totalComments);
  const totalShares = firstNumber([obj], CK.totalShares);
  const totalCollects = firstNumber([obj], CK.totalCollects);
  const strong = followers > 0 || totalWorks > 0;
  let weak = 0;
  for (const value of [totalLikes, following, totalViews, totalComments, totalShares, totalCollects]) if (value > 0) weak += 1;
  // 需要粉丝数/作品数之一，或至少两个弱指标，避免把单条作品的互动数当成账号后台。
  if (!strong && weak < 2) return null;
  if (!totalLikes) totalLikes = firstNumber([obj], ['likecount', 'likes', 'diggcount', 'favoritedcount']);
  const out = {};
  if (followers > 0) out.followers = followers;
  if (totalLikes > 0) out.totalLikes = totalLikes;
  if (totalWorks > 0) out.totalWorks = totalWorks;
  if (following > 0) out.following = following;
  if (totalViews > 0) out.totalViews = totalViews;
  if (totalComments > 0) out.totalComments = totalComments;
  if (totalShares > 0) out.totalShares = totalShares;
  if (totalCollects > 0) out.totalCollects = totalCollects;
  return Object.keys(out).length ? out : null;
}

function collectCreatorMetrics(json) {
  const metrics = {};
  let visited = 0;
  const walk = (node, depth) => {
    if (!node || depth > 14 || visited > 6000) return;
    if (Array.isArray(node)) {
      for (const item of node.slice(0, 80)) walk(item, depth + 1);
      return;
    }
    if (!isObj(node)) return;
    visited += 1;
    const group = metricsFromObject(node);
    if (group) for (const [key, value] of Object.entries(group)) if (metrics[key] === undefined) metrics[key] = value;
    for (const key of Object.keys(node)) if (node[key] && typeof node[key] === 'object') walk(node[key], depth + 1);
  };
  walk(json, 0);
  return metrics;
}

function classifyGenericJson(json, platform) {
  if (collectWorks(json, platform).items.length) return 'account_works';
  if (collectComments(json).length) return 'comments';
  if (Object.keys(collectCreatorMetrics(json)).length) return 'creator_metrics';
  return '';
}

function findHandleDeep(json) {
  let visited = 0;
  const queue = [{ node: json, depth: 0, keyHint: '' }];
  while (queue.length && visited < 3000) {
    const current = queue.shift();
    if (!current.node || current.depth > 12) continue;
    if (Array.isArray(current.node)) {
      for (const item of current.node.slice(0, 30)) if (item && typeof item === 'object') queue.push({ node: item, depth: current.depth + 1, keyHint: '' });
      continue;
    }
    if (!isObj(current.node)) continue;
    visited += 1;
    if (USER_KEYS.has(normKey(current.keyHint || ''))) {
      const handle = handleFromUser(current.node);
      if (handle) return handle;
    }
    for (const key of Object.keys(current.node)) {
      if (current.node[key] && typeof current.node[key] === 'object') queue.push({ node: current.node[key], depth: current.depth + 1, keyHint: key });
    }
  }
  return '';
}

function findUserIdDeep(json) {
  let visited = 0;
  const queue = [{ node: json, depth: 0, keyHint: '' }];
  while (queue.length && visited < 3000) {
    const current = queue.shift();
    if (!current.node || current.depth > 12) continue;
    if (Array.isArray(current.node)) {
      for (const item of current.node.slice(0, 30)) if (item && typeof item === 'object') queue.push({ node: item, depth: current.depth + 1, keyHint: '' });
      continue;
    }
    if (!isObj(current.node)) continue;
    visited += 1;
    const hint = normKey(current.keyHint || '');
    if (USER_KEYS.has(hint) || hint === 'result') {
      const id = pickText(current.node, ['uid', 'userid', 'secuid', 'restid', 'idstr', 'openid', 'unionid', 'id']);
      if (id) return id;
    }
    for (const key of Object.keys(current.node)) {
      if (current.node[key] && typeof current.node[key] === 'object') queue.push({ node: current.node[key], depth: current.depth + 1, keyHint: key });
    }
  }
  return '';
}

function pickExternalId(json, entry, kind, works) {
  let value = pickText(json, ['awemeid', 'itemid', 'itemidstr', 'groupid', 'tweetid', 'tweetidstr', 'restid', 'feedid', 'objectid', 'exportid', 'noteid', 'postid', 'uid', 'userid', 'secuid', 'id']);
  if (!value) {
    try {
      const parsed = new URL(entry.url);
      for (const key of ['aweme_id', 'item_id', 'itemId', 'tweet_id', 'tweetId', 'id']) {
        const param = parsed.searchParams.get(key);
        if (param) { value = param; break; }
      }
    } catch (_) { /* 没有可用参数时保持为空 */ }
  }
  if (!value && kind === 'account_works' && works.length === 1) value = works[0].externalId || '';
  if (!value && kind === 'creator_metrics') value = findUserIdDeep(json);
  return value || '';
}

function normalizePayload(kind, json, entry, s) {
  const platform = s.platform;
  let works = [], comments = [], metrics = {}, worksHandle = '', count = 0;
  if (kind === 'account_works' || kind === 'channel_works') {
    const collected = collectWorks(json, platform);
    works = collected.items; worksHandle = collected.handle; count = works.length;
  } else if (kind === 'comments') {
    comments = collectComments(json); count = comments.length;
  } else if (kind === 'creator_metrics') {
    metrics = collectCreatorMetrics(json); count = Object.keys(metrics).length ? 1 : 0;
  }
  if (!count) return null;
  const payload = {
    sourceType: kind, platform, url: s.tabUrl, title: s.tabTitle || '',
    accountHandle: worksHandle || findHandleDeep(json),
    externalId: pickExternalId(json, entry, kind, works),
    works, comments, metrics,
    capturedAt: new Date().toISOString(),
    meta: {
      via: 'chrome-extension', trigger: s.trigger || 'popup',
      resourceType: entry.resourceType || '', endpoint: safeEndpoint(entry.url), httpStatus: entry.status || 0
    }
  };
  return { payload, count };
}
