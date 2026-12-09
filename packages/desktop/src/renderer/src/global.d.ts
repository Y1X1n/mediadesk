import type { MediadeskApi } from '../../shared/types';

declare global {
  interface Window {
    mediadesk: MediadeskApi;
  }
}

export {};
