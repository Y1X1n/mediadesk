#!/usr/bin/env node
/**
 * v6.1 实网热点冒烟：直接导入构建后的 adapters.js，真实联网校验 12 个国内源。
 * 硬性要求：12 个国内源全部成功，且每个源 >= 5 条标题非空、URL 合法（https://...）。
 * HN / GitHub Trending 只打印连通状态，网络代理受限时 SKIP/WARN 不阻塞国内 12 源门禁。
 */
import {
  fetchBaiduHot,
  fetchBilibiliHot,
  fetchBilibiliSearchHot,
  fetchDouyinHot,
  fetchGithubTrending,
  fetchHackerNews,
  fetchIthomeRss,
  fetchJuejinHot,
  fetchKr36Flash,
  fetchSspaiRss,
  fetchThepaperHot,
  fetchToutiaoHot,
  fetchWeiboHot,
  fetchZhihuHot,
} from '../packages/server/dist/hotspot/adapters.js';

const now = new Date();

const DOMESTIC = [
  { id: 'zhihu_hot', name: '知乎热榜', run: () => fetchZhihuHot() },
  { id: 'douyin_hot', name: '抖音热榜', run: () => fetchDouyinHot() },
  { id: 'bilibili_hot', name: 'B站热门', run: () => fetchBilibiliHot() },
  { id: 'bilibili_search', name: 'B站热搜', run: () => fetchBilibiliSearchHot() },
  { id: 'weibo_hot', name: '微博热搜', run: () => fetchWeiboHot() },
  { id: 'baidu_hot', name: '百度热搜', run: () => fetchBaiduHot() },
  { id: 'toutiao_hot', name: '今日头条热榜', run: () => fetchToutiaoHot() },
  { id: 'kr36_flash', name: '36氪快讯', run: () => fetchKr36Flash() },
  { id: 'thepaper_hot', name: '澎湃热榜', run: () => fetchThepaperHot() },
  { id: 'juejin_hot', name: '掘金热榜', run: () => fetchJuejinHot() },
  { id: 'ithome_rss', name: 'IT之家资讯', run: () => fetchIthomeRss(now) },
  { id: 'sspai_rss', name: '少数派', run: () => fetchSspaiRss(now) },
];

function validUrl(value) {
  return typeof value === 'string' && /^https:\/\/\S+/i.test(value);
}

async function runOne(source, index) {
  const startedAt = Date.now();
  try {
    const items = await source.run();
    const elapsed = Date.now() - startedAt;
    const valid = items.filter((item) => item.title.trim().length > 0 && validUrl(item.url));
    const first = valid[0];
    const ok = valid.length >= 5;
    console.log(
      `[${ok ? 'PASS' : 'FAIL'}] #${String(index + 1).padStart(2, '0')} ${source.id.padEnd(16)} ${String(elapsed).padStart(5)}ms  条数=${String(valid.length).padStart(3)}  首条=${first ? JSON.stringify(first.title).slice(0, 60) : '—'}`,
    );
    if (first) {
      console.log(`         URL: ${first.url}`);
    }
    return { ...source, ok, count: valid.length, elapsed, error: ok ? null : '有效条目少于 5 条' };
  } catch (error) {
    const elapsed = Date.now() - startedAt;
    const message = error instanceof Error ? error.message : String(error);
    console.log(`[FAIL] #${String(index + 1).padStart(2, '0')} ${source.id.padEnd(16)} ${String(elapsed).padStart(5)}ms  错误=${message}`);
    return { ...source, ok: false, count: 0, elapsed, error: message };
  }
}

async function runPool(sources, concurrency = 5) {
  const results = new Array(sources.length);
  let cursor = 0;
  const worker = async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      const source = sources[index];
      if (source === undefined) return;
      results[index] = await runOne(source, index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, sources.length) }, () => worker()));
  return results;
}

async function optionalCheck(id, run) {
  const startedAt = Date.now();
  try {
    const items = await run();
    const elapsed = Date.now() - startedAt;
    console.log(
      `[OK]   ${id.padEnd(16)} ${String(elapsed).padStart(5)}ms  条数=${items.length}  首条=${items[0] ? JSON.stringify(items[0].title).slice(0, 60) : '—'}`,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(`[WARN/SKIP] ${id.padEnd(16)} 网络代理受限或接口暂不可用：${message}`);
    if (/域名解析到内网地址|127\.0\.0\.1/.test(message)) {
      console.log(
        '           提示：本机 hosts 将该域名指向 127.0.0.1（本机屏蔽），SSRF 防护已正确拦截；这是刻意配置，不做绕过。',
      );
    } else if (/certificate|CERT|fetch failed|timeout|ETIMEDOUT|ECONNRESET/i.test(message)) {
      console.log(
        '           提示：本机 TLS/代理拦截可能导致 Node 直连失败；可先启动专用 Chromium（继承 Windows 系统代理）后重跑。',
      );
    }
  }
}

console.log('=== MediaDesk v6.1 实网热点冒烟（12 个国内源强门禁）===');
console.log(`开始时间：${now.toISOString()}\n`);

const domesticResults = await runPool(DOMESTIC, 5);

console.log('\n=== 非国内源连通性（不阻塞门禁）===');
await optionalCheck('hackernews', () => fetchHackerNews());
await optionalCheck('github_trending', () => fetchGithubTrending(now));

const passed = domesticResults.filter((item) => item.ok).length;
console.log('\n=== 汇总 ===');
console.log(`国内 12 源：${passed}/${domesticResults.length} 通过`);
for (const item of domesticResults.filter((entry) => !entry.ok)) {
  console.log(`  FAIL ${item.id}: ${item.error}`);
}
if (passed !== domesticResults.length) {
  console.error('\n门禁失败：存在未通过的国内热点源。');
  process.exit(1);
}
console.log('门禁通过：12 个国内热点源全部真实联网抓取成功且每源 >= 5 条。');
