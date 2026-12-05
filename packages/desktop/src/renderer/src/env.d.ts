/// <reference types="vite/client" />

import type { MediaDeskApi } from '../../shared/ipc';

declare global {
  interface Window {
    mdesk: MediaDeskApi;
  }
}

export {};