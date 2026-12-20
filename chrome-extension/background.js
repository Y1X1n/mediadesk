'use strict';
importScripts('capture-normalizer.js');
// 本地跨类目雷达助手后台：一键投递、网络 JSON 捕获与风险熔断。
// 所有请求只发往本机回环引擎；仅在捕获期间附加调试器，结束立即分离。

const DEFAULT_PORT = 17654;
const MENU_RADAR = 'radar-drop-current-page';
const MENU_CAPTURE = 'capture-current-page';
const MENU_ACCOUNT = 'capture-account-works';
const HEALTH_TIMEOUT_MS = 2500;
const CALL_TIMEOUT_MS = 8000;
const CAPTURE_HARD_TIMEOUT_MS = 90000;
const SETTLE_TIMEOUT_MS = 4000;
const MAX_PENDING_RESPONSES = 300;
const BADGE_OK_COLOR = [46, 125, 50, 255];
const BADGE_ERR_COLOR = [190, 58, 46, 255];
const BADGE_WORK_COLOR = [193, 126, 38, 255];

const PLATFORM_DEFS = [
  { id: 'douyin', label: '抖音', hosts: ['douyin.com', 'iesdouyin.com'] },
  { id: 'tiktok', label: 'TikTok', hosts: ['tiktok.com'] },
  { id: 'channels', label: '视频号', hosts: ['channels.weixin.qq.com', 'creator.channels.weixin.qq.com', 'finder.video.qq.com'] },
  { id: 'x', label: 'X', hosts: ['x.com', 'api.x.com', 'twitter.com'] }
];
const PLATFORM_LABELS = Object.fromEntries(PLATFORM_DEFS.map((d) => [d.id, d.label]));

// 命中任一项都视为登录失效或安全验证，立即停手交还给用户手动处理。
// verify 不匹配 verified/verifying，避免把正常账号标记字段误判成验证页。
const RISK_PATTERNS = [
  ['captcha', /captcha/i], ['verify', /verify(?!ied|ing)/i], ['验证码', /验证码/], ['滑块', /滑块/],
  ['安全验证', /安全验证/], ['人机验证', /人机验证/], ['登录过期', /登录过期/],
  ['login_expired', /login[\s_-]*expired/i], ['风控', /风控/]
];

let capture = null;

// ---------- 基础工具 ----------
function makeError(message, code, extra) {
  const err = new Error(message);
  err.code = code || 'ERR_EXTENSION';
  if (extra) Object.assign(err, extra);
  return err;
}
function parsePort(value) {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'string' && !value.trim()) return 0;
  const port = Number(value);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : 0;
}
function platformLabel(id) { return PLATFORM_LABELS[id] || id || '未知平台'; }
function hostMatches(host, root) { return host === root || host.endsWith(`.${root}`); }
function detectPlatform(urlStr) {
  try {
    const u = new URL(urlStr || '');
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    const host = u.hostname.toLowerCase();
    const def = PLATFORM_DEFS.find((d) => d.hosts.some((r) => hostMatches(host, r)));
    return def ? def.id : '';
  } catch (_) { return ''; }
}
function hostBelongsToPlatform(host, platform) {
  const def = PLATFORM_DEFS.find((d) => d.id === platform);
  return !!def && def.hosts.some((r) => hostMatches(host, r));
}
function safeHost(urlStr) { try { return new URL(urlStr).hostname.toLowerCase(); } catch (_) { return ''; } }
function safeDecodeURI(text) { try { return decodeURIComponent(text); } catch (_) { return text; } }
function detectRisk(text) {
  if (typeof text !== 'string' || !text) return '';
  // 地址里可能是百分号编码的中文，同时检查原文与解码后的文本。
  const sample = text.includes('%') ? `${text}\n${safeDecodeURI(text)}` : text;
  for (const [name, re] of RISK_PATTERNS) if (re.test(sample)) return name;
  return '';
}

// ---------- 存储、徽标与状态 ----------
async function getPort() {
  try { const stored = await chrome.storage.local.get('enginePort'); return parsePort(stored && stored.enginePort) || DEFAULT_PORT; }
  catch (_) { return DEFAULT_PORT; }
}
async function paintBadge(text, color, title) {
  try {
    await chrome.action.setBadgeText({ text: text || '' });
    if (text && color) await chrome.action.setBadgeBackgroundColor({ color });
    await chrome.action.setTitle({ title: title || 'MediaDesk 跨类目雷达助手' });
  } catch (_) { /* 徽标失败不影响主流程 */ }
}
const badgeSuccess = (title) => paintBadge('OK', BADGE_OK_COLOR, title);
const badgeFailure = (title) => paintBadge('!', BADGE_ERR_COLOR, title);
const badgeCapturing = (title) => paintBadge('…', BADGE_WORK_COLOR, title);
const badgeClear = () => paintBadge('', null, 'MediaDesk 跨类目雷达助手');

async function buildState() {
  const stored = await chrome.storage.local.get(['enginePort', 'lastStatus', 'lastError']);
  const port = parsePort(stored.enginePort) || DEFAULT_PORT;
  const s = capture;
  const active = s && !s.finalized ? {
    active: true, platform: s.platform, platformLabel: platformLabel(s.platform), tabId: s.tabId,
    tabUrl: s.tabUrl, tabTitle: s.tabTitle, startedAt: s.startedAt,
    deadlineAt: new Date(s.startedAtMs + CAPTURE_HARD_TIMEOUT_MS).toISOString(),
    scanned: s.scanned, matched: s.matched, posted: s.posted, entries: s.entries
  } : { active: false };
  return { port, capture: active, lastStatus: stored.lastStatus || null, lastError: stored.lastError || null };
}
function broadcastState(state) {
  if (!state) return;
  try {
    const pending = chrome.runtime.sendMessage({ type: 'STATE_CHANGED', state });
    if (pending && typeof pending.catch === 'function') pending.catch(() => {});
  } catch (_) { /* 弹窗关闭时没有接收方 */ }
}
async function broadcastCurrentState() { broadcastState(await buildState()); }

// ---------- 本地引擎 RPC ----------
async function fetchJson(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal, cache: 'no-store' });
    const text = await response.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (_) { json = null; }
    return { response, json };
  } finally { clearTimeout(timer); }
}
async function requestEngine(port, path, options, timeoutMs) {
  let result;
  try {
    result = await fetchJson(`http://127.0.0.1:${port}${path}`, options, timeoutMs);
  } catch (err) {
    if (err && err.name === 'AbortError') throw makeError(`本地引擎响应超时（127.0.0.1:${port}）。`, 'ERR_ENGINE_TIMEOUT');
    throw makeError(`无法连接本地引擎（127.0.0.1:${port}），请确认 MediaDesk 已启动。`, 'ERR_ENGINE_UNREACHABLE');
  }
  const { response, json } = result;
  const envelopeError = json && json.error ? json.error : null;
  if (!response.ok) {
    throw makeError(
      envelopeError && envelopeError.message ? envelopeError.message : `本地引擎返回 HTTP ${response.status}。`,
      envelopeError && envelopeError.code ? envelopeError.code : `ERR_HTTP_${response.status}`,
      { httpStatus: response.status }
    );
  }
  if (!json || json.ok !== true) {
    throw makeError(
      envelopeError && envelopeError.message ? envelopeError.message : '本地引擎返回格式无效。',
      envelopeError && envelopeError.code ? envelopeError.code : 'ERR_ENGINE_RESPONSE',
      { httpStatus: response.status }
    );
  }
  return json.data;
}
function callEngine(port, method, args, timeoutMs) {
  return requestEngine(port, '/api/call', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ method, args })
  }, timeoutMs || CALL_TIMEOUT_MS);
}
async function pingEngine(portOverride) {
  const port = parsePort(portOverride) || (await getPort());
  try {
    const data = await requestEngine(port, '/api/health', { method: 'GET' }, HEALTH_TIMEOUT_MS);
    const info = data && typeof data === 'object' ? data : {};
    const schema = Number(info.schemaVersion);
    return {
      ok: true, port,
      engine: {
        version: String(info.version || ''),
        schemaVersion: Number.isFinite(schema) ? schema : null,
        workspaceRoot: typeof info.workspaceRoot === 'string' ? info.workspaceRoot : ''
      }
    };
  } catch (err) {
    return { ok: false, port, code: err.code || 'ERR_ENGINE_UNREACHABLE', message: err.message || '无法连接本地引擎。' };
  }
}
async function listActiveProduct(portOverride) {
  const port = parsePort(portOverride) || (await getPort());
  try {
    const data = await callEngine(port, 'playbook.list', [{}], 5000);
    const list = Array.isArray(data) ? data
      : (Array.isArray(data && data.items) ? data.items : (Array.isArray(data && data.products) ? data.products : []));
    const first = list.find((item) => item && typeof item.name === 'string' && item.name.trim());
    return { ok: true, port, product: first ? { id: first.id || '', name: first.name.trim() } : null };
  } catch (err) {
    return { ok: false, port, product: null, code: err.code || 'ERR_PRODUCT_LIST', message: err.message || '读取商品列表失败。' };
  }
}
async function setEnginePort(rawPort) {
  const port = parsePort(rawPort);
  if (!port) return { ok: false, code: 'ERR_INVALID_PORT', message: '端口需为 1–65535 的整数。' };
  await chrome.storage.local.set({ enginePort: port });
  const state = await buildState();
  broadcastState(state);
  return { ok: true, port, state };
}

// ---------- 一键投递 ----------
async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return Array.isArray(tabs) && tabs[0] ? tabs[0] : null;
}
async function performRadarDrop(tab, trigger) {
  const action = 'radarDrop';
  try {
    const target = tab || (await getActiveTab());
    if (!target || typeof target.id !== 'number') throw makeError('未找到当前标签页。', 'ERR_NO_TAB');
    const platform = detectPlatform(target.url || '');
    if (!platform) throw makeError('当前页面不在支持范围，请打开抖音、TikTok、视频号或 X 的页面。', 'ERR_UNSUPPORTED_PAGE');
    const port = await getPort();
    const payload = {
      sourceType: 'radar_drop', platform, url: target.url, title: target.title || '',
      externalId: '', transcript: '', comments: [], metrics: {},
      capturedAt: new Date().toISOString(),
      meta: { via: 'chrome-extension', trigger: trigger || 'popup', pageHost: safeHost(target.url) }
    };
    await callEngine(port, 'extension.ingestNetworkPayload', [payload], 5000);
    const status = {
      action, ok: true, blocked: false, message: '已投递到跨类目雷达。', at: new Date().toISOString(),
      platform, platformLabel: platformLabel(platform), url: target.url, title: target.title || ''
    };
    await chrome.storage.local.set({ lastStatus: status, lastError: null });
    await badgeSuccess(`跨类目雷达：${status.message}`);
    broadcastState(await buildState());
    return { ...status };
  } catch (err) {
    const code = (err && err.code) || 'ERR_RADAR_DROP';
    const message = (err && err.message) || '投递到跨类目雷达失败。';
    const at = new Date().toISOString();
    const status = { action, ok: false, blocked: false, code, message, at };
    try { await chrome.storage.local.set({ lastStatus: status, lastError: { code, message, action, at } }); } catch (_) { /* 继续更新徽标 */ }
    await badgeFailure(`跨类目雷达投递失败：${message}`);
    broadcastState(await buildState());
    return { ...status };
  }
}

// ---------- 捕获会话生命周期 ----------
function createSession(target, platform, trigger, mode) {
  const startedAtMs = Date.now();
  return {
    tabId: target.id, tabUrl: target.url, tabTitle: target.title || '', platform, trigger: trigger || 'popup',
    mode: mode === 'channel' ? 'channel' : 'radar',
    startedAt: new Date(startedAtMs).toISOString(), startedAtMs, pending: new Map(), queue: Promise.resolve(),
    scanned: 0, matched: 0, posted: 0, entries: 0, hardTimer: null, settleTimer: null,
    finalized: false, finishing: false, risk: false
  };
}
function isActiveSession(s) {
  return !!s && capture === s && !s.finalized && !s.finishing && !s.risk;
}
function clearSessionTimers(s) {
  if (s.hardTimer) { clearTimeout(s.hardTimer); s.hardTimer = null; }
  if (s.settleTimer) { clearTimeout(s.settleTimer); s.settleTimer = null; }
}
async function detachSafely(tabId) {
  if (typeof tabId !== 'number') return;
  try { await chrome.debugger.detach({ tabId }); } catch (_) { /* 尚未附加或已分离时忽略 */ }
}
async function saveCaptureSnapshot(s, active, reason) {
  const snapshot = active ? {
    active: true, tabId: s.tabId, platform: s.platform, url: s.tabUrl, title: s.tabTitle,
    startedAt: s.startedAt, scanned: s.scanned, matched: s.matched, posted: s.posted, entries: s.entries,
    updatedAt: new Date().toISOString()
  } : {
    active: false, reason: reason || '', platform: s ? s.platform : '', url: s ? s.tabUrl : '',
    posted: s ? s.posted : 0, entries: s ? s.entries : 0, updatedAt: new Date().toISOString()
  };
  try { await chrome.storage.local.set({ captureState: snapshot }); } catch (_) { /* 快照仅作诊断 */ }
}
function attachFailureMessage(err) {
  const raw = (err && err.message) || '';
  if (/already attached|another debugger/i.test(raw)) return '无法附加调试器：该标签页已被其他调试工具占用，请关闭开发者工具或冲突扩展后重试。';
  if (/cannot access|permission|chrome:\/\//i.test(raw)) return '无法附加调试器：当前页面不允许调试，请切换到普通网页后重试。';
  return raw ? `无法启动捕获：${raw}` : '无法启动捕获：附加调试器失败。';
}

// 所有出口都走这里：先失效会话并分离调试器，再持久化状态和更新徽标。
async function finalizeCapture(s, outcome) {
  if (!s || s.finalized) return null;
  s.finalized = true;
  s.finishing = true;
  const result = outcome || {};
  const kind = result.kind || 'stopped';
  const ok = kind === 'success' || (kind === 'stopped' && s.posted > 0);
  const blocked = kind === 'blocked';
  const now = new Date().toISOString();
  const code = result.code || (ok ? 'OK' : (kind === 'stopped' ? 'ERR_CAPTURE_STOPPED' : 'ERR_CAPTURE_FAILED'));
  const message = result.message || (ok ? '捕获完成。' : '已停止捕获。');
  const status = {
    action: 'capturePage', ok, blocked, code, message, at: now, platform: s.platform,
    platformLabel: platformLabel(s.platform), tabUrl: s.tabUrl, tabTitle: s.tabTitle,
    posted: s.posted, entries: s.entries
  };
  clearSessionTimers(s);
  s.pending.clear();
  if (capture === s) capture = null;
  try {
    await detachSafely(s.tabId);
  } finally {
    try {
      if (blocked) {
        await chrome.storage.local.set({
          lastStatus: status, lastError: result.error || { code, message, at: now },
          captureState: { active: false, reason: result.reason || 'risk_blocked', updatedAt: now }
        });
      } else {
        const record = {
          lastStatus: status,
          captureState: { active: false, reason: result.reason || kind, platform: s.platform, url: s.tabUrl, posted: s.posted, entries: s.entries, updatedAt: now }
        };
        record.lastError = kind === 'failure'
          ? { code, message, at: now, action: 'capturePage', reason: result.reason || kind }
          : null;
        await chrome.storage.local.set(record);
      }
    } catch (_) { /* 存储失败不阻断清理 */ }
    if (blocked) await badgeFailure(`捕获已拦截：${message}`);
    else if (kind === 'success') await badgeSuccess(`捕获完成：已投递 ${s.posted} 条数据。`);
    else if (kind === 'failure') await badgeFailure(`捕获失败：${message}`);
    else if (s.posted > 0) await badgeSuccess(`已停止捕获：已投递 ${s.posted} 条数据。`);
    else await badgeClear();
    broadcastState(await buildState());
  }
  return { ...status };
}

async function triggerRiskBreaker(detail) {
  const info = detail || {};
  const current = capture;
  const session = current && (typeof info.tabId !== 'number' || info.tabId === current.tabId) ? current : null;
  const tabId = typeof info.tabId === 'number' ? info.tabId : (session ? session.tabId : null);
  const httpBlocked = info.status === 401 || info.status === 403;
  const code = httpBlocked ? `ERR_RISK_HTTP_${info.status}` : 'ERR_RISK_CHALLENGE';
  const now = new Date().toISOString();
  const message = '检测到登录失效或安全验证，已立即停止捕获。请在浏览器中手动处理后再试；扩展不会重试或绕过。';
  const error = {
    code, reason: info.reason || 'risk_signature', signature: info.signature || '',
    httpStatus: httpBlocked ? info.status : null, url: info.url || (session ? session.tabUrl : ''),
    tabUrl: session ? session.tabUrl : '', at: now, message
  };
  if (session) {
    if (session.risk) return { ok: false, blocked: true, code, message, error };
    session.risk = true;
    const result = await finalizeCapture(session, { kind: 'blocked', code, message, reason: info.reason || 'risk_signature', error });
    return { ok: false, blocked: true, code, message, error, ...(result || {}) };
  }
  // 未处于捕获状态时发现风险：只留痕并报警，绝不再附加调试器或重试。
  if (typeof tabId === 'number') await detachSafely(tabId);
  const status = {
    action: 'capturePage', ok: false, blocked: true, code, message, at: now,
    platform: detectPlatform(info.url || '') || '', reason: info.reason || 'risk_signature'
  };
  try {
    await chrome.storage.local.set({
      lastStatus: status, lastError: error, captureState: { active: false, reason: 'risk_blocked', updatedAt: now }
    });
  } catch (_) { /* 继续更新徽标 */ }
  await badgeFailure(`捕获已拦截：${message}`);
  broadcastState(await buildState());
  return { ok: false, ...status, error };
}

async function stopCapture(reason) {
  const s = capture;
  if (!s) return { ok: true, active: false, message: '当前没有进行中的捕获。' };
  const why = reason || 'user';
  const message = s.posted > 0 ? `已停止捕获，已投递 ${s.posted} 条数据。`
    : (why === 'popup_closed' ? '弹窗已关闭，捕获已停止，未投递数据。' : '已停止捕获，未投递数据。');
  const result = await finalizeCapture(s, { kind: 'stopped', message, reason: why });
  return { ...(result || { ok: false, message }), active: false, message };
}

async function startCapture(tab, trigger, mode) {
  // 同一时间只保留一个捕获任务；新任务开始前先完整收尾旧任务。
  if (capture) await stopCapture('replaced');
  let target = tab || null;
  let session = null;
  try {
    if (!target) target = await getActiveTab();
    if (!target || typeof target.id !== 'number') throw makeError('未找到可捕获的标签页。', 'ERR_NO_TAB');
    if (!/^https?:\/\//i.test(target.url || '')) throw makeError('当前页面不是可捕获的网页（仅支持 http/https）。', 'ERR_UNSUPPORTED_PAGE');
    const platform = detectPlatform(target.url || '');
    if (!platform) throw makeError('仅支持抖音、TikTok、视频号或 X 的页面。', 'ERR_UNSUPPORTED_PAGE');
    const signature = detectRisk(target.url || '');
    if (signature) return await triggerRiskBreaker({ tabId: target.id, url: target.url, reason: 'tab_url', signature });
    session = createSession(target, platform, trigger, mode);
    capture = session;
    let attached = false;
    try {
      await chrome.debugger.attach({ tabId: session.tabId }, '1.3');
      attached = true;
      if (!isActiveSession(session)) { await detachSafely(session.tabId); return { ok: false, code: 'ERR_CAPTURE_CANCELLED', message: '捕获已取消。' }; }
      await chrome.debugger.sendCommand({ tabId: session.tabId }, 'Network.enable', {});
      if (!isActiveSession(session)) { await detachSafely(session.tabId); return { ok: false, code: 'ERR_CAPTURE_CANCELLED', message: '捕获已取消。' }; }
    } catch (err) {
      if (capture === session) {
        const failed = await finalizeCapture(session, {
          kind: 'failure', code: (err && err.code) || 'ERR_ATTACH_FAILED',
          message: attachFailureMessage(err), reason: 'attach_failed'
        });
        return { ...(failed || { ok: false, code: 'ERR_ATTACH_FAILED', message: attachFailureMessage(err) }) };
      }
      if (attached) await detachSafely(session.tabId);
      return { ok: false, code: (err && err.code) || 'ERR_ATTACH_FAILED', message: attachFailureMessage(err) };
    }
    session.hardTimer = setTimeout(() => {
      if (!isActiveSession(session)) return;
      if (session.posted > 0) {
        void finalizeCapture(session, {
          kind: 'success', code: 'OK', reason: 'hard_timeout_success',
          message: `捕获完成（达到时间上限）：已投递 ${session.posted} 条数据。`
        });
      } else {
        void finalizeCapture(session, {
          kind: 'failure', code: 'ERR_CAPTURE_TIMEOUT', reason: 'timeout',
          message: '捕获超时：未识别到可投递的作品、评论或账号指标数据。'
        });
      }
    }, CAPTURE_HARD_TIMEOUT_MS);
    await saveCaptureSnapshot(session, true);
    await chrome.storage.local.set({ lastError: null });
    await badgeCapturing(`正在捕获${platformLabel(platform)}页面数据…`);
    broadcastState(await buildState());
    return {
      ok: true, active: true, action: 'capturePage', tabId: session.tabId, platform,
      platformLabel: platformLabel(platform), tabUrl: session.tabUrl, tabTitle: session.tabTitle,
      startedAt: session.startedAt, message: '正在捕获，请保持当前页面操作，完成后会自动投递。'
    };
  } catch (err) {
    const code = (err && err.code) || 'ERR_CAPTURE_FAILED';
    const message = (err && err.message) || '启动捕获失败。';
    if (session && capture === session) {
      const failed = await finalizeCapture(session, { kind: 'failure', code, message, reason: 'start_failed' });
      return { ...(failed || { ok: false, code, message }) };
    }
    const at = new Date().toISOString();
    const status = { action: 'capturePage', ok: false, blocked: false, code, message, at };
    try { await chrome.storage.local.set({ lastStatus: status, lastError: { code, message, action: 'capturePage', at } }); } catch (_) { /* 忽略存储错误 */ }
    await badgeFailure(`捕获失败：${message}`);
    broadcastState(await buildState());
    return { ...status };
  }
}

// ---------- 网络响应识别与风险熔断 ----------
function classifyNetworkResponse(urlStr, platform, resourceType, mimeType, channelMode) {
  let parsed;
  try { parsed = new URL(urlStr); } catch (_) { return ''; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
  if (!hostBelongsToPlatform(parsed.hostname.toLowerCase(), platform)) return '';
  const path = parsed.pathname;
  const type = String(resourceType || '');
  const mime = String(mimeType || '').toLowerCase();
  const isJsonXhr = type === 'XHR' || type === 'Fetch' || (mime.includes('json') && (type === 'Document' || type === 'Other' || type === ''));
  if (platform === 'douyin') {
    if (/\/aweme\/v1\/web\/aweme\/post(?:\/|$)/.test(path)) return 'account_works';
    if (/\/aweme\/v1\/web\/comment\/list(?:\/|$)/.test(path)) return 'comments';
    if (channelMode && isJsonXhr) return 'probe';
    return '';
  }
  if (platform === 'tiktok') {
    if (/\/api\/post\/item_list(?:\/|$)/.test(path)) return 'account_works';
    if (/\/api\/comment\/list(?:\/|$)/.test(path)) return 'comments';
    if (/\/tiktok\/creator\/analytics(?:\/|$)/.test(path)) return 'creator_metrics';
    if (channelMode && isJsonXhr) return 'probe';
    return '';
  }
  if (platform === 'channels' || platform === 'x') {
    if (type === 'XHR' || type === 'Fetch') return 'probe';
    if (mime.includes('json') && (type === 'Document' || type === 'Other' || type === '')) return 'probe';
  }
  return '';
}

function onDebuggerEvent(source, method, params) {
  const s = capture;
  if (!s || !source || source.tabId !== s.tabId || !isActiveSession(s) || !params) return;
  if (method === 'Network.responseReceived') {
    const response = params.response || {};
    const url = String(response.url || '');
    const status = Number(response.status || 0);
    if (status === 401 || status === 403) {
      void triggerRiskBreaker({ tabId: s.tabId, url, status, reason: `http_${status}`, signature: `http_${status}` });
      return;
    }
    const signature = detectRisk(url);
    if (signature) {
      void triggerRiskBreaker({ tabId: s.tabId, url, status, reason: 'response_url', signature });
      return;
    }
    const mimeType = String(response.mimeType || '');
    const resourceType = String(params.type || '');
    const kind = classifyNetworkResponse(url, s.platform, resourceType, mimeType, s.mode === 'channel');
    if (!kind) return;
    if (s.pending.size >= MAX_PENDING_RESPONSES) {
      const oldest = s.pending.keys().next().value;
      if (oldest !== undefined) s.pending.delete(oldest);
    }
    s.pending.set(params.requestId, { requestId: params.requestId, url, status, mimeType, resourceType, kind });
    return;
  }
  if (method === 'Network.loadingFinished') {
    const entry = s.pending.get(params.requestId);
    if (!entry) return;
    s.pending.delete(params.requestId);
    // 串行读取响应体，保证状态更新和投递顺序稳定。
    s.queue = s.queue.then(() => processMatchedResponse(s, entry)).catch(() => {});
    return;
  }
  if (method === 'Network.loadingFailed') s.pending.delete(params.requestId);
}

function decodeResponseBody(result) {
  if (!result) return '';
  const raw = typeof result.body === 'string' ? result.body : '';
  if (!result.base64Encoded) return raw;
  if (!raw) return '';
  const binary = atob(raw);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder('utf-8').decode(bytes);
}
function parseJsonBody(raw) {
  if (!raw) return null;
  const text = raw.replace(/^\uFEFF/, '').trim();
  if (!text || (text[0] !== '{' && text[0] !== '[')) return null;
  try { return JSON.parse(text); } catch (_) { return null; }
}

function scheduleSettle(s) {
  if (s.settleTimer) clearTimeout(s.settleTimer);
  // 成功投递后留一小段安静窗口，随后自动收尾并分离调试器。
  s.settleTimer = setTimeout(() => {
    if (!isActiveSession(s)) return;
    void finalizeCapture(s, {
      kind: 'success', code: 'OK', reason: 'settled',
      message: `捕获完成：已投递 ${s.posted} 条数据（${s.entries} 条记录）。`
    });
  }, SETTLE_TIMEOUT_MS);
}

async function processMatchedResponse(s, entry) {
  if (!isActiveSession(s)) return;
  s.scanned += 1;
  let bodyResult;
  try {
    bodyResult = await chrome.debugger.sendCommand({ tabId: s.tabId }, 'Network.getResponseBody', { requestId: entry.requestId });
  } catch (_) { return; } // 页面可能已回收响应体，跳过这一条即可。
  if (!isActiveSession(s)) return;
  const raw = decodeResponseBody(bodyResult);
  if (!raw) return;
  const signature = detectRisk(raw);
  if (signature) {
    await triggerRiskBreaker({ tabId: s.tabId, url: entry.url, status: entry.status, reason: 'response_body', signature });
    return;
  }
  const json = parseJsonBody(raw);
  if (json === null) return;
  let kind = entry.kind;
  if (kind === 'probe') {
    kind = classifyGenericJson(json, s.platform);
    if (!kind) return;
  }
  if (s.mode === 'channel' && kind === 'account_works') kind = 'channel_works';
  const normalized = normalizePayload(kind, json, entry, s);
  if (!normalized) return;
  s.matched += 1;
  if (!isActiveSession(s)) return;
  try {
    const port = await getPort();
    if (!isActiveSession(s)) return;
    await callEngine(port, 'extension.ingestNetworkPayload', [normalized.payload], CALL_TIMEOUT_MS);
  } catch (err) {
    if (isActiveSession(s)) {
      await finalizeCapture(s, {
        kind: 'failure', code: (err && err.code) || 'ERR_INGEST_FAILED', reason: 'ingest_failed',
        message: `投递到本地引擎失败：${(err && err.message) || '未知错误'}`
      });
    }
    return;
  }
  if (!isActiveSession(s)) return;
  s.posted += 1;
  s.entries += normalized.count;
  await saveCaptureSnapshot(s, true);
  scheduleSettle(s);
  broadcastState(await buildState());
}

// ---------- 事件监听 ----------
function createContextMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: MENU_RADAR, title: '1 秒投递当前页到跨类目雷达', contexts: ['page', 'video', 'link', 'selection'] });
    chrome.contextMenus.create({ id: MENU_ACCOUNT, title: '采集我的账号作品（封面 + 数据）', contexts: ['page', 'video', 'link', 'selection'] });
    chrome.contextMenus.create({ id: MENU_CAPTURE, title: '捕获本页对标作品 / 热评 / 后台数据', contexts: ['page', 'video', 'link', 'selection'] });
  });
}
chrome.runtime.onInstalled.addListener(() => { createContextMenus(); });
chrome.runtime.onStartup.addListener(() => { createContextMenus(); });

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!info) return;
  if (info.menuItemId === MENU_RADAR) void performRadarDrop(tab || null, 'context_menu').catch(() => {});
  else if (info.menuItemId === MENU_ACCOUNT) void startCapture(tab || null, 'context_menu', 'channel').catch(() => {});
  else if (info.menuItemId === MENU_CAPTURE) void startCapture(tab || null, 'context_menu').catch(() => {});
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.action !== 'string') return false;
  const reply = (promise) => {
    Promise.resolve(promise).then((result) => sendResponse(result))
      .catch((err) => sendResponse({ ok: false, code: (err && err.code) || 'ERR_INTERNAL', message: (err && err.message) || '后台处理失败。' }));
    return true;
  };
  switch (message.action) {
    case 'ping': return reply(pingEngine(message.port));
    case 'radarDrop': return reply(performRadarDrop(null, 'popup'));
    case 'capturePage': return reply(startCapture(null, 'popup'));
    case 'captureAccount': return reply(startCapture(null, 'popup', 'channel'));
    case 'stopCapture': return reply(stopCapture(message.reason === 'popup_closed' ? 'popup_closed' : 'user'));
    case 'setPort': return reply(setEnginePort(message.port));
    case 'getState': return reply(buildState().then((state) => ({ ok: true, state })));
    case 'listProducts': return reply(listActiveProduct(message.port));
    default:
      sendResponse({ ok: false, code: 'ERR_UNKNOWN_ACTION', message: `未知操作：${message.action}` });
      return false;
  }
});

chrome.runtime.onConnect.addListener((port) => {
  if (!port || port.name !== 'popup') return;
  port.onMessage.addListener(() => { /* 心跳仅用于保持连接 */ });
  port.onDisconnect.addListener(() => {
    // 弹窗关闭或失联时立即收尾，避免调试器悬挂。
    if (capture) void stopCapture('popup_closed').catch(() => {});
  });
});

chrome.debugger.onEvent.addListener(onDebuggerEvent);
chrome.debugger.onDetach.addListener((source, reason) => {
  const s = capture;
  if (!s || !source || source.tabId !== s.tabId || s.finalized) return;
  const message = reason === 'canceled_by_user' ? '调试授权已被取消，捕获已停止。' : '调试器已分离，捕获已停止。';
  void finalizeCapture(s, { kind: 'failure', code: 'ERR_DEBUGGER_DETACHED', message, reason: 'debugger_detached' }).catch(() => {});
});
chrome.tabs.onRemoved.addListener((tabId) => {
  const s = capture;
  if (s && s.tabId === tabId) {
    void finalizeCapture(s, { kind: 'failure', code: 'ERR_TAB_CLOSED', message: '标签页已关闭，捕获已停止。', reason: 'tab_closed' }).catch(() => {});
  }
});
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const s = capture;
  if (!s || s.tabId !== tabId || s.finalized) return;
  const currentUrl = (changeInfo && changeInfo.url) || (tab && tab.url) || '';
  const signature = currentUrl ? detectRisk(currentUrl) : '';
  if (signature) { void triggerRiskBreaker({ tabId, url: currentUrl, reason: 'tab_url', signature }).catch(() => {}); return; }
  if (changeInfo && changeInfo.url) {
    if (detectPlatform(currentUrl) !== s.platform) {
      void finalizeCapture(s, { kind: 'failure', code: 'ERR_NAVIGATED', message: '页面已跳转到其他站点，捕获已停止。', reason: 'navigated' }).catch(() => {});
      return;
    }
    s.tabUrl = currentUrl;
  }
  if (changeInfo && typeof changeInfo.title === 'string' && changeInfo.title.trim()) s.tabTitle = changeInfo.title.trim();
});
