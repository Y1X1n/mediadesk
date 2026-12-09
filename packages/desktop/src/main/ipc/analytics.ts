import { dialog } from 'electron';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type { IpcContext } from './context.js';
import type { AnalyticsMetric } from '@mediadesk/engine';
import { IPC } from '../../shared/types.js';
import {
  asRecord,
  handle,
  readOptionalNullableString,
  readOptionalNumber,
  readOptionalString,
  readString,
} from './util.js';

function metricOf(raw: unknown): AnalyticsMetric {
  return raw === 'reads' || raw === 'plays' || raw === 'new_followers' ? raw : 'followers';
}

function optionalNumberOrNull(
  record: Record<string, unknown>,
  field: string,
): number | null | undefined {
  if (!(field in record)) {
    return undefined;
  }
  if (record[field] === null || record[field] === '') {
    return null;
  }
  const value = readOptionalNumber(record, field);
  return value === undefined ? undefined : Math.round(value);
}

const AUTH_MODES = ['oauth', 'official_api', 'public_profile', 'portal_manual', 'manual'] as const;
type ChannelAuthMode = (typeof AUTH_MODES)[number];

function authModeOf(value: unknown): ChannelAuthMode | undefined {
  return typeof value === 'string' && AUTH_MODES.includes(value as ChannelAuthMode)
    ? (value as ChannelAuthMode)
    : undefined;
}

export function registerAnalyticsIpc(ctx: IpcContext): void {
  handle(IPC.analyticsOverview, async (payload) => {
    const record = asRecord(payload);
    const rangeDays = readOptionalNumber(record, 'rangeDays');
    return ctx
      .getEngine()
      .analyticsOverview(metricOf(record['metric']), rangeDays === undefined ? 7 : rangeDays);
  });

  handle(IPC.analyticsPlatforms, async () => ctx.getEngine().listChannelPlatforms());

  handle(IPC.analyticsListChannels, async () => ctx.getEngine().analytics.listChannelAccounts());

  handle(IPC.analyticsUpsertChannel, async (payload) => {
    const record = asRecord(payload);
    const id = readOptionalString(record, 'id');
    const accountId = readOptionalNullableString(record, 'accountId');
    const platformUid = readOptionalNullableString(record, 'platformUid');
    const profileUrl = readOptionalNullableString(record, 'profileUrl');
    const avatarUrl = readOptionalNullableString(record, 'avatarUrl');
    const oauthExpiresAt = readOptionalNullableString(record, 'oauthExpiresAt');
    return ctx.getEngine().upsertChannelAccount({
      platform: readString(record, 'platform'),
      handleName: readString(record, 'handleName'),
      ...(id === undefined ? {} : { id }),
      ...(accountId === undefined ? {} : { accountId }),
      ...(platformUid === undefined ? {} : { platformUid }),
      ...(profileUrl === undefined ? {} : { profileUrl }),
      ...(avatarUrl === undefined ? {} : { avatarUrl }),
      ...(oauthExpiresAt === undefined ? {} : { oauthExpiresAt }),
      ...(authModeOf(record['authMode']) === undefined
        ? {}
        : { authMode: authModeOf(record['authMode']) }),
      ...(optionalNumberOrNull(record, 'followers') === undefined
        ? {}
        : { followers: optionalNumberOrNull(record, 'followers') }),
      ...(optionalNumberOrNull(record, 'totalReads') === undefined
        ? {}
        : { totalReads: optionalNumberOrNull(record, 'totalReads') }),
      ...(optionalNumberOrNull(record, 'totalPlays') === undefined
        ? {}
        : { totalPlays: optionalNumberOrNull(record, 'totalPlays') }),
      ...(optionalNumberOrNull(record, 'totalLikes') === undefined
        ? {}
        : { totalLikes: optionalNumberOrNull(record, 'totalLikes') }),
    });
  });

  handle(IPC.analyticsOauthConnect, async (payload) => {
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
    return ctx.getEngine().connectChannelOAuth({
      platform,
      clientId: readString(record, 'clientId'),
      ...(clientSecret === undefined ? {} : { clientSecret }),
      ...(redirectPort === undefined ? {} : { redirectPort: Math.round(redirectPort) }),
      ...(accountId === undefined ? {} : { accountId }),
    });
  });

  handle(IPC.analyticsInspectProfile, async (payload) => {
    const record = asRecord(payload);
    const platformUid = readOptionalNullableString(record, 'platformUid');
    const profileUrl = readOptionalNullableString(record, 'profileUrl');
    return ctx.getEngine().inspectChannelProfile({
      platform: readString(record, 'platform'),
      ...(platformUid === undefined ? {} : { platformUid }),
      ...(profileUrl === undefined ? {} : { profileUrl }),
    });
  });

  handle(IPC.analyticsDeleteChannel, async (payload) => {
    const record = asRecord(payload);
    ctx.getEngine().deleteChannelAccount(readString(record, 'id'));
    return { deleted: true };
  });

  handle(IPC.analyticsRecordSnapshot, async (payload) => {
    const record = asRecord(payload);
    const statDate = readOptionalString(record, 'statDate');
    return ctx.getEngine().recordChannelSnapshot({
      channelAccountId: readString(record, 'channelAccountId'),
      ...(statDate === undefined ? {} : { statDate }),
      ...(optionalNumberOrNull(record, 'followers') === undefined
        ? {}
        : { followers: optionalNumberOrNull(record, 'followers') }),
      ...(optionalNumberOrNull(record, 'newFollowers') === undefined
        ? {}
        : { newFollowers: optionalNumberOrNull(record, 'newFollowers') }),
      ...(optionalNumberOrNull(record, 'reads') === undefined
        ? {}
        : { reads: optionalNumberOrNull(record, 'reads') }),
      ...(optionalNumberOrNull(record, 'plays') === undefined
        ? {}
        : { plays: optionalNumberOrNull(record, 'plays') }),
    });
  });

  handle(IPC.analyticsImportFile, async () => {
    const win = ctx.getWindow();
    const options = {
      title: '导入账号数据（CSV / TSV / XLSX）',
      properties: ['openFile' as const],
      filters: [{ name: '表格文件', extensions: ['csv', 'tsv', 'xlsx'] }],
    };
    const result =
      win === undefined
        ? await dialog.showOpenDialog(options)
        : await dialog.showOpenDialog(win, options);
    const path = result.filePaths[0];
    if (result.canceled || path === undefined) {
      return null;
    }
    const buffer = await readFile(path);
    return ctx.getEngine().importChannelSnapshotsFile(new Uint8Array(buffer), basename(path));
  });

  handle(IPC.analyticsSyncOfficial, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().syncOfficialChannel(readString(record, 'id'));
  });

  handle(IPC.analyticsListSnapshots, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().listChannelSnapshots(readString(record, 'id'));
  });

  handle(IPC.analyticsDiagnose, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().diagnoseChannel(readString(record, 'id'));
  });
}
