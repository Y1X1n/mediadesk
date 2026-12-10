import type { MaitianPlatform } from '../types.js';
import { bilibiliAdapter } from './bilibili.js';
import { channelsAdapter } from './channels.js';
import { douyinAdapter } from './douyin.js';
import { wechatAdapter } from './wechat.js';
import { xhsAdapter } from './xhs.js';
import { xAdapter } from './x.js';
import { youtubeAdapter } from './youtube.js';
import type { MaitianPlatformAdapter } from './types.js';

export const PLATFORM_ADAPTERS: Readonly<Record<MaitianPlatform, MaitianPlatformAdapter>> = {
  bilibili: bilibiliAdapter,
  douyin: douyinAdapter,
  xhs: xhsAdapter,
  channels: channelsAdapter,
  wechat: wechatAdapter,
  youtube: youtubeAdapter,
  x: xAdapter,
};

export {
  bilibiliAdapter,
  douyinAdapter,
  xhsAdapter,
  channelsAdapter,
  wechatAdapter,
  youtubeAdapter,
  xAdapter,
};
export type {
  MaitianPlatformAdapter,
  PlatformCheckResult,
  PlatformFollowersResult,
  PlatformWorkItem,
} from './types.js';
