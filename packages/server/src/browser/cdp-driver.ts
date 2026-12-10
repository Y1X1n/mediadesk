import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { promisify } from 'node:util';
import { MediaDeskError } from '../infra/errors.js';
import { logger } from '../infra/logger.js';
import { assertSafeUrl } from '../infra/ssrf.js';
import { browserArgs, detectChromiumBrowsers, resolveChromiumPath } from './chrome-detect.js';

const execFileAsync = promisify(execFile);

interface WebSocketMessageEvent {
  data: unknown;
}

interface WebSocketCloseEvent {
  code?: number;
  reason?: string;
}

interface WebSocketLike {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'open', listener: () => void): void;
  addEventListener(type: 'message', listener: (event: WebSocketMessageEvent) => void): void;
  addEventListener(type: 'error', listener: (event: unknown) => void): void;
  addEventListener(type: 'close', listener: (event: WebSocketCloseEvent) => void): void;
}

interface WebSocketConstructorLike {
  new (url: string): WebSocketLike;
}

function websocketConstructor(): WebSocketConstructorLike {
  const ctor = (globalThis as unknown as { WebSocket?: WebSocketConstructorLike }).WebSocket;
  if (ctor === undefined) {
    throw new MediaDeskError(
      'ERR_UNSUPPORTED',
      '当前 Node 运行时不提供内置 WebSocket，请升级到 Node 22.5+。',
    );
  }
  return ctor;
}

export type WsUrlValidation = { ok: true; url: URL } | { ok: false; reason: string };

/**
 * 复刻麦田的 CDP 回环校验：只接受 ws://127.0.0.1:<port>/devtools/browser/...（或 localhost/[::1]）。
 */
export function validateDebuggerWebSocketUrl(raw: string, port: number): WsUrlValidation {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'webSocketDebuggerUrl 不是合法 URL。' };
  }
  if (url.protocol !== 'ws:') {
    return { ok: false, reason: `调试协议必须是 ws:，实际为 ${url.protocol}` };
  }
  if (url.username.length > 0 || url.password.length > 0) {
    return { ok: false, reason: '调试 URL 不允许内嵌凭据。' };
  }
  const host = url.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]' && host !== '::1') {
    return { ok: false, reason: `调试地址必须是本机回环，实际为 ${url.hostname}` };
  }
  if (url.port !== String(port)) {
    return { ok: false, reason: `调试端口必须为 ${port}，实际为 ${url.port || '默认端口'}` };
  }
  if (!url.pathname.startsWith('/devtools/browser/')) {
    return { ok: false, reason: `调试路径必须以 /devtools/browser/ 开头，实际为 ${url.pathname}` };
  }
  if (url.search.length > 0 || url.hash.length > 0) {
    return { ok: false, reason: '调试 URL 不允许携带查询串或片段。' };
  }
  return { ok: true, url };
}

export interface BrowserStatus {
  available: boolean;
  running: boolean;
  browserPath: string | null;
  candidates: Array<{ name: string; path: string; brand: string }>;
  port: number;
  profileDir: string;
  webSocketDebuggerUrl: string | null;
  browserVersion: string | null;
  error: string | null;
}

export interface ScreenshotOptions {
  width: number;
  height: number;
  format?: 'png' | 'jpeg';
  quality?: number;
}

export interface CdpTab {
  readonly id: string;
  readonly sessionId: string;
  readonly skipHumanGate?: boolean;
  evaluate<T>(expression: string): Promise<T>;
  evaluateSafe<T>(expression: string, timeoutMs?: number): Promise<T | null>;
  waitFor(expression: string, timeoutMs?: number): Promise<boolean>;
  waitForValue<T>(
    expression: string,
    opts: { timeoutMs: number; intervalMs?: number; accept?: (value: T) => boolean },
  ): Promise<T | null>;
  navigate(url: string, timeoutMs?: number): Promise<void>;
  scrollContainer(selector?: string): Promise<void>;
  captureScreenshot(options: ScreenshotOptions): Promise<Buffer>;
  currentUrl(): Promise<string>;
  bodyText(limit?: number): Promise<string>;
}

export interface WithTabOptions {
  waitMs?: number;
  /** 导航完成后的首屏额外等待（替代裸 waitMs，如 B站 2000 / 抖音 4000）。 */
  initialWaitMs?: number;
  timeoutMs?: number;
  rateLimitKey?: string;
  allowDataUrl?: boolean;
  background?: boolean;
  /** 登录体检/麦田采集自行做精确登录态判断时跳过通用 human-gate。 */
  skipHumanGate?: boolean;
}

export interface OpenTarget {
  targetId: string;
  type: string;
  url: string;
  title: string;
}

export interface CdpDriverOptions {
  profileDir: string;
  port?: number;
  browserPath?: string | null;
  minIntervalMs?: number;
  requestTimeoutMs?: number;
  fetchImpl?: typeof fetch;
  spawnImpl?: typeof spawn;
  allowLaunch?: boolean;
}

interface CdpResponse {
  id?: number;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
  method?: string;
  params?: unknown;
  sessionId?: string;
}

type CdpEventHandler = (message: { method: string; params: unknown; sessionId?: string }) => void;

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
  method: string;
}

class CdpConnection {
  private nextId = 1;
  private readonly pending = new Map<number, PendingCall>();
  private readonly handlers = new Set<CdpEventHandler>();
  private closed = false;

  constructor(private readonly socket: WebSocketLike) {
    socket.addEventListener('message', (event) => {
      this.onMessage(event.data);
    });
    socket.addEventListener('close', (event) => {
      this.closed = true;
      this.failAll(new MediaDeskError('ERR_IO', `CDP 连接已关闭（${event.code ?? 0}）。`));
    });
    socket.addEventListener('error', () => {
      this.failAll(new MediaDeskError('ERR_IO', 'CDP WebSocket 连接出错。'));
    });
  }

  get isClosed(): boolean {
    return this.closed;
  }

  send<T>(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
    timeoutMs = 30_000,
  ): Promise<T> {
    if (this.closed) {
      return Promise.reject(new MediaDeskError('ERR_IO', 'CDP 连接已关闭，请重新连接专用浏览器。'));
    }
    const id = this.nextId;
    this.nextId += 1;
    const payload: Record<string, unknown> = { id, method, params };
    if (sessionId !== undefined) {
      payload['sessionId'] = sessionId;
    }
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new MediaDeskError('ERR_IO', `CDP 调用超时：${method}`));
      }, timeoutMs);
      timer.unref();
      this.pending.set(id, {
        resolve: (value) => {
          resolve(value as T);
        },
        reject,
        timer,
        method,
      });
      try {
        this.socket.send(JSON.stringify(payload));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(
          new MediaDeskError(
            'ERR_IO',
            `CDP 发送失败：${method}`,
            error instanceof Error ? error.message : undefined,
          ),
        );
      }
    });
  }

  onEvent(handler: CdpEventHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  close(): void {
    this.closed = true;
    try {
      this.socket.close();
    } catch {
      // 浏览器已退出时关闭可能抛错，忽略。
    }
    this.failAll(new MediaDeskError('ERR_IO', 'CDP 连接已主动关闭。'));
  }

  private onMessage(data: unknown): void {
    const text =
      typeof data === 'string'
        ? data
        : data instanceof ArrayBuffer
          ? new TextDecoder().decode(data)
          : '';
    if (text.length === 0) {
      return;
    }
    let message: CdpResponse;
    try {
      message = JSON.parse(text) as CdpResponse;
    } catch {
      return;
    }
    if (typeof message.id === 'number') {
      const pending = this.pending.get(message.id);
      if (pending === undefined) {
        return;
      }
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error !== undefined) {
        pending.reject(
          new MediaDeskError(
            'ERR_IO',
            `CDP ${pending.method} 失败：${message.error.message}`,
            `code=${message.error.code}`,
          ),
        );
        return;
      }
      pending.resolve(message.result);
      return;
    }
    if (typeof message.method === 'string') {
      for (const handler of this.handlers) {
        handler({
          method: message.method,
          params: message.params,
          ...(message.sessionId === undefined ? {} : { sessionId: message.sessionId }),
        });
      }
    }
  }

  private failAll(error: Error): void {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      this.pending.delete(id);
    }
  }
}

/**
 * 三段式人工接管判定快照：
 * 只采集真实可见的阻断型弹窗与验证码 iframe，绝不对整页 body.innerText 盲跑关键词。
 */
export interface HumanGateSnapshot {
  url: string;
  title: string;
  bodyTextLength: number;
  /** 仅采集高 z-index / role="dialog" / 居中遮罩且可见（width>120, height>80）的弹窗文本。 */
  visibleModalText: string;
  /** 存在可见 iframe[src*="captcha"|"verify"|"challenge"|"geetest"|"turnstile"|"hcaptcha"|"recaptcha"]。 */
  hasCaptchaIframe: boolean;
  /** 若调用方传入 positiveSelector，检测其是否存在且有内容。 */
  hasPositiveContent: boolean;
}

const HUMAN_GATE_URL_PATTERN =
  /(\/login|\/signin|\/passport|\/sso|\/verify|\/captcha|\/challenge|\/security|passport\.|login\.|accounts\.google\.com)/i;

const HUMAN_GATE_TITLE_PATTERN =
  /Just a moment|Attention Required|安全验证|人机验证|Verify you are human|访问受限|风控校验/i;

const HUMAN_GATE_MODAL_PATTERN =
  /滑块|拖动下方拼图|请完成安全验证|点选文字|人机校验|验证码验证/i;

const HUMAN_GATE_LOGIN_MODAL_PATTERN = /扫码登录|请先登录|登录后查看/;

export interface HumanGateSignal {
  blocked: boolean;
  reason: string;
}

/** 纯函数：根据精准快照判断是否需要人工登录或验证（绝不尝试绕过）。 */
export function detectHumanGateSignals(input: HumanGateSnapshot): HumanGateSignal {
  const pathAndHost = (() => {
    try {
      const url = new URL(input.url);
      return `${url.hostname}${url.pathname}`;
    } catch {
      return input.url;
    }
  })();
  if (HUMAN_GATE_URL_PATTERN.test(pathAndHost)) {
    return { blocked: true, reason: '页面跳转到登录/验证页' };
  }
  if (input.hasCaptchaIframe) {
    return { blocked: true, reason: '页面存在可见验证码组件' };
  }
  if (HUMAN_GATE_TITLE_PATTERN.test(input.title)) {
    return { blocked: true, reason: '页面标题命中安全验证' };
  }
  const modal = input.visibleModalText.trim();
  if (modal.length > 0 && HUMAN_GATE_MODAL_PATTERN.test(modal)) {
    return { blocked: true, reason: '页面弹出安全验证弹窗' };
  }
  if (
    modal.length > 0 &&
    !input.hasPositiveContent &&
    input.bodyTextLength < 180 &&
    HUMAN_GATE_LOGIN_MODAL_PATTERN.test(modal)
  ) {
    return { blocked: true, reason: '页面仅有登录弹窗且无正文' };
  }
  return { blocked: false, reason: '' };
}

/** 页面内采集 HumanGateSnapshot 的脚本（不含 positiveSelector 部分）。 */
const HUMAN_GATE_SNAPSHOT_SCRIPT = `(() => {
  const isVisible = (el) => {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || '1') === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const visibleModalText = (() => {
    const texts = [];
    const nodes = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"]'));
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
      nodes.push(node);
    }
    for (const node of nodes) {
      if (!isVisible(node)) continue;
      const text = (node.innerText || node.textContent || '').trim();
      if (text) texts.push(text);
      if (texts.length >= 5) break;
    }
    return texts.join(' | ').slice(0, 2000);
  })();
  const hasCaptchaIframe = Array.from(document.querySelectorAll('iframe')).some((frame) => {
    const src = (frame.getAttribute('src') || '').toLowerCase();
    if (!/captcha|verify|challenge|geetest|turnstile|hcaptcha|recaptcha/.test(src)) return false;
    return isVisible(frame);
  });
  return {
    url: location.href,
    title: document.title || '',
    bodyTextLength: document.body ? (document.body.innerText || '').trim().length : 0,
    visibleModalText,
    hasCaptchaIframe,
  };
})()`;

export class NeedsHumanActionError extends MediaDeskError {
  readonly platform: string;
  readonly url: string;
  readonly reason: string;

  constructor(input: { platform: string; url: string; reason: string }) {
    super('ERR_NEEDS_HUMAN_ACTION', `需要你手动处理：${input.reason}（${input.platform}）。`);
    this.name = 'NeedsHumanActionError';
    this.platform = input.platform;
    this.url = input.url;
    this.reason = input.reason;
  }
}

/** 全局串行任务队列：同一时间只允许一个采集任务操作标签页。 */
export class SerialTaskQueue {
  private tail: Promise<void> = Promise.resolve();
  private active = 0;
  private maxActive = 0;

  enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      this.active += 1;
      this.maxActive = Math.max(this.maxActive, this.active);
      try {
        return await task();
      } finally {
        this.active -= 1;
      }
    };
    const result = this.tail.then(run, run);
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  stats(): { active: number; maxActive: number } {
    return { active: this.active, maxActive: this.maxActive };
  }
}

export class ChromiumCdpDriver {
  private socket: WebSocketLike | null = null;
  private connection: CdpConnection | null = null;
  private browserProcess: ChildProcess | null = null;
  private readonly queue = new SerialTaskQueue();
  private readonly lastStartedAt = new Map<string, number>();
  private readonly fetchImpl: typeof fetch;
  private readonly spawnImpl: typeof spawn;
  private lastVersion: { browser: string; webSocketDebuggerUrl: string } | null = null;

  constructor(private readonly options: CdpDriverOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.spawnImpl = options.spawnImpl ?? spawn;
  }

  get port(): number {
    return this.options.port ?? 9333;
  }

  get profileDir(): string {
    return this.options.profileDir;
  }

  get browserPath(): string | null {
    return this.options.browserPath ?? null;
  }

  get minIntervalMs(): number {
    return this.options.minIntervalMs ?? 2500;
  }

  reconfigure(input: { browserPath?: string | null; port?: number; minIntervalMs?: number }): void {
    this.dispose();
    if (input.browserPath !== undefined) {
      this.options.browserPath = input.browserPath;
    }
    if (input.port !== undefined) {
      this.options.port = input.port;
    }
    if (input.minIntervalMs !== undefined) {
      this.options.minIntervalMs = input.minIntervalMs;
    }
  }

  candidateList(): Array<{ name: string; path: string; brand: string }> {
    return detectChromiumBrowsers(this.options.browserPath).map((candidate) => ({
      name: candidate.name,
      path: candidate.path,
      brand: candidate.brand,
    }));
  }

  /** 只探测是否在线，不启动浏览器。 */
  async isRunning(): Promise<boolean> {
    try {
      await this.probe();
      return true;
    } catch {
      return false;
    }
  }

  /** 只探测，不启动浏览器。 */
  async status(): Promise<BrowserStatus> {
    const candidates = this.candidateList();
    const resolvedPath =
      candidates[0]?.path ?? resolveChromiumPath(this.options.browserPath) ?? null;
    try {
      const probe = await this.probe();
      this.lastVersion = probe;
      return {
        available: true,
        running: true,
        browserPath: resolvedPath,
        candidates,
        port: this.port,
        profileDir: this.profileDir,
        webSocketDebuggerUrl: probe.webSocketDebuggerUrl,
        browserVersion: probe.browser,
        error: null,
      };
    } catch (error) {
      return {
        available: resolvedPath !== null,
        running: false,
        browserPath: resolvedPath,
        candidates,
        port: this.port,
        profileDir: this.profileDir,
        webSocketDebuggerUrl: null,
        browserVersion: null,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async ensureBrowser(options: { foreground?: boolean } = {}): Promise<BrowserStatus> {
    const current = await this.status();
    if (current.running) {
      if (options.foreground === true) {
        await bringBrowserToFront(this.browserProcess?.pid);
      }
      return current;
    }
    if (this.options.allowLaunch === false) {
      throw new MediaDeskError(
        'ERR_UNSUPPORTED',
        '专用浏览器未运行，且当前配置禁止自动启动。请先在设置页启动专用 Chromium。',
      );
    }
    const browserPath = current.browserPath;
    if (browserPath === null) {
      throw new MediaDeskError(
        'ERR_UNSUPPORTED',
        '未检测到 Chrome / Edge / Chromium。请安装任一 Chromium 系浏览器，或在设置页手动指定可执行文件路径。',
      );
    }
    await mkdir(this.profileDir, { recursive: true });
    const child = this.spawnImpl(
      browserPath,
      browserArgs({ profileDir: this.profileDir, port: this.port }),
      {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      },
    );
    child.unref();
    this.browserProcess = child;
    logger.info('已启动专用 Chromium', { browserPath, port: this.port, pid: child.pid });
    const deadline = Date.now() + 20_000;
    let lastError = '';
    while (Date.now() < deadline) {
      try {
        const probe = await this.probe();
        this.lastVersion = probe;
        const next = await this.status();
        if (options.foreground === true) {
          await bringBrowserToFront(child.pid);
        }
        return next;
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
        await delay(250);
      }
    }
    throw new MediaDeskError(
      'ERR_IO',
      `专用 Chromium 启动超时（端口 ${this.port}）。`,
      lastError || '请检查端口是否被占用或浏览器是否被安全软件拦截。',
    );
  }

  async openVisibleTab(rawUrl: string): Promise<{ tabId: string; url: string }> {
    const url = await assertSafeUrl(rawUrl);
    await this.ensureBrowser({ foreground: true });
    return this.enqueue(async () => {
      const attached = await this.attachNewTarget(url.toString());
      try {
        await this.connection?.send('Page.bringToFront', {}, attached.sessionId, 10_000);
        await this.connection?.send(
          'Target.activateTarget',
          { targetId: attached.targetId },
          undefined,
          10_000,
        );
      } catch {
        // 部分浏览器版本不支持 Target.activateTarget，已通过 Page.bringToFront 尽力前置。
      }
      await bringBrowserToFront(this.browserProcess?.pid);
      return { tabId: attached.targetId, url: url.toString() };
    });
  }

  async withTab<T>(
    rawUrl: string,
    fn: (tab: CdpTab) => Promise<T>,
    options: WithTabOptions = {},
  ): Promise<T> {
    const isData = rawUrl.startsWith('data:text/html');
    if (isData) {
      if (options.allowDataUrl !== true) {
        throw new MediaDeskError('ERR_SSRF_BLOCKED', '仅内部卡片渲染器允许 data:text/html 页面。');
      }
    } else {
      await assertSafeUrl(rawUrl);
    }
    return this.enqueue(async () => {
      await this.waitRateLimit(options.rateLimitKey ?? safeHostOf(rawUrl));
      const timeoutMs = options.timeoutMs ?? 30_000;
      const attached = await this.attachNewTarget(undefined, options.background === true);
      try {
        if (!isData) {
          await this.connection?.send(
            'Page.navigate',
            { url: rawUrl, transitionType: 'typed' },
            attached.sessionId,
            timeoutMs,
          );
        } else {
          await this.connection?.send(
            'Page.navigate',
            { url: rawUrl },
            attached.sessionId,
            timeoutMs,
          );
        }
        await this.waitReady(attached.sessionId, timeoutMs);
        if (options.initialWaitMs !== undefined && options.initialWaitMs > 0) {
          await delay(options.initialWaitMs);
        }
        if (options.waitMs !== undefined && options.waitMs > 0) {
          await delay(options.waitMs);
        }
        const tab = this.createTabHandle(attached.targetId, attached.sessionId, {
          skipHumanGate: options.skipHumanGate === true,
        });
        return await fn(tab);
      } finally {
        await this.closeTarget(attached.targetId);
      }
    });
  }

  async detectHumanGate(
    tab: CdpTab,
    platform: string,
    options: { positiveSelector?: string } = {},
  ): Promise<void> {
    if (tab.skipHumanGate === true) {
      return;
    }
    const raw = await tab.evaluateSafe<Omit<HumanGateSnapshot, 'hasPositiveContent'>>(
      HUMAN_GATE_SNAPSHOT_SCRIPT,
      10_000,
    );
    if (raw === null) {
      return;
    }
    let hasPositiveContent = false;
    if (options.positiveSelector !== undefined && options.positiveSelector.length > 0) {
      hasPositiveContent =
        (await tab.evaluateSafe<boolean>(
          `(() => { const el = document.querySelector(${JSON.stringify(options.positiveSelector)}); return Boolean(el && (el.innerText || el.textContent || '').trim().length > 0); })()`,
          5000,
        )) === true;
    }
    const snapshot: HumanGateSnapshot = { ...raw, hasPositiveContent };
    const signal = detectHumanGateSignals(snapshot);
    if (signal.blocked) {
      throw new NeedsHumanActionError({ platform, url: snapshot.url, reason: signal.reason });
    }
  }

  /** 查看专用 Chromium 当前所有标签页（支撑登录后自动检测闭环）。 */
  async listOpenTargets(): Promise<OpenTarget[]> {
    const connection = await this.ensureConnected();
    const result = await connection.send<{
      targetInfos?: Array<{ targetId?: string; type?: string; url?: string; title?: string }>;
    }>('Target.getTargets', {}, undefined, 10_000);
    return (result.targetInfos ?? [])
      .filter((target) => typeof target.targetId === 'string' && target.type === 'page')
      .map((target) => ({
        targetId: target.targetId as string,
        type: target.type ?? 'page',
        url: typeof target.url === 'string' ? target.url : '',
        title: typeof target.title === 'string' ? target.title : '',
      }));
  }

  /** 对已打开的某个标签页执行表达式（不新建、不关闭用户标签页）。 */
  async evaluateTarget<T>(
    targetId: string,
    expression: string,
    timeoutMs = 30_000,
  ): Promise<T | null> {
    const connection = await this.ensureConnected();
    let sessionId: string;
    try {
      const attached = await connection.send<{ sessionId?: string }>(
        'Target.attachToTarget',
        { targetId, flatten: true },
        undefined,
        10_000,
      );
      if (typeof attached.sessionId !== 'string') {
        return null;
      }
      sessionId = attached.sessionId;
    } catch {
      return null;
    }
    try {
      await connection.send('Runtime.enable', {}, sessionId, 5000).catch(() => undefined);
      return await this.evaluate<T>(sessionId, expression, timeoutMs);
    } catch {
      return null;
    } finally {
      await connection
        .send('Target.detachFromTarget', { sessionId }, undefined, 5000)
        .catch(() => undefined);
    }
  }

  async bringToFront(): Promise<void> {
    await bringBrowserToFront(this.browserProcess?.pid);
  }

  dispose(): void {
    this.connection?.close();
    this.connection = null;
    this.socket = null;
  }

  private createTabHandle(
    id: string,
    sessionId: string,
    options: { skipHumanGate?: boolean } = {},
  ): CdpTab {
    return {
      id,
      sessionId,
      ...(options.skipHumanGate === true ? { skipHumanGate: true } : {}),
      evaluate: <T>(expression: string): Promise<T> => this.evaluate<T>(sessionId, expression),
      evaluateSafe: <T>(expression: string, timeoutMs?: number): Promise<T | null> =>
        this.evaluateSafe<T>(sessionId, expression, timeoutMs ?? 30_000),
      waitFor: (expression: string, timeoutMs?: number): Promise<boolean> =>
        this.waitFor(sessionId, expression, timeoutMs ?? 15_000),
      waitForValue: <T>(
        expression: string,
        opts: { timeoutMs: number; intervalMs?: number; accept?: (value: T) => boolean },
      ): Promise<T | null> => this.waitForValue<T>(sessionId, expression, opts),
      navigate: (url: string, timeoutMs?: number): Promise<void> =>
        this.navigateTab(sessionId, url, timeoutMs ?? 30_000),
      scrollContainer: (selector?: string): Promise<void> =>
        this.scrollContainer(sessionId, selector),
      captureScreenshot: (options: ScreenshotOptions): Promise<Buffer> =>
        this.captureScreenshot(sessionId, options),
      currentUrl: (): Promise<string> => this.evaluate<string>(sessionId, 'location.href'),
      bodyText: (limit?: number): Promise<string> =>
        this.evaluate<string>(
          sessionId,
          `(document.body ? document.body.innerText : '').slice(0, ${Math.max(1, limit ?? 6000)})`,
        ),
    };
  }

  private async enqueue<T>(task: () => Promise<T>): Promise<T> {
    return this.queue.enqueue(task);
  }

  private async waitRateLimit(key: string): Promise<void> {
    const min = this.options.minIntervalMs ?? 2500;
    const last = this.lastStartedAt.get(key) ?? 0;
    const wait = last + min - Date.now();
    if (wait > 0) {
      logger.info('CDP 平台冷却等待', { key, waitMs: wait });
      await delay(wait);
    }
    this.lastStartedAt.set(key, Date.now());
  }

  private async probe(): Promise<{ browser: string; webSocketDebuggerUrl: string }> {
    const endpoint = `http://127.0.0.1:${this.port}/json/version`;
    const response = await this.fetchImpl(endpoint, {
      redirect: 'error',
      signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) {
      throw new MediaDeskError('ERR_IO', `CDP 探测失败：HTTP ${response.status}`);
    }
    const payload: unknown = await response.json();
    if (typeof payload !== 'object' || payload === null) {
      throw new MediaDeskError('ERR_IO', 'CDP 探测返回格式无效。');
    }
    const record = payload as Record<string, unknown>;
    const wsUrl = record['webSocketDebuggerUrl'];
    if (typeof wsUrl !== 'string') {
      throw new MediaDeskError('ERR_IO', 'CDP 探测缺少 webSocketDebuggerUrl。');
    }
    const validation = validateDebuggerWebSocketUrl(wsUrl, this.port);
    if (!validation.ok) {
      throw new MediaDeskError('ERR_IO', `拒绝不安全的 CDP 调试地址：${validation.reason}`);
    }
    return {
      browser: typeof record['Browser'] === 'string' ? record['Browser'] : 'Chromium',
      webSocketDebuggerUrl: wsUrl,
    };
  }

  private async ensureConnected(): Promise<CdpConnection> {
    if (this.connection !== null && !this.connection.isClosed) {
      return this.connection;
    }
    const probe = await this.probe();
    const ctor = websocketConstructor();
    const socket = new ctor(probe.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new MediaDeskError('ERR_IO', 'CDP WebSocket 连接超时。'));
      }, 5000);
      socket.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });
      socket.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new MediaDeskError('ERR_IO', 'CDP WebSocket 连接失败。'));
      });
    });
    this.socket = socket;
    const connection = new CdpConnection(socket);
    connection.onEvent((message) => {
      if (message.method === 'Page.javascriptDialogOpening' && message.sessionId !== undefined) {
        void connection
          .send('Page.handleJavaScriptDialog', { accept: true }, message.sessionId, 5000)
          .catch(() => undefined);
      }
    });
    this.connection = connection;
    return connection;
  }

  private async attachNewTarget(
    url?: string,
    background = false,
  ): Promise<{ targetId: string; sessionId: string }> {
    const connection = await this.ensureConnected();
    const created = await connection.send<{ targetId: string }>(
      'Target.createTarget',
      {
        url: url === undefined ? 'about:blank' : url,
        background,
        newWindow: false,
      },
      undefined,
      15_000,
    );
    if (typeof created.targetId !== 'string' || created.targetId.length === 0) {
      throw new MediaDeskError('ERR_IO', 'CDP 未能创建采集标签页。');
    }
    const attached = await connection.send<{ sessionId: string }>(
      'Target.attachToTarget',
      { targetId: created.targetId, flatten: true },
      undefined,
      15_000,
    );
    if (typeof attached.sessionId !== 'string' || attached.sessionId.length === 0) {
      await this.closeTarget(created.targetId);
      throw new MediaDeskError('ERR_IO', 'CDP 未能附着采集标签页。');
    }
    await connection.send('Page.enable', {}, attached.sessionId, 10_000);
    await connection.send('Runtime.enable', {}, attached.sessionId, 10_000);
    return { targetId: created.targetId, sessionId: attached.sessionId };
  }

  private async closeTarget(targetId: string): Promise<void> {
    try {
      await this.connection?.send('Target.closeTarget', { targetId }, undefined, 10_000);
    } catch (error) {
      logger.warn('关闭 CDP 标签页失败（可能已被用户关闭）。', {
        targetId,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async waitReady(sessionId: string, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const state = await this.evaluate<string>(sessionId, 'document.readyState', 5000);
        if (state === 'complete' || state === 'interactive') {
          return;
        }
      } catch {
        // 导航过程中 Runtime 上下文会重建，继续轮询。
      }
      await delay(200);
    }
    throw new MediaDeskError('ERR_IO', '页面加载超时（专用 Chromium）。');
  }

  private async evaluate<T>(sessionId: string, expression: string, timeoutMs = 30_000): Promise<T> {
    const connection = await this.ensureConnected();
    const result = await connection.send<{
      result?: { value?: unknown; description?: string };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    }>(
      'Runtime.evaluate',
      {
        expression,
        returnByValue: true,
        awaitPromise: true,
        userGesture: true,
        timeout: timeoutMs,
      },
      sessionId,
      timeoutMs + 5000,
    );
    if (result.exceptionDetails !== undefined) {
      throw new MediaDeskError(
        'ERR_IO',
        `页面脚本执行失败：${result.exceptionDetails.text ?? '未知异常'}`,
        result.exceptionDetails.exception?.description,
      );
    }
    return result.result?.value as T;
  }

  private async evaluateSafe<T>(
    sessionId: string,
    expression: string,
    timeoutMs = 30_000,
  ): Promise<T | null> {
    try {
      return await this.evaluate<T>(sessionId, expression, timeoutMs);
    } catch {
      // 导航期 Runtime 上下文重建 / 页面脚本异常：返回 null，由调用方决定是否继续轮询。
      return null;
    }
  }

  private async waitForValue<T>(
    sessionId: string,
    expression: string,
    opts: { timeoutMs: number; intervalMs?: number; accept?: (value: T) => boolean },
  ): Promise<T | null> {
    const deadline = Date.now() + opts.timeoutMs;
    const interval = Math.max(100, opts.intervalMs ?? 1000);
    while (Date.now() < deadline) {
      const value = await this.evaluateSafe<T>(sessionId, expression, 5000);
      if (value !== null) {
        const accepted = opts.accept === undefined ? Boolean(value) : opts.accept(value);
        if (accepted) {
          return value;
        }
      }
      await delay(interval);
    }
    return null;
  }

  private async navigateTab(
    sessionId: string,
    rawUrl: string,
    timeoutMs: number,
  ): Promise<void> {
    const url = await assertSafeUrl(rawUrl);
    await this.ensureConnected().then((connection) =>
      connection.send(
        'Page.navigate',
        { url: url.toString(), transitionType: 'typed' },
        sessionId,
        timeoutMs,
      ),
    );
    await this.waitReady(sessionId, timeoutMs);
  }

  private async waitFor(
    sessionId: string,
    expression: string,
    timeoutMs: number,
  ): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const value = await this.evaluate<unknown>(sessionId, `Boolean(${expression})`, 5000);
        if (value === true) {
          return true;
        }
      } catch {
        // 页面导航中上下文重建，继续等待。
      }
      await delay(200);
    }
    return false;
  }

  private async scrollContainer(sessionId: string, selector?: string): Promise<void> {
    const target =
      selector === undefined || selector.trim().length === 0
        ? 'document.scrollingElement || document.body'
        : `document.querySelector(${JSON.stringify(selector)})`;
    await this.evaluate<number>(
      sessionId,
      (() => {
        const element = `(${target})`;
        return `(() => { const el = ${element}; if (!el) return 0; el.scrollTop = el.scrollTop + Math.max(window.innerHeight * 0.9, 600); return el.scrollTop; })()`;
      })(),
      10_000,
    );
  }

  private async captureScreenshot(sessionId: string, options: ScreenshotOptions): Promise<Buffer> {
    const connection = await this.ensureConnected();
    await connection.send(
      'Emulation.setDeviceMetricsOverride',
      {
        width: options.width,
        height: options.height,
        deviceScaleFactor: 1,
        mobile: false,
        screenWidth: options.width,
        screenHeight: options.height,
      },
      sessionId,
      10_000,
    );
    await delay(120);
    const format = options.format ?? 'png';
    const captured = await connection.send<{ data: string }>(
      'Page.captureScreenshot',
      {
        format,
        fromSurface: true,
        captureBeyondViewport: false,
        ...(format === 'jpeg' ? { quality: options.quality ?? 90 } : {}),
      },
      sessionId,
      20_000,
    );
    return Buffer.from(captured.data, 'base64');
  }
}

function safeHostOf(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname;
  } catch {
    return 'internal';
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref();
  });
}

async function bringBrowserToFront(pid?: number): Promise<void> {
  try {
    if (process.platform === 'win32') {
      const processFilter =
        pid === undefined
          ? 'Get-Process -Name chrome,msedge,brave,chromium -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1'
          : `Get-Process -Id ${Math.round(pid)} -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1`;
      const script = [
        'Add-Type @"',
        'using System;',
        'using System.Runtime.InteropServices;',
        'public class MediaDeskForeground {',
        '  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);',
        '  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);',
        '}',
        '"@',
        `$p = ${processFilter}`,
        'if ($p) { [MediaDeskForeground]::ShowWindow($p.MainWindowHandle, 9) | Out-Null; [MediaDeskForeground]::SetForegroundWindow($p.MainWindowHandle) | Out-Null }',
      ].join('\n');
      await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        timeout: 8000,
        windowsHide: true,
      });
      return;
    }
    if (process.platform === 'darwin') {
      await execFileAsync(
        'osascript',
        [
          '-e',
          'tell application "System Events" to set frontmost of first process whose name contains "Chrome" to true',
        ],
        { timeout: 5000 },
      );
      return;
    }
    await execFileAsync('wmctrl', ['-a', 'Chrome'], { timeout: 5000 });
  } catch (error) {
    logger.warn('将专用浏览器切到前台失败（不影响继续采集）。', {
      message: error instanceof Error ? error.message : String(error),
    });
  }
}
