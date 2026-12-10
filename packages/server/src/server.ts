import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Server } from 'node:http';
import { ChromiumCdpDriver } from './browser/cdp-driver.js';
import { detectLocalTools } from './infra/tool-detect.js';
import { logger } from './infra/logger.js';
import { MediaDeskError } from './infra/errors.js';
import {
  LocalSecretVault,
  VaultCredentialPersistence,
  ensurePrivateDir,
} from './infra/secret-vault.js';
import { loadOrCreateServerSecret } from './infra/server-secret.js';
import { createEngine, type MediaDeskEngine } from './index.js';
import { createMediaDeskHttpServer } from './http/server.js';
import type { AppContext } from './http/context.js';

const DEFAULT_PORT = 8790;
const PORT_SCAN_LIMIT = 10;
const envPort = Number(process.env['MEDIADESK_PORT'] ?? '');
const CONFIGURED_PORT =
  Number.isInteger(envPort) && envPort >= 1024 && envPort <= 65535 ? envPort : DEFAULT_PORT;

export interface MediaDeskServerOptions {
  homeDir?: string;
  userDataDir?: string;
  workspaceRoot?: string;
  webDistDir?: string;
  port?: number;
}

export interface MediaDeskServerAddress {
  url: string;
  port: number;
  webToken: string;
}

interface BrowserSettings {
  browserPath: string | null;
  port: number;
  minIntervalMs: number;
}

function defaultHomeDir(): string {
  return process.env['MEDIADESK_HOME']?.trim() || join(homedir(), '.mediadesk');
}

function defaultWorkspaceRoot(): string {
  return process.env['MEDIADESK_WORKSPACE']?.trim() || join(homedir(), 'MediaDeskWorkspace');
}

function defaultWebDist(): string {
  return fileURLToPath(new URL('../../web/dist/', import.meta.url));
}

function readBrowserSettings(engine: MediaDeskEngine, homeDir: string): BrowserSettings {
  const stored = engine.getSetting<Record<string, unknown>>('browser.config', {});
  return {
    browserPath: typeof stored['browserPath'] === 'string' ? stored['browserPath'] : null,
    port:
      typeof stored['port'] === 'number' &&
      Number.isInteger(stored['port']) &&
      stored['port'] >= 1024 &&
      stored['port'] <= 65535
        ? stored['port']
        : 9333,
    minIntervalMs:
      typeof stored['minIntervalMs'] === 'number' && stored['minIntervalMs'] >= 1000
        ? stored['minIntervalMs']
        : 2500,
  };
  void homeDir;
}

/**
 * MediaDeskServer 门面：纯 Node 引擎 + 本地加密库 + HTTP/SSE 服务 + 专用 Chromium CDP 驱动。
 * 不依赖任何桌面壳，不启动原生 C++ 扩展。
 */
export class MediaDeskServer {
  readonly engine: MediaDeskEngine;
  readonly vault: LocalSecretVault;
  readonly cdp: ChromiumCdpDriver;
  readonly userDataDir: string;
  readonly uploadsDir: string;
  readonly webDistDir: string;
  readonly webToken: string;
  private httpServer: Server | null = null;
  private readonly context: AppContext;
  private listeningPort = 0;

  private constructor(input: {
    engine: MediaDeskEngine;
    vault: LocalSecretVault;
    cdp: ChromiumCdpDriver;
    userDataDir: string;
    uploadsDir: string;
    webDistDir: string;
    webToken: string;
    port: number;
  }) {
    this.engine = input.engine;
    this.vault = input.vault;
    this.cdp = input.cdp;
    this.userDataDir = input.userDataDir;
    this.uploadsDir = input.uploadsDir;
    this.webDistDir = input.webDistDir;
    this.webToken = input.webToken;
    this.context = {
      engine: input.engine,
      cdp: input.cdp,
      vault: input.vault,
      webToken: input.webToken,
      port: input.port,
      userDataDir: input.userDataDir,
      uploadsDir: input.uploadsDir,
      webDistDir: input.webDistDir,
      startedAt: new Date().toISOString(),
    };
  }

  static async create(options: MediaDeskServerOptions = {}): Promise<MediaDeskServer> {
    const homeDir = resolve(options.homeDir ?? defaultHomeDir());
    const userDataDir = resolve(options.userDataDir ?? homeDir);
    const workspaceRoot = resolve(options.workspaceRoot ?? defaultWorkspaceRoot());
    const webDistDir = resolve(options.webDistDir ?? defaultWebDist());
    await ensurePrivateDir(homeDir);
    const vault = await LocalSecretVault.open(homeDir);
    const secret = await loadOrCreateServerSecret(homeDir);
    const engine = createEngine({
      workspaceRoot,
      credentialPersistence: new VaultCredentialPersistence(vault),
    });
    await engine.init();
    engine.setDetectedTools(await detectLocalTools());
    const browserSettings = readBrowserSettings(engine, homeDir);
    const cdp = new ChromiumCdpDriver({
      profileDir: join(homeDir, 'chrome-profile'),
      port: browserSettings.port,
      browserPath: browserSettings.browserPath,
      minIntervalMs: browserSettings.minIntervalMs,
      allowLaunch: process.env['MEDIADESK_ALLOW_BROWSER_LAUNCH'] !== '0',
    });
    engine.attachBrowser(cdp);
    const uploadsDir = join(homeDir, 'uploads');
    await ensurePrivateDir(uploadsDir);
    logger.info('MediaDesk v6 核心已初始化', {
      workspaceRoot,
      homeDir,
      schemaVersion: engine.describe().schemaVersion,
      vaultEntries: vault.status().entryCount,
    });
    return new MediaDeskServer({
      engine,
      vault,
      cdp,
      userDataDir,
      uploadsDir,
      webDistDir,
      webToken: secret.webToken,
      port: options.port ?? CONFIGURED_PORT,
    });
  }

  async start(preferredPort = this.context.port): Promise<MediaDeskServerAddress> {
    if (this.httpServer !== null) {
      return this.address();
    }
    for (let offset = 0; offset < PORT_SCAN_LIMIT; offset += 1) {
      const port = preferredPort + offset;
      const context: AppContext = { ...this.context, port };
      const server = createMediaDeskHttpServer(context);
      try {
        await listen(server, port);
        const bound = server.address();
        const actualPort =
          typeof bound === 'object' && bound !== null && 'port' in bound ? bound.port : port;
        this.context.port = actualPort;
        context.port = actualPort;
        this.listeningPort = actualPort;
        this.httpServer = server;
        return this.address();
      } catch (error) {
        server.close();
        if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') {
          throw new MediaDeskError(
            'ERR_IO',
            `本地服务启动失败（端口 ${port}）。`,
            error instanceof Error ? error.message : String(error),
          );
        }
      }
    }
    throw new MediaDeskError(
      'ERR_IO',
      `端口 ${preferredPort}-${preferredPort + PORT_SCAN_LIMIT - 1} 均被占用，无法启动 MediaDesk 服务。`,
    );
  }

  address(): MediaDeskServerAddress {
    if (this.listeningPort === 0) {
      throw new MediaDeskError('ERR_IO', 'MediaDesk 服务尚未启动。');
    }
    return {
      url: `http://127.0.0.1:${this.listeningPort}`,
      port: this.listeningPort,
      webToken: this.webToken,
    };
  }

  async stop(): Promise<void> {
    if (this.httpServer !== null) {
      const server = this.httpServer;
      this.httpServer = null;
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      });
    }
    this.cdp.dispose();
    this.engine.close();
    this.listeningPort = 0;
  }
}

function listen(server: Server, port: number): Promise<void> {
  return new Promise((resolveListen, rejectListen) => {
    const onError = (error: Error): void => {
      server.removeListener('listening', onListening);
      rejectListen(error);
    };
    const onListening = (): void => {
      server.removeListener('error', onError);
      resolveListen();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}
