import type { ChromiumCdpDriver } from '../browser/cdp-driver.js';
import type { LocalSecretVault } from '../infra/secret-vault.js';
import type { MediaDeskEngine } from '../index.js';

export interface AppContext {
  engine: MediaDeskEngine;
  cdp: ChromiumCdpDriver;
  vault: LocalSecretVault;
  webToken: string;
  port: number;
  userDataDir: string;
  uploadsDir: string;
  webDistDir: string;
  startedAt: string;
}

export function okEnvelope<T>(data: T): { ok: true; data: T } {
  return { ok: true, data };
}
