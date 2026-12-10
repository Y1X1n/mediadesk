import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type { AnalyticsMetric } from '../../index.js';
import type { AppContext } from '../context.js';
import {
  asRecord,
  optionalNumberOrNull,
  readOptionalNullableString,
  readOptionalNumber,
  readOptionalString,
  readString,
} from './util.js';
import type { LegacyHandler } from './settings.js';

function metricOf(raw: unknown): AnalyticsMetric {
  return raw === 'reads' || raw === 'plays' || raw === 'new_followers' ? raw : 'followers';
}

const AUTH_MODES = ['oauth', 'official_api', 'public_profile', 'portal_manual', 'manual'] as const;
type ChannelAuthMode = (typeof AUTH_MODES)[number];

function authModeOf(value: unknown): ChannelAuthMode | undefined {
  return typeof value === 'string' && AUTH_MODES.includes(value as ChannelAuthMode)
    ? (value as ChannelAuthMode)
    : undefined;
}

export function createAnalyticsHandlers(ctx: AppContext): Map<string, LegacyHandler> {
  const handlers = new Map<string, LegacyHandler>();

  handlers.set('analytics.overview', async (payload) => {
    const record = asRecord(payload);
    const rangeDays = readOptionalNumber(record, 'rangeDays');
    return ctx.engine.analyticsOverview(metricOf(record['metric']), rangeDays ?? 7);
  });
  handlers.set('analytics.platforms', async () => ctx.engine.listChannelPlatforms());
  handlers.set('analytics.listChannels', async () => ctx.engine.analytics.listChannelAccounts());
  handlers.set('analytics.upsertChannel', async (payload) => {
    const record = asRecord(payload);
    const id = readOptionalString(record, 'id');
    const accountId = readOptionalNullableString(record, 'accountId');
    const platformUid = readOptionalNullableString(record, 'platformUid');
    const profileUrl = readOptionalNullableString(record, 'profileUrl');
    const avatarUrl = readOptionalNullableString(record, 'avatarUrl');
    const oauthExpiresAt = readOptionalNullableString(record, 'oauthExpiresAt');
    const authMode = authModeOf(record['authMode']);
    const followers = optionalNumberOrNull(record, 'followers');
    const totalReads = optionalNumberOrNull(record, 'totalReads');
    const totalPlays = optionalNumberOrNull(record, 'totalPlays');
    const totalLikes = optionalNumberOrNull(record, 'totalLikes');
    return ctx.engine.upsertChannelAccount({
      platform: readString(record, 'platform'),
      handleName: readString(record, 'handleName'),
      ...(id === undefined ? {} : { id }),
      ...(accountId === undefined ? {} : { accountId }),
      ...(platformUid === undefined ? {} : { platformUid }),
      ...(profileUrl === undefined ? {} : { profileUrl }),
      ...(avatarUrl === undefined ? {} : { avatarUrl }),
      ...(oauthExpiresAt === undefined ? {} : { oauthExpiresAt }),
      ...(authMode === undefined ? {} : { authMode }),
      ...(followers === undefined ? {} : { followers }),
      ...(totalReads === undefined ? {} : { totalReads }),
      ...(totalPlays === undefined ? {} : { totalPlays }),
      ...(totalLikes === undefined ? {} : { totalLikes }),
    });
  });
  handlers.set('analytics.oauthConnect', async (payload) => {
    const record = asRecord(payload);
    const platform = readString(record, 'platform');
    if (
      platform !== 'youtube' &&
      platform !== 'x' &&
      platform !== 'douyin' &&
      platform !== 'bilibili'
    ) {
      throw new Error(`平台「${platform}」不支持 OAuth 授权。`);
    }
    const clientSecret = readOptionalString(record, 'clientSecret');
    const redirectPort = readOptionalNumber(record, 'redirectPort');
    const accountId = readOptionalNullableString(record, 'accountId');
    return ctx.engine.connectChannelOAuth({
      platform,
      clientId: readString(record, 'clientId'),
      ...(clientSecret === undefined ? {} : { clientSecret }),
      ...(redirectPort === undefined ? {} : { redirectPort: Math.round(redirectPort) }),
      ...(accountId === undefined ? {} : { accountId }),
    });
  });
  handlers.set('analytics.inspectProfile', async (payload) => {
    const record = asRecord(payload);
    const platformUid = readOptionalNullableString(record, 'platformUid');
    const profileUrl = readOptionalNullableString(record, 'profileUrl');
    return ctx.engine.inspectChannelProfile({
      platform: readString(record, 'platform'),
      ...(platformUid === undefined ? {} : { platformUid }),
      ...(profileUrl === undefined ? {} : { profileUrl }),
    });
  });
  handlers.set('analytics.deleteChannel', async (payload) => {
    ctx.engine.deleteChannelAccount(readString(asRecord(payload), 'id'));
    return { deleted: true };
  });
  handlers.set('analytics.recordSnapshot', async (payload) => {
    const record = asRecord(payload);
    const statDate = readOptionalString(record, 'statDate');
    const followers = optionalNumberOrNull(record, 'followers');
    const newFollowers = optionalNumberOrNull(record, 'newFollowers');
    const reads = optionalNumberOrNull(record, 'reads');
    const plays = optionalNumberOrNull(record, 'plays');
    return ctx.engine.recordChannelSnapshot({
      channelAccountId: readString(record, 'channelAccountId'),
      ...(statDate === undefined ? {} : { statDate }),
      ...(followers === undefined ? {} : { followers }),
      ...(newFollowers === undefined ? {} : { newFollowers }),
      ...(reads === undefined ? {} : { reads }),
      ...(plays === undefined ? {} : { plays }),
    });
  });
  handlers.set('analytics.importFilePath', async (payload) => {
    const filePath = readString(asRecord(payload), 'path');
    const buffer = await readFile(filePath);
    return ctx.engine.importChannelSnapshotsFile(new Uint8Array(buffer), basename(filePath));
  });
  handlers.set('analytics.syncOfficial', async (payload) =>
    ctx.engine.syncOfficialChannel(readString(asRecord(payload), 'id')),
  );
  handlers.set('analytics.listSnapshots', async (payload) =>
    ctx.engine.listChannelSnapshots(readString(asRecord(payload), 'id')),
  );
  handlers.set('analytics.diagnose', async (payload) =>
    ctx.engine.diagnoseChannel(readString(asRecord(payload), 'id')),
  );

  return handlers;
}
