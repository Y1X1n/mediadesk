import type { BrowserWindow } from 'electron';
import type { MediaDeskEngine } from '@mediadesk/engine';
import type { SecretStore } from '../secret-store.js';

export interface IpcContext {
  getEngine(): MediaDeskEngine;
  getWindow(): BrowserWindow | undefined;
  secretStore: SecretStore;
  userDataDir: string;
  switchWorkspace(root: string): Promise<void>;
}
