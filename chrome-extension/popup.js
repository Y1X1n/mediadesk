'use strict';

// 弹窗只负责展示与转发动作；网络请求、捕获和风险熔断都在后台完成。
const $ = (id) => document.getElementById(id);
const el = {};
const IDS = [
  'connectionDot', 'connectionText', 'engineStatus', 'productName', 'portInput',
  'savePortButton', 'engineMeta', 'radarButton', 'accountButton', 'captureButton', 'stopButton',
  'statusBox', 'statusChip', 'statusTime', 'statusText', 'captureDetail', 'riskHint'
];

let popupPort = null;
let reconnectTimer = null;
let pollTimer = null;
let heartbeatTimer = null;
let closing = false;
let busy = false;
let capturing = false;
let currentPort = 17654;

function init() {
  for (const id of IDS) el[id] = $(id);
  el.engineWrap = el.connectionDot ? el.connectionDot.parentElement : null;
  bindEvents();
  connectPopupPort();
  heartbeatTimer = setInterval(() => {
    if (closing || !popupPort) return;
    try { popupPort.postMessage({ type: 'heartbeat' }); } catch (_) { /* 等待重连 */ }
  }, 15000);
  window.addEventListener('pagehide', handlePageHide);
  void bootstrap();
}

function bindEvents() {
  el.savePortButton.addEventListener('click', () => { void handleSavePort(); });
  el.radarButton.addEventListener('click', () => { void handleRadarDrop(); });
  el.accountButton.addEventListener('click', () => { void handleStartCapture('captureAccount'); });
  el.captureButton.addEventListener('click', () => { void handleStartCapture('capturePage'); });
  el.stopButton.addEventListener('click', () => { void handleStopCapture(); });
  el.portInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void handleSavePort();
    }
  });
}

function handlePageHide() {
  closing = true;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  if (pollTimer) clearInterval(pollTimer);
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  pollTimer = null;
  heartbeatTimer = null;
  // 弹窗关闭即停止捕获；端口断开会触发后台收尾，这里再补一次消息兜底。
  try { chrome.runtime.sendMessage({ action: 'stopCapture', reason: 'popup_closed' }, () => { void chrome.runtime.lastError; }); } catch (_) { /* 页面正在卸载 */ }
  try { if (popupPort) popupPort.disconnect(); } catch (_) { /* 忽略断开异常 */ }
}

function sendToBackground(action, payload) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ action, ...(payload || {}) }, (response) => {
        const lastError = chrome.runtime.lastError;
        if (lastError) {
          resolve({ ok: false, code: 'ERR_BACKGROUND', message: '后台服务暂不可用，请稍后重试。' });
          return;
        }
        resolve(response || { ok: false, code: 'ERR_NO_RESPONSE', message: '后台没有返回结果。' });
      });
    } catch (_) {
      resolve({ ok: false, code: 'ERR_BACKGROUND', message: '后台服务暂不可用，请稍后重试。' });
    }
  });
}

function connectPopupPort() {
  if (closing) return;
  try {
    popupPort = chrome.runtime.connect({ name: 'popup' });
    popupPort.onMessage.addListener((message) => {
      if (message && message.type === 'STATE_CHANGED' && message.state) applyState(message.state, { syncPort: false });
    });
    popupPort.onDisconnect.addListener(() => {
      popupPort = null;
      if (closing) return;
      // 后台短暂休眠时自动重连；弹窗真正关闭时后台会先收到断开。
      reconnectTimer = setTimeout(() => { connectPopupPort(); }, 500);
    });
    popupPort.postMessage({ type: 'heartbeat' });
  } catch (_) {
    if (!closing) reconnectTimer = setTimeout(() => { connectPopupPort(); }, 1000);
  }
}

// ---------- 后端状态与连接灯 ----------

async function bootstrap() {
  const response = await sendToBackground('getState');
  if (response && response.ok && response.state) {
    applyState(response.state, { syncPort: true });
  }
  await refreshEngine(true);
}

async function refreshEngine(showOfflineNotice) {
  setConnectionChecking();
  const ping = await sendToBackground('ping');
  if (ping && ping.ok) {
    setConnectionOnline(ping);
    const products = await sendToBackground('listProducts');
    setProduct(products && products.ok && products.product ? products.product.name : '');
    return ping;
  }
  setConnectionOffline(ping);
  setProduct('');
  if (showOfflineNotice) {
    showLocalStatus('error', '引擎未连接', (ping && ping.message) || `无法连接本地引擎（127.0.0.1:${currentPort}）。`);
  }
  return ping;
}

function setConnectionChecking() {
  el.connectionDot.className = 'dot dot-idle';
  if (el.engineWrap) el.engineWrap.className = 'engine-state';
  el.connectionText.textContent = '检测中…';
  el.engineStatus.textContent = '正在检测本地引擎…';
  el.engineStatus.className = 'value value-muted';
  el.engineMeta.textContent = `默认连接 127.0.0.1:${currentPort}`;
}

function setConnectionOnline(ping) {
  const port = Number(ping && ping.port) || currentPort;
  const engine = (ping && ping.engine) || {};
  el.connectionDot.className = 'dot dot-online';
  if (el.engineWrap) el.engineWrap.className = 'engine-state is-online';
  el.connectionText.textContent = '已连接';
  el.engineStatus.textContent = `已连接 · 127.0.0.1:${port}`;
  el.engineStatus.className = 'value value-ok';
  const parts = [];
  if (engine.version) parts.push(`引擎 v${engine.version}`);
  if (engine.schemaVersion !== null && engine.schemaVersion !== undefined) parts.push(`数据结构 v${engine.schemaVersion}`);
  parts.push(`回环 127.0.0.1:${port}`);
  el.engineMeta.textContent = parts.join(' · ');
}

function setConnectionOffline(ping) {
  const port = (ping && Number(ping.port)) || currentPort;
  el.connectionDot.className = 'dot dot-offline';
  if (el.engineWrap) el.engineWrap.className = 'engine-state is-offline';
  el.connectionText.textContent = '未连接';
  el.engineStatus.textContent = '本地引擎未连接';
  el.engineStatus.className = 'value value-error';
  el.engineMeta.textContent = `请确认 MediaDesk 已启动并监听 127.0.0.1:${port}。`;
}

function setProduct(name) {
  const text = name || '未选择商品';
  el.productName.textContent = text;
  el.productName.title = text;
  el.productName.className = name ? 'value value-strong' : 'value value-muted';
}

// ---------- 状态区渲染 ----------

function formatClock(value) {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  try {
    return date.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch (_) {
    return '';
  }
}

function updateButtons() {
  el.radarButton.disabled = busy;
  el.savePortButton.disabled = busy;
  el.accountButton.disabled = busy || capturing;
  el.captureButton.disabled = busy || capturing;
  el.stopButton.disabled = busy || !capturing;
  el.portInput.disabled = busy;
}

function setBusy(value) {
  busy = !!value;
  updateButtons();
}

function showIdleStatus() {
  el.statusBox.className = 'status-box status-idle';
  el.statusChip.textContent = '待命';
  el.statusTime.textContent = '';
  el.statusText.textContent = '打开目标页面后，可投递到雷达或开始捕获。';
  el.captureDetail.hidden = true;
  el.riskHint.hidden = true;
}

function showLocalStatus(tone, chip, text, at) {
  const tones = {
    ok: 'status-ok', error: 'status-error', blocked: 'status-blocked',
    stopped: 'status-stopped', running: 'status-running', idle: 'status-idle'
  };
  el.statusBox.className = `status-box ${tones[tone] || 'status-idle'}`;
  el.statusChip.textContent = chip;
  el.statusTime.textContent = formatClock(at || new Date().toISOString());
  el.statusText.textContent = text;
  el.captureDetail.hidden = true;
  el.riskHint.hidden = tone !== 'blocked';
}

function showCapturing(cap) {
  const label = cap.platformLabel || '当前页面';
  el.statusBox.className = 'status-box status-running';
  el.statusChip.textContent = '捕获中';
  el.statusTime.textContent = formatClock(cap.startedAt);
  el.statusText.textContent = `正在监听${label}网络 JSON，请保持页面操作。完成后会自动投递并停止。`;
  const scanned = Number(cap.scanned) || 0;
  const matched = Number(cap.matched) || 0;
  const posted = Number(cap.posted) || 0;
  const entries = Number(cap.entries) || 0;
  el.captureDetail.hidden = false;
  el.captureDetail.textContent = `已读取 ${scanned} 个候选响应 · 已识别 ${matched} 个 · 已投递 ${posted} 条（${entries} 条记录）`;
  el.riskHint.hidden = true;
}

function applyStatusRecord(record) {
  if (!record) {
    showIdleStatus();
    return;
  }
  const blocked = !!record.blocked || (typeof record.code === 'string' && record.code.startsWith('ERR_RISK'));
  const ok = !!record.ok;
  const stopped = !ok && record.code === 'ERR_CAPTURE_STOPPED';
  let tone = ok ? 'status-ok' : (stopped ? 'status-stopped' : 'status-error');
  let chip = ok ? '成功' : (stopped ? '已停止' : '失败');
  let text = record.message || (ok ? '操作完成。' : '操作失败。');
  if (blocked) {
    tone = 'status-blocked';
    chip = '风控拦截';
    text = record.message || '检测到登录失效或安全验证，已停止捕获，请手动处理。';
  }
  el.statusBox.className = `status-box ${tone}`;
  el.statusChip.textContent = chip;
  el.statusTime.textContent = formatClock(record.at);
  el.statusText.textContent = text;
  el.riskHint.hidden = !blocked;
  let detail = '';
  if (!blocked && record.action === 'capturePage' && (record.posted !== undefined || record.entries !== undefined)) {
    const platform = record.platformLabel ? ` · ${record.platformLabel}` : '';
    detail = `已投递 ${Number(record.posted) || 0} 条数据（${Number(record.entries) || 0} 条记录）${platform}`;
  } else if (!blocked && ok && record.action === 'radarDrop' && record.platformLabel) {
    detail = `${record.platformLabel}${record.title ? ` · ${record.title}` : ''}`;
  }
  el.captureDetail.hidden = !detail;
  el.captureDetail.textContent = detail;
}

function applyState(state, options) {
  if (!state) return;
  const syncPort = !!(options && options.syncPort);
  const port = Number(state.port);
  currentPort = Number.isInteger(port) && port >= 1 && port <= 65535 ? port : 17654;
  if (syncPort) el.portInput.value = String(currentPort);
  const cap = state.capture && state.capture.active ? state.capture : null;
  capturing = !!cap;
  if (cap) {
    showCapturing(cap);
    startPolling();
  } else {
    stopPolling();
    if (state.lastStatus) applyStatusRecord(state.lastStatus);
    else showIdleStatus();
  }
  updateButtons();
}

function startPolling() {
  if (pollTimer) return;
  pollTimer = setInterval(() => { void refreshStateQuietly(); }, 1500);
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

async function refreshStateQuietly() {
  const response = await sendToBackground('getState');
  if (!response || !response.ok || !response.state) return;
  const active = !!(response.state.capture && response.state.capture.active);
  if (!active) stopPolling();
  applyState(response.state, { syncPort: false });
}

// ---------- 用户动作 ----------

async function handleSavePort() {
  if (busy) return;
  const raw = el.portInput.value.trim();
  const port = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isInteger(port) || port < 1 || port > 65535) {
    showLocalStatus('error', '端口无效', '端口需为 1–65535 的整数。');
    el.portInput.focus();
    return;
  }
  setBusy(true);
  const response = await sendToBackground('setPort', { port });
  setBusy(false);
  if (!response || !response.ok) {
    showLocalStatus('error', '保存失败', (response && response.message) || '端口保存失败。');
    return;
  }
  currentPort = response.port;
  el.portInput.value = String(currentPort);
  if (response.state) applyState(response.state, { syncPort: true });
  const ping = await refreshEngine(false);
  if (ping && ping.ok) {
    showLocalStatus('ok', '端口已保存', `端口已保存为 ${currentPort}，本地引擎已连接。`);
  } else {
    showLocalStatus('error', '已保存但未连接', `端口已保存为 ${currentPort}，但${(ping && ping.message) || '无法连接本地引擎。'}`);
  }
}

async function handleRadarDrop() {
  if (busy) return;
  setBusy(true);
  const response = await sendToBackground('radarDrop');
  setBusy(false);
  const record = { action: 'radarDrop', ...(response || {}) };
  if (!response) {
    record.ok = false;
    record.message = '后台没有返回结果。';
  }
  applyStatusRecord(record);
  // 投递结果同时反映引擎可达性，顺手刷新连接灯与当前商品。
  void refreshEngine(false);
}

async function handleStartCapture(action) {
  if (busy || capturing) return;
  setBusy(true);
  const response = await sendToBackground(action || 'capturePage');
  setBusy(false);
  if (response && response.ok && response.active) {
    capturing = true;
    updateButtons();
    showCapturing({
      platformLabel: response.platformLabel,
      startedAt: response.startedAt,
      scanned: 0, matched: 0, posted: 0, entries: 0
    });
    startPolling();
    return;
  }
  if (response && response.code === 'ERR_CAPTURE_CANCELLED') {
    // 附加期间可能已被风控或关闭动作取消，读取真实状态避免覆盖拦截提示。
    const latest = await sendToBackground('getState');
    if (latest && latest.ok && latest.state) {
      applyState(latest.state, { syncPort: false });
      return;
    }
  }
  const record = { action: 'capturePage', ...(response || {}) };
  if (!response) {
    record.ok = false;
    record.message = '后台没有返回结果。';
  }
  applyStatusRecord(record);
}

async function handleStopCapture() {
  if (busy || !capturing) return;
  setBusy(true);
  const response = await sendToBackground('stopCapture');
  setBusy(false);
  capturing = false;
  stopPolling();
  updateButtons();
  if (response && response.action === 'capturePage') {
    applyStatusRecord(response);
  } else if (response && typeof response.ok === 'boolean') {
    showLocalStatus(response.ok ? 'stopped' : 'error', response.ok ? '已停止' : '停止失败', response.message || '已停止捕获。');
    if (response.ok) void refreshStateQuietly();
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
