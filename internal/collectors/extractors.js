// 生成文件：源文件为 MediaDesk-go 仓库内嵌的页面函数副本，由旧版桌面端自有实现同步生成。
// 同步方法：对源文件逐行去掉行首 export 后即为本文件（Go 侧以全局注册表方式暴露）。

// 创作者后台页面采集函数（MediaDesk 自有实现，在页面上下文运行）。
// 实现依据：各平台后台公开页面的DOM结构与页面自身接口的响应字段（选择器属于
// 平台页面事实）；采集流程（翻页确认、完整性校验、失败不落盘）为本项目自有规范。
// 每个导出函数自包含：宿主用 fn.toString() 序列化后注入页面执行，
// Chrome 扩展则整文件复用，因此禁止引用模块级辅助函数。
// 只读取已渲染内容与页面自身接口，不读取Cookie、不保存平台密码。

function scrollWorkList() {
  const scroller = document.querySelector('div[class*="list-scroll"]');
  if (scroller) {
    scroller.scrollTop = scroller.scrollHeight;
    return String(scroller.className).slice(0, 60);
  }
  window.scrollTo(0, document.body.scrollHeight);
  return 'window';
}

function clickDouyinNext() {
  const btn = document.querySelector('[aria-label="下一页"],[title="下一页"],[aria-label="Next Page"],[title="Next Page"],[class*="page-next"]');
  if (!btn) return false;
  const cls = `${String(btn.className)} ${String(btn.parentElement?.className || '')}`;
  if (btn.disabled || btn.getAttribute('aria-disabled') === 'true' || cls.includes('disabled'))
    return false;
  btn.click();
  return true;
}

function readDouyinPage() {
  const toCount = (value) => {
    if (value === null || value === undefined) return null;
    if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : NaN;
    return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  };
  const awemeFromCard = (card) => {
    const fiberKey = Object.keys(card).find((k) => k.startsWith('__reactFiber'));
    let node = fiberKey ? card[fiberKey] : undefined;
    for (let depth = 0; node && depth < 25; depth += 1, node = node.return) {
      const props = node.memoizedProps;
      if (!props) continue;
      const hit = Object.values(props).find(
        (v) => v !== null && typeof v === 'object' && 'aweme_id' in v && 'desc' in v,
      );
      if (hit) return hit;
    }
    return null;
  };
  const fallbackFromCard = (card) => {
    const anchor = card.querySelector('a[href*="/video/"],a[href*="/note/"]');
    const idMatch = anchor?.href?.match(/douyin\.com\/(?:video|note)\/(\d+)/);
    const lines = (card.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
    if (!idMatch || lines.length === 0) return null;
    const parse = (v) => {
      const m = String(v ?? '')
        .trim()
        .replace(/[,，]/g, '')
        .match(/^(\d+(?:\.\d+)?)\s*([万亿wW]?)$/);
      return m ? Math.round(Number(m[1]) * (m[2] === '亿' ? 1e8 : m[2] ? 1e4 : 1)) : null;
    };
    const metricByLabel = (pattern) => {
      for (let i = 0; i < lines.length; i += 1) {
        if (!pattern.test(lines[i])) continue;
        const parsed = parse(lines[i + 1]);
        if (parsed !== null) return parsed;
      }
      return null;
    };
    return {
      id: idMatch[1],
      title: lines[0].slice(0, 500),
      url: `https://www.douyin.com/video/${idMatch[1]}`,
      publishedAt: null,
      views: metricByLabel(/播放/),
      likes: metricByLabel(/点赞/),
      comments: metricByLabel(/评论/),
      favorites: metricByLabel(/收藏/),
      shares: metricByLabel(/转发|分享/),
      extra: {
        coverUrl: card.querySelector('img')?.src || null,
        durationSec: null,
        author: null,
        desc: lines.join(' '),
      },
    };
  };
  const pagerState = () => {
    const btn = document.querySelector('[aria-label="下一页"],[title="下一页"],[aria-label="Next Page"],[title="Next Page"],[class*="page-next"]');
    const totalBox = document.querySelector(
      '[class*="pagination"],[class*="page-item"],[class*="list-header"]',
    );
    const totalText = totalBox ? String(totalBox.innerText || '') : '';
    const totalMatch = totalText.match(/共\s*(\d+)\s*(?:条|个)/);
    const nextDisabled =
      !!btn &&
      (btn.disabled ||
        btn.getAttribute('aria-disabled') === 'true' ||
        `${String(btn.className)} ${String(btn.parentElement?.className || '')}`.includes(
          'disabled',
        ));
    return { hasPager: !!btn, nextDisabled, total: totalMatch ? Number(totalMatch[1]) : null };
  };

  const visibleText = document.body?.innerText || '';
  const cards = Array.from(document.querySelectorAll('[class*=video-card-]'));
  if (cards.length === 0) {
    if (/扫码登录|登录后查看|请先登录/.test(visibleText))
      return { error: '抖音登录状态已失效，请在采集窗口重新登录' };
    if (/暂无作品|暂无视频|还没有作品/.test(visibleText))
      return { videos: [], signature: 'empty', finished: true };
    return null;
  }

  const videos = [];
  const seenIds = [];
  for (const card of cards) {
    const aweme = awemeFromCard(card);
    if (!aweme || !/^\d+$/.test(String(aweme.aweme_id))) {
      const fallback = fallbackFromCard(card);
      if (!fallback) return { error: '抖音作品卡片结构已变化，无法读取指标' };
      seenIds.push(fallback.id);
      videos.push(fallback);
      continue;
    }
    const workId = String(aweme.aweme_id);
    seenIds.push(workId);
    const publishedSec = Number(aweme.publish_time || aweme.create_time);
    if (aweme.status?.in_reviewing || publishedSec * 1000 > Date.now()) continue;
    const stats = aweme.statistics;
    if (!stats || typeof stats !== 'object')
      return { error: '抖音作品指标未读到（统计字段缺失）' };
    const views = toCount(stats.play_count);
    const likes = toCount(stats.digg_count);
    const comments = toCount(stats.comment_count);
    const favorites = toCount(stats.collect_count);
    const shares = toCount(stats.share_count);
    const allMetrics = [views, likes, comments, favorites, shares];
    if (
      allMetrics.every((v) => v === null) ||
      allMetrics.some((v) => v !== null && !Number.isSafeInteger(v))
    )
      return { error: '抖音作品指标格式已变化' };
    videos.push({
      id: workId,
      title: String(aweme.item_title || aweme.desc || workId),
      url: `https://www.douyin.com/video/${workId}`,
      publishedAt:
        Number.isFinite(publishedSec) && publishedSec > 0
          ? new Date(publishedSec * 1000).toISOString()
          : null,
      views,
      likes,
      comments,
      favorites,
      shares,
      extra: {
        coverUrl:
          aweme.video?.cover?.url_list?.[0] || aweme.video?.origin_cover?.url_list?.[0] || null,
        durationSec: aweme.video?.duration ? Math.round(aweme.video.duration / 1000) : null,
        author: aweme.author?.nickname || null,
        authorUid: aweme.author?.unique_id || aweme.author?.uid || null,
        desc: aweme.desc || '',
      },
    });
  }

  const pager = pagerState();
  const signature = [...new Set(seenIds)].join(',');
  const reachedEndByText = /没有更多|全部加载完成|到底了/.test(visibleText);
  if (!pager.hasPager) {
    const reachedTotal = pager.total !== null && pager.total <= signature.split(',').filter(Boolean).length;
    return {
      videos,
      signature,
      scroll: true,
      finished: reachedEndByText || reachedTotal,
    };
  }
  return { videos, signature, finished: pager.nextDisabled };
}

function clickXhsNext() {
  const findPager = () =>
    Array.from(document.querySelectorAll('button,[role="button"],a')).find((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return false;
      const label = el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || '';
      return /下一页|next page/i.test(label) || /btn-next|pagination-next|next-page/.test(String(el.className));
    });
  const pagerDisabled = (el) =>
    el.disabled ||
    el.getAttribute('aria-disabled') === 'true' ||
    String(el.className).includes('disabled');
  const btn = findPager();
  if (!btn || pagerDisabled(btn)) return false;
  btn.click();
  return true;
}

function xhsScroll() {
  let host = document.querySelector('.note-card')?.parentElement;
  while (host) {
    const style = getComputedStyle(host);
    if (/auto|scroll/.test(style.overflowY) && host.scrollHeight > host.clientHeight) break;
    host = host.parentElement;
  }
  if (host) host.scrollTop = host.scrollHeight;
  else window.scrollTo(0, Math.max(document.body.scrollHeight, document.documentElement.scrollHeight));
  return true;
}

function readXhsPage() {
  const findPager = () =>
    Array.from(document.querySelectorAll('button,[role="button"],a')).find((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return false;
      const label = el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || '';
      return /下一页|next page/i.test(label) || /btn-next|pagination-next|next-page/.test(String(el.className));
    });
  const pagerDisabled = (el) =>
    el.disabled ||
    el.getAttribute('aria-disabled') === 'true' ||
    String(el.className).includes('disabled');
  const noteIdOf = (card) => {
    try {
      const raw = card.getAttribute('data-impression');
      return JSON.parse(raw)?.noteTarget?.value?.noteId || '';
    } catch {
      return '';
    }
  };
  const visibleText = document.body?.innerText || '';
  const cards = Array.from(document.querySelectorAll('.note-card'));
  const pager = findPager();
  if (
    /\/login(?:[/?#]|$)/.test(location.href) ||
    (cards.length === 0 && /扫码登录|手机号登录|验证码登录/.test(visibleText))
  )
    return {
      error: '小红书登录状态已失效，请重新登录',
      cards: [],
      next: false,
      ended: false,
      endText: false,
      empty: false,
      total: null,
    };
  const totalMatch = visibleText.match(/共\s*(\d+)\s*(?:条|篇)|全部\s*(\d+)/);
  return {
    cards: cards.map((card) => ({
      id: noteIdOf(card),
      title: ((card.querySelector('.note-card__title') || {}).innerText || '').trim(),
      unpublished: /审核中|审核未通过|定时发布|笔记未通过|未发布|草稿|已删除/.test(
        card.innerText || '',
      ),
      time: ((card.innerText || '').match(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/) || [])[0] || '',
      stats: Array.from(card.querySelectorAll('.note-card__stat')).map((el) =>
        el.innerText.trim(),
      ),
      coverUrl: card.querySelector('img')?.src || null,
    })),
    next: pager !== undefined,
    ended: pager !== undefined && pagerDisabled(pager),
    endText: /没有更多了|暂无更多|已全部加载|已经到底|已到底/.test(visibleText),
    empty: /暂无笔记|还没有发布|暂无内容|暂无数据/.test(visibleText),
    total: totalMatch ? Number(totalMatch[1] ?? totalMatch[2]) : null,
  };
}

async function bilibiliFetchPage(pn, ps) {
  const endpoint = new URL('/x/web/archives', location.href);
  endpoint.searchParams.set('status', 'pubed');
  endpoint.searchParams.set('pn', String(pn));
  endpoint.searchParams.set('ps', String(ps));
  endpoint.searchParams.set('coop', '1');
  try {
    const resp = await fetch(endpoint.toString(), {
      credentials: 'include',
      signal: AbortSignal.timeout(15000),
    });
    if (!resp.ok) return { error: `HTTP ${resp.status}` };
    return { body: await resp.json() };
  } catch (err) {
    return { error: err?.message || '请求失败' };
  }
}

async function bilibiliNavUid() {
  try {
    const resp = await fetch('/x/web-interface/nav', { credentials: 'include' });
    const payload = await resp.json();
    const mid = payload?.data?.mid;
    const loggedIn = payload?.code === 0 && payload?.data?.isLogin === true;
    return loggedIn && (typeof mid === 'string' || Number.isSafeInteger(mid)) ? String(mid) : '';
  } catch {
    return '';
  }
}

function readChannelsPage() {
  const parseCount = (value) => {
    const m = String(value ?? '')
      .trim()
      .replace(/[,，]/g, '')
      .match(/^(\d+(?:\.\d+)?)\s*([万亿wW]?)$/);
    return m ? Math.round(Number(m[1]) * (m[2] === '亿' ? 1e8 : m[2] ? 1e4 : 1)) : null;
  };
  const roots = [document];
  for (let i = 0; i < roots.length; i += 1) {
    for (const host of roots[i].querySelectorAll('wujie-app')) {
      if (host.shadowRoot) roots.push(host.shadowRoot);
    }
  }
  const labelRules = [
    ['views', /^(播放|播放量|观看量?)$/],
    ['likes', /^(点赞|获赞)$/],
    ['comments', /^(评论|评论量?)$/],
    ['shares', /^(转发|转发量?|分享|分享量?)$/],
  ];
  let followers = null;
  let loginHint = false;
  const pickCover = (card) => {
    const usable = (raw) => {
      const value = String(raw || '').trim();
      return value && !value.startsWith('data:') ? value : '';
    };
    for (const img of card.querySelectorAll('img')) {
      const src = usable(img.currentSrc || img.src || img.getAttribute('data-src') || img.getAttribute('data-original'));
      if (src) return src;
    }
    for (const video of card.querySelectorAll('video[poster]')) {
      const poster = usable(video.getAttribute('poster'));
      if (poster) return poster;
    }
    for (const el of card.querySelectorAll('[style*="background"]')) {
      const m = (el.getAttribute('style') || '').match(/url\(["']?([^"')]+)["']?\)/);
      const bg = m ? usable(m[1]) : '';
      if (bg) return bg;
    }
    return null;
  };
  const rows = [];
  const texts = [];
  for (const root of roots) {
    const rootText = root.body?.innerText || root.host?.innerText || root.textContent || '';
    texts.push(rootText);
    if (/扫码登录|请登录|登录后查看/.test(rootText)) loginHint = true;
    const lines = rootText.split(/\n/).map((s) => s.trim()).filter(Boolean);
    if (followers === null) {
      for (let i = 0; i + 1 < lines.length; i += 1) {
        if (/^(总粉丝数?|粉丝总数|关注者总数|累计粉丝数?)$/.test(lines[i])) {
          const parsed = parseCount(lines[i + 1]);
          if (parsed !== null) {
            followers = parsed;
            break;
          }
        }
      }
    }
    for (const card of root.querySelectorAll('.post-feed-item')) {
      if (rows.length >= 1000) break;
      if (!card.getClientRects().length) continue;
      const cardLines = (card.innerText || '').split(/\n/).map((s) => s.trim()).filter(Boolean);
      if (!cardLines[0]) continue;
      const row = {
        id: null,
        title: cardLines[0].slice(0, 500),
        url: card.querySelector('a[href^="https://"]')?.href || null,
        publishedAt: null,
        views: null,
        likes: null,
        comments: null,
        favorites: null,
        shares: null,
        extra: {},
      };
      for (let i = 0; i < cardLines.length; i += 1) {
        for (const [key, pattern] of labelRules) {
          if (!pattern.test(cardLines[i])) continue;
          const parsed = parseCount(cardLines[i + 1]);
          if (parsed !== null) row[key] = parsed;
        }
      }
      const cover = pickCover(card);
      if (cover) row.extra = { coverUrl: cover };
      rows.push(row);
    }
  }
  const joined = texts.join('\n');
  if (rows.length === 0 && loginHint) return { error: '视频号登录状态已失效，请重新登录' };
  return {
    rows,
    followers,
    signature: rows.map((r) => r.title).join('|'),
    finished: /没有更多|全部加载完成|到底了/.test(joined),
    empty: rows.length === 0 && /暂无作品|暂无视频|还没有发布|暂无内容/.test(joined),
  };
}

function readBenchmarkPage(expectedPath, origin) {
  if (location.origin !== origin || location.pathname.replace(/\/$/, '') !== expectedPath)
    return { rows: [], followers: null, signature: '' };
  const parseCount = (value) => {
    const m = String(value ?? '')
      .trim()
      .replace(/[,，]/g, '')
      .match(/^(\d+(?:\.\d+)?)\s*([万亿wW]?)$/);
    return m ? Math.round(Number(m[1]) * (m[2] === '亿' ? 1e8 : m[2] ? 1e4 : 1)) : null;
  };
  const roots = [document];
  for (let i = 0; i < roots.length; i += 1) {
    for (const host of roots[i].querySelectorAll('wujie-app')) {
      if (host.shadowRoot) roots.push(host.shadowRoot);
    }
  }
  let followers = null;
  const rows = [];
  for (const root of roots) {
    if (rows.length >= 1000) break;
    const rootText = root.body?.innerText || root.host?.innerText || root.textContent || '';
    if (followers === null) {
      const m = rootText.match(/([\d,.]+\s*[万亿wW]?)\s*(?:位粉丝|粉丝|关注者)/);
      if (m) followers = parseCount(m[1]);
    }
    for (const anchor of root.querySelectorAll('[data-e2e="user-post-list"] a[href]')) {
      if (rows.length >= 1000) break;
      if (!anchor.getClientRects().length) continue;
      const m = anchor.href.match(/^https:\/\/www\.douyin\.com\/(video|note)\/(\d+)(?:[/?#]|$)/);
      if (!m) continue;
      const title = (
        anchor.querySelector('[class*="title"]')?.textContent ||
        anchor.querySelector('img[alt]')?.alt ||
        anchor.innerText ||
        ''
      )
        .split(/\n/)
        .map((s) => s.trim())
        .filter(Boolean)[0];
      if (!title) continue;
      const likeEl = anchor.querySelector('[data-e2e="video-like-count"]');
      rows.push({
        id: m[2],
        title: title.slice(0, 500),
        url: `https://www.douyin.com/${m[1]}/${m[2]}`,
        publishedAt: null,
        views: null,
        likes: likeEl ? parseCount(likeEl.textContent) : null,
        comments: null,
        favorites: null,
        shares: null,
        extra: {},
      });
    }
  }
  return { rows, followers, signature: rows.map((r) => r.id).join(',') };
}

async function bilibiliFollowersFetch() {
  const fetchJson = (path) =>
    fetch(path, { credentials: 'include' })
      .then((r) => r.json())
      .catch(() => null);
  const dayString = (millis) => {
    const d = new Date(millis);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${mm}-${dd}`;
  };
  const [stat, graph] = await Promise.all([
    fetchJson('/x/web/index/stat'),
    fetchJson('/x/web/data/v2/overview/stat/graph?period=2&s_locale=zh_CN&type=fan'),
  ]);
  const total = stat?.data?.total_fans;
  if (typeof total !== 'number') return null;
  return {
    total,
    todayNet: stat.data.incr_fans || 0,
    history: (graph?.data?.tendency || []).map((point) => ({
      day: dayString(point.date_key * 1000),
      net: point.total_inc,
    })),
  };
}

async function douyinFollowersFetch() {
  try {
    const resp = await fetch('/web/api/media/user/info/', { credentials: 'include' });
    const payload = await resp.json();
    const total = payload?.user?.follower_count;
    return typeof total === 'number' ? { total, history: [] } : null;
  } catch {
    return null;
  }
}

async function xhsFollowersFetch() {
  try {
    const resp = await fetch('/api/galaxy/creator/data/fans/overall_new', {
      credentials: 'include',
    });
    const payload = await resp.json();
    const thirty = payload?.data?.thirty;
    if (!thirty || typeof thirty.fans_count !== 'number') return null;
    const byDate = (list) =>
      (list || []).reduce((acc, item) => ({ ...acc, [item.date]: item.count }), {});
    const rises = byDate(thirty.rise_fans_list);
    const leaves = byDate(thirty.leave_fans_list);
    return {
      total: thirty.fans_count,
      history: (thirty.fans_list || []).map((item) => ({
        day: item.date,
        total: item.count,
        gain: rises[item.date] ?? null,
        loss: leaves[item.date] ?? null,
      })),
    };
  } catch {
    return null;
  }
}

function channelsFollowersText() {
  const shadow = document.querySelector('wujie-app')?.shadowRoot;
  if (!shadow) return '';
  const walker = document.createTreeWalker(shadow, NodeFilter.SHOW_TEXT);
  const parts = [];
  let current;
  while ((current = walker.nextNode()) !== null) {
    const parentTag = current.parentElement?.tagName || '';
    if (parentTag === 'STYLE' || parentTag === 'SCRIPT') continue;
    const text = current.textContent.trim().replace(/\s+/g, ' ');
    if (text) parts.push(text);
  }
  return parts.join(' | ');
}

function youtubeFollowersText() {
  return document.body?.innerText || '';
}

function xFollowersText() {
  const anchor = document.querySelector('a[href$="/verified_followers"],a[href$="/followers"]');
  return anchor?.innerText || '';
}

function detectHumanGate() {
  const isVisible = (el) => {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || '1') === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const hostPath = `${location.hostname}${location.pathname}`;
  if (/(\/login|\/signin|\/passport|\/sso|\/verify|\/captcha|\/challenge|\/security|passport\.|login\.|accounts\.google\.com)/i.test(hostPath)) {
    return { blocked: true, reason: '页面跳转到登录/验证页' };
  }
  const captchaFrame = Array.from(document.querySelectorAll('iframe')).some((frame) => {
    if (!isVisible(frame)) return false;
    const marker = `${frame.src} ${frame.id} ${frame.className} ${frame.title}`;
    return /captcha|verify|geetest|recaptcha|hcaptcha|slide/i.test(marker);
  });
  if (captchaFrame) return { blocked: true, reason: '页面存在可见验证码组件' };
  if (/Just a moment|Attention Required|安全验证|人机验证|Verify you are human|访问受限|风控校验/i.test(document.title || '')) {
    return { blocked: true, reason: '页面标题命中安全验证' };
  }
  const modalTexts = [];
  const dialogNodes = new Set(Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"]')));
  for (const node of document.querySelectorAll('body *')) {
    const style = window.getComputedStyle(node);
    if (style.position !== 'fixed' && style.position !== 'absolute') continue;
    const z = Number.parseInt(style.zIndex || '0', 10);
    if (!Number.isFinite(z) || z < 1000) continue;
    const rect = node.getBoundingClientRect();
    if (rect.width <= 120 || rect.height <= 80) continue;
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    if (Math.abs(centerX - window.innerWidth / 2) > window.innerWidth * 0.25) continue;
    if (Math.abs(centerY - window.innerHeight / 2) > window.innerHeight * 0.25) continue;
    dialogNodes.add(node);
  }
  for (const node of dialogNodes) {
    if (!isVisible(node)) continue;
    const text = (node.innerText || node.textContent || '').trim();
    if (text) modalTexts.push(text);
  }
  const modalText = modalTexts.join('\n');
  if (modalText && /滑块|拖动下方拼图|请完成安全验证|点选文字|人机校验|验证码验证/.test(modalText)) {
    return { blocked: true, reason: '页面弹出安全验证弹窗' };
  }
  const positiveContent =
    document.querySelectorAll(
      '[class*=video-card-], .note-card, .post-feed-item, ytcp-video-row, article',
    ).length > 0;
  const bodyText = document.body?.innerText || '';
  if (
    modalText &&
    !positiveContent &&
    bodyText.length < 180 &&
    /扫码登录|请先登录|登录后查看/.test(modalText)
  ) {
    return { blocked: true, reason: '页面仅有登录弹窗且无正文' };
  }
  return { blocked: false, reason: '' };
}

function readYoutubeWorks() {
  const rows = Array.from(document.querySelectorAll('ytcp-video-row')).map((row) => {
    const anchor = row.querySelector('a[href*="/video/"]');
    const href = anchor?.href || '';
    const idMatch = href.match(/\/video\/([\w-]+)/) || href.match(/[?&]v=([\w-]+)/);
    const title = ((row.querySelector('#video-title') || {}).innerText || '').trim();
    const cell = (name) => ((row.querySelector('.tablecell-' + name) || {}).innerText || '').trim();
    const img = row.querySelector('img');
    return {
      id: idMatch ? idMatch[1] : null,
      title,
      url: href || null,
      views: cell('views'),
      likes: cell('likes'),
      comments: cell('comments'),
      coverUrl: img?.src || null,
      publishedText: ((row.querySelector('#video-date') || {}).innerText || '').trim(),
    };
  }).filter((r) => r.title.length > 0);
  return { rows, signature: rows.map((r) => r.id || r.title).join(',') };
}

function readXWorks() {
  const rows = Array.from(document.querySelectorAll('article')).map((article) => {
    const statusLink = article.querySelector('a[href*="/status/"]');
    const href = statusLink?.href || '';
    const idMatch = href.match(/\/status\/(\d+)/);
    const timeEl = article.querySelector('time');
    const group = article.querySelector('[role="group"][aria-label]');
    const text = (article.innerText || '').trim().split('\n').filter(Boolean).slice(0, 3).join(' ');
    const img = article.querySelector('img[src*="media"]') || article.querySelector('img');
    return {
      id: idMatch ? idMatch[1] : null,
      title: text.slice(0, 500),
      url: href || null,
      publishedAt: timeEl?.getAttribute('datetime') || null,
      label: group ? group.getAttribute('aria-label') : null,
      coverUrl: img?.src || null,
    };
  }).filter((r) => r.title.length > 0);
  return { rows, signature: rows.map((r) => r.id || r.title).join(',') };
}


function benchmarkDouyinRaw() {
  const txt = (el) => (el && el.innerText ? el.innerText : '').trim();
  const q = (selector) => document.querySelector(selector);
  const all = (selector) => Array.from(document.querySelectorAll(selector));
  let nickname = txt(q('[data-e2e="user-title"]')) || txt(q('h1')) || document.title.replace(/\s*-\s*抖音.*$/, '').replace(/的抖音$/, '');
  const bio = txt(q('[data-e2e="user-desc"]')) || txt(q('.user-desc')) || '';
  const stats = txt(q('[data-e2e="user-info"]')) || txt(q('.user-info')) || txt(document.body).slice(0, 800);
  const avatarEl = q('[data-e2e="user-avatar"] img') || q('.avatar img') || q('img');
  const numberFromNode = (node) => {
    const spans = Array.from(node.querySelectorAll('span'));
    for (const span of spans) {
      const value = txt(span);
      if (/^[\d.,]+\s*[万亿wW]?$/.test(value)) return value;
    }
    const raw = txt(node);
    const bare = raw.match(/(?:^|\s)([\d.,]+\s*[万亿wW]?)(?:\s|$)/);
    return bare ? bare[1] : '';
  };
  const seen = new Set();
  const works = [];
  const postRoots = all('[data-e2e="user-post-item"]').concat(all('[data-e2e="user-post-list"]'));
  const anchorPool = [];
  for (const root of postRoots) for (const anchor of root.querySelectorAll('a[href*="/video/"]')) anchorPool.push(anchor);
  const badgeRe = /^(置顶|已置顶|共创|合集|短剧|广告|直播回放|昨天|前天|\d+(?:\.\d+)?\s*[万亿wW]?|\d+\s*(?:分钟|小时|天|周)前)$/;
  const pickDouyinTitle = (a, card, anchorText, cardText) => {
    const lines = (t) => (t || '').split('\n').map((s) => s.trim()).filter((s) => s && !badgeRe.test(s));
    const pool = [];
    const titleNode = a.querySelector('[class*="title"], [data-e2e*="title"]') || (card && card.querySelector('[class*="title"], [data-e2e*="title"]'));
    if (titleNode) pool.push(...lines(txt(titleNode)));
    const altImg = a.querySelector('img[alt]') || (card && card.querySelector('img[alt]'));
    if (altImg && (altImg.getAttribute('alt') || '').trim()) pool.push(altImg.getAttribute('alt').trim());
    pool.push(...lines(anchorText));
    pool.push(...lines(cardText));
    return pool.reduce((best, cur) => (cur.length > best.length ? cur : best), '');
  };
  for (const anchor of anchorPool) {
    const href = anchor.href;
    if (!href || seen.has(href)) continue;
    seen.add(href);
    const card = anchor.closest('[data-e2e="user-post-item"]') || anchor.closest('li') || anchor.parentElement;
    const cardText = txt(card);
    const title = pickDouyinTitle(anchor, card, txt(anchor), cardText);
    if (!title) continue;
    const likeNode = card ? card.querySelector('[data-e2e*="like"], [class*="like"], [class*="digg"]') : null;
    const likesText = likeNode ? numberFromNode(likeNode) : numberFromNode(card || anchor);
    const dateMatch = cardText.match(/(\d+\s*(?:分钟|小时|天|周)前|昨天|前天|\d{1,2}月\d{1,2}日)/);
    const img = anchor.querySelector('img') || (card && card.querySelector('img'));
    works.push({ url: href, title, likesText, coverUrl: img ? img.src : null, publishedText: dateMatch ? dateMatch[1] : '' });
    if (works.length >= 60) break;
  }
  let renderFollowers = null;
  let renderLikes = null;
  try {
    const script = document.querySelector('script#RENDER_DATA');
    if (script) {
      const data = JSON.parse(decodeURIComponent(script.textContent || '{}'));
      const user = data && data.app && data.app.user ? data.app.user : null;
      if (user) {
        renderFollowers = user.followerCount ?? null;
        renderLikes = user.totalFavorited ?? null;
      }
    }
  } catch (e) { }
  return {
    pageUrl: location.href,
    nickname,
    bio,
    avatarUrl: avatarEl ? avatarEl.src : null,
    statsText: stats,
    renderFollowers,
    renderLikes,
    works
  };
}

function benchmarkXhsRaw() {
  const txt = (el) => (el && el.innerText ? el.innerText : '').trim();
  const q = (selector) => document.querySelector(selector);
  const all = (selector) => Array.from(document.querySelectorAll(selector));
  let nickname = txt(q('.user-name')) || txt(q('.user-nickname')) || txt(q('h1')) || document.title.replace(/\s*-\s*小红书.*$/, '').replace(/的小红书$/, '');
  const bio = txt(q('.user-desc')) || txt(q('.user-bio')) || '';
  const stats = txt(q('.user-interactions')) || txt(q('.user-info')) || txt(document.body).slice(0, 800);
  const avatarEl = q('.avatar img') || q('.user-avatar img') || q('img');
  let stateUser = null;
  try {
    const state = window.__INITIAL_STATE__;
    if (state && state.user) {
      stateUser = {
        nickname: state.user.nickname || state.user.nickName || '',
        avatarUrl: state.user.image || state.user.avatar || null,
        bio: state.user.desc || '',
        fans: state.user.fans ?? null,
        liked: state.user.liked ?? state.user.likedCount ?? null,
        notes: state.user.notes ?? null
      };
    }
  } catch (e) { stateUser = null; }
  const seen = new Set();
  const works = [];
  for (const anchor of all('a[href*="/explore/"], a[href*="/discovery/item/"]')) {
    const href = anchor.href;
    if (!href || seen.has(href)) continue;
    seen.add(href);
    const card = anchor.closest('section') || anchor.closest('li') || anchor.parentElement;
    const cardText = txt(card);
    const title = (txt(anchor).split('\n').map((line) => line.trim()).filter(Boolean)[0] || cardText.split('\n').map((line) => line.trim()).filter(Boolean)[0] || (anchor.querySelector('img') ? anchor.querySelector('img').alt : ''));
    if (!title) continue;
    const likeNode = card ? (card.querySelector('.like-wrapper .count') || card.querySelector('.count') || card.querySelector('[class*="like"]')) : null;
    const likeText = likeNode ? txt(likeNode) : '';
    const likesText = /^[\d.,]+\s*[万亿wW]?$/.test(likeText)
      ? likeText
      : (cardText.match(/([\d.,]+\s*[万亿wW]?)/) || [])[1] || '';
    const dateMatch = cardText.match(/(\d+\s*(?:分钟|小时|天|周)前|昨天|前天|\d{1,2}-\d{1,2})/);
    const img = anchor.querySelector('img') || (card && card.querySelector('img'));
    works.push({ url: href, title, likesText, coverUrl: img ? img.src : null, publishedText: dateMatch ? dateMatch[1] : '' });
    if (works.length >= 60) break;
  }
  return {
    pageUrl: location.href,
    nickname: (stateUser && stateUser.nickname) || nickname,
    bio: (stateUser && stateUser.bio) || bio,
    avatarUrl: (stateUser && stateUser.avatarUrl) || (avatarEl ? avatarEl.src : null),
    statsText: stats,
    stateFans: stateUser ? stateUser.fans : null,
    stateLiked: stateUser ? stateUser.liked : null,
    works
  };
}

function benchmarkBilibiliSpaceRaw() {
  const txt = (el) => (el && el.innerText ? el.innerText : '').trim();
  const q = (selector) => document.querySelector(selector);
  const all = (selector) => Array.from(document.querySelectorAll(selector));
  const nickname = txt(q('.nickname')) || txt(q('h1')) || document.title.replace(/\s*-\s*哔哩哔哩.*$/, '');
  const bio = txt(q('.sign')) || txt(q('.user-sign')) || '';
  const stats = txt(q('.n-statistics')) || txt(q('.user-statistics')) || txt(document.body).slice(0, 800);
  const avatarEl = q('.bili-avatar img') || q('.avatar img') || q('img');
  const seen = new Set();
  const works = [];
  for (const anchor of all('a[href*="/video/BV"]')) {
    const href = anchor.href;
    if (!href || seen.has(href)) continue;
    seen.add(href);
    const bvid = (href.match(/\/video\/(BV[0-9A-Za-z]+)/) || [])[1] || '';
    const card = anchor.closest('.bili-video-card') || anchor.closest('li') || anchor.parentElement;
    const cardText = txt(card);
    const title = (txt(anchor).split('\n').map((line) => line.trim()).filter(Boolean)[0] || cardText.split('\n').map((line) => line.trim()).filter(Boolean)[0] || '');
    if (!title || !bvid) continue;
    const viewMatch = cardText.match(/([\d.,]+\s*[万亿wW]?)\s*(?:播放|观看)/);
    const commentMatch = cardText.match(/([\d.,]+\s*[万亿wW]?)\s*(?:评论|弹幕)/);
    const durationMatch = cardText.match(/(\d{1,2}:\d{2}(?::\d{2})?)/);
    const dateMatch = cardText.match(/(\d+\s*(?:分钟|小时|天|周)前|昨天|前天|\d{4}-\d{1,2}-\d{1,2})/);
    const img = anchor.querySelector('img') || (card && card.querySelector('img'));
    works.push({ bvid, title, coverUrl: img ? img.src : null, publishedText: dateMatch ? dateMatch[1] : '', viewsText: viewMatch ? viewMatch[1] : '', commentsText: commentMatch ? commentMatch[1] : '', durationText: durationMatch ? durationMatch[1] : '' });
    if (works.length >= 60) break;
  }
  return { pageUrl: location.href, nickname, bio, avatarUrl: avatarEl ? avatarEl.src : null, statsText: stats, works };
}


function readTikTokWorks() {
  const txt = (el) => (el && el.innerText ? el.innerText : '').trim();
  if (/login|sign\s*in/i.test(location.pathname)) {
    return { error: '请先在专用窗口登录 TikTok Studio 后再同步作品。', items: [] };
  }
  const items = [];
  const seen = new Set();
  const rows = Array.from(document.querySelectorAll('tr, [role="row"], [data-e2e*="video-item"], [class*="video-row"]'));
  for (const row of rows) {
    const linkEl = row.querySelector('a[href*="/video/"], a[href*="/tiktokstudio/analytics/"]');
    const href = linkEl ? linkEl.href : '';
    const idMatch = href.match(/\/(?:video|analytics)\/(\d{8,})/);
    const id = idMatch ? idMatch[1] : '';
    const rowText = txt(row);
    if (!id && !rowText) continue;
    const key = id || href || rowText.slice(0, 60);
    if (seen.has(key)) continue;
    seen.add(key);
    const lines = rowText.split('\n').map((s) => s.trim()).filter(Boolean);
    const title = (linkEl && txt(linkEl)) || lines[0] || '';
    if (!title) continue;
    const nums = lines.filter((l) => /^[\d.,]+\s*[KkMmBb万亿]?$/.test(l));
    const dateLine = lines.find((l) => /\d{4}-\d{2}-\d{2}|[A-Z][a-z]{2}\s+\d{1,2},\s+\d{4}/.test(l)) || '';
    items.push({
      id,
      title: title.slice(0, 140),
      url: href,
      publishedText: dateLine,
      viewsText: nums[0] || '',
      likesText: nums[1] || '',
      commentsText: nums[2] || '',
      sharesText: nums[3] || '',
    });
    if (items.length >= 100) break;
  }
  return { error: '', items };
}

globalThis.__mediadeskExtractors = {scrollWorkList, clickDouyinNext, readDouyinPage, clickXhsNext, xhsScroll, readXhsPage, bilibiliFetchPage, bilibiliNavUid, readChannelsPage, readBenchmarkPage, bilibiliFollowersFetch, douyinFollowersFetch, xhsFollowersFetch, channelsFollowersText, youtubeFollowersText, xFollowersText, detectHumanGate, readYoutubeWorks, readXWorks, readTikTokWorks, benchmarkDouyinRaw, benchmarkXhsRaw, benchmarkBilibiliSpaceRaw};
