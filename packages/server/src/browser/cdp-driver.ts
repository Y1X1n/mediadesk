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
  evaluate<T>(expression: string): Promise<T>;
  waitFor(expression: string, timeoutMs?: number): Promise<boolean>;
  scrollContainer(selector?: string): Promise<void>;
  captureScreenshot(options: ScreenshotOptions): Promise<Buffer>;
  currentUrl(): Promise<string>;
  bodyText(limit?: number): Promise<string>;
}

export interface WithTabOptions {
  waitMs?: number;
  timeoutMs?: number;
  rateLimitKey?: string;
  allowDataUrl?: boolean;
  background?: boolean;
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

const HUMAN_GATE_BODY_PATTERNS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  { pattern: /扫码登录/, reason: '页面要求扫码登录' },
  { pattern: /手机号登录/, reason: '页面要求手机号登录' },
  { pattern: /请先登录/, reason: '页面要求先登录' },
  { pattern: /请登录后/, reason: '页面要求登录后继续' },
  { pattern: /登录后查看/, reason: '页面要求登录后查看' },
  { pattern: /请完成验证/, reason: '页面要求完成人机验证' },
  { pattern: /安全验证/, reason: '页面要求安全验证' },
  { pattern: /滑块验证/, reason: '页面要求滑块验证' },
  { pattern: /拖动滑块/, reason: '页面要求滑块验证' },
  { pattern: /访问异常/, reason: '平台风控提示访问异常' },
  { pattern: /操作频繁/, reason: '平台提示操作频繁' },
  { pattern: /verify you are human/i, reason: '页面要求人机验证' },
  { pattern: /captcha/i, reason: '页面出现验证码' },
];

const HUMAN_GATE_PATH_PATTERNS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  { pattern: /\/login(?:\/|$|\?)/i, reason: '页面跳转到登录页' },
  { pattern: /passport/i, reason: '页面跳转到统一登录页' },
  { pattern: /\/sso(?:\/|$|\?)/i, reason: '页面跳转到 SSO 登录页' },
  { pattern: /\/captcha/i, reason: '页面跳转到验证码页' },
];

export interface HumanGateSignal {
  blocked: boolean;
  reason: string;
}

/** 纯函数：根据 URL / 标题 / 可见正文判断是否需要人工登录或验证（绝不尝试绕过）。 */
export function detectHumanGateSignals(input: {
  url: string;
  title?: string;
  bodyText?: string;
}): HumanGateSignal {
  const path = (() => {
    try {
      return new URL(input.url).pathname;
    } catch {
      return input.url;
    }
  })();
  for (const rule of HUMAN_GATE_PATH_PATTERNS) {
    if (rule.pattern.test(path)) {
      return { blocked: true, reason: rule.reason };
    }
  }
  const body = `${input.title ?? ''}\n${input.bodyText ?? ''}`;
  for (const rule of HUMAN_GATE_BODY_PATTERNS) {
    if (rule.pattern.test(body)) {
      return { blocked: true, reason: rule.reason };
    }
  }
  return { blocked: false, reason: '' };
}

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
        if (options.waitMs !== undefined && options.waitMs > 0) {
          await delay(options.waitMs);
        }
        const tab = this.createTabHandle(attached.targetId, attached.sessionId);
        return await fn(tab);
      } finally {
        await this.closeTarget(attached.targetId);
      }
    });
  }

  async detectHumanGate(tab: CdpTab, platform: string): Promise<void> {
    const url = await tab.currentUrl();
    const title = await tab.evaluate<string>('document.title').catch(() => '');
    const bodyText = await tab.bodyText(6000);
    const signal = detectHumanGateSignals({ url, title, bodyText });
    if (signal.blocked) {
      throw new NeedsHumanActionError({ platform, url, reason: signal.reason });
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

  private createTabHandle(id: string, sessionId: string): CdpTab {
    return {
      id,
      sessionId,
      evaluate: <T>(expression: string): Promise<T> => this.evaluate<T>(sessionId, expression),
      waitFor: (expression: string, timeoutMs?: number): Promise<boolean> =>
        this.waitFor(sessionId, expression, timeoutMs ?? 15_000),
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
