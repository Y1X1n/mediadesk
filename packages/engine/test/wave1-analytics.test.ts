import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux';
import {
  completeStructuredJson,
  createEngine,
  createZip,
  type MediaDeskEngine,
} from '../src/index.js';

let root: string;
let engine: MediaDeskEngine;
let faux: ReturnType<typeof fauxProvider>;

function dateOffset(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mediadesk-w1-'));
  engine = createEngine({
    workspaceRoot: root,
    credentialPersistence: { load: async () => null, save: async () => undefined },
  });
  await engine.init();
  faux = fauxProvider();
  engine.models.models.setProvider(faux.provider);
});

afterAll(async () => {
  engine.close();
  await rm(root, { recursive: true, force: true });
});

test('空数据总览：总粉丝为 null、趋势点全 null，绝不补 0', () => {
  const empty = engine.analyticsOverview('followers', 7);
  expect(empty.totalFollowers).toBeNull();
  expect(empty.series).toHaveLength(7);
  expect(empty.series.every((point) => point.value === null)).toBe(true);
  expect(empty.channels).toHaveLength(0);
});

test('快照趋势按日期聚合：缺失日期为 null，总粉丝取最新非空值', () => {
  const channel = engine.upsertChannelAccount({
    platform: 'douyin',
    handleName: '趋势测试号',
  });
  engine.recordChannelSnapshot({
    channelAccountId: channel.id,
    statDate: dateOffset(2),
    followers: 5000,
    newFollowers: 80,
    reads: null,
  });
  engine.recordChannelSnapshot({
    channelAccountId: channel.id,
    statDate: dateOffset(0),
    followers: 5200,
    newFollowers: 200,
    reads: 900,
  });
  const second = engine.upsertChannelAccount({ platform: 'xiaohongshu', handleName: '空粉丝号' });
  engine.recordChannelSnapshot({
    channelAccountId: second.id,
    statDate: dateOffset(1),
    followers: null,
    reads: null,
  });

  const overview = engine.analyticsOverview('followers', 7);
  expect(overview.totalFollowers).toBe(5200);
  const byDate = new Map(overview.series.map((point) => [point.date, point.value]));
  expect(byDate.get(dateOffset(0))).toBe(5200);
  expect(byDate.get(dateOffset(2))).toBe(5000);
  expect(byDate.get(dateOffset(3))).toBeNull();
  expect(
    overview.series.every((point) => point.value === null || Number.isFinite(point.value)),
  ).toBe(true);
});

test('CSV 导入：中文单位解析、空指标为 null、二次导入幂等', async () => {
  const csv = [
    '平台,账号,日期,粉丝,新增粉丝,阅读,播放',
    `小红书,CSV测试号,${dateOffset(0)},3.7万,,1234,`,
    `小红书,CSV测试号,${dateOffset(0)},3.7万,,1234,`,
  ].join('\n');
  const first = await engine.importChannelSnapshots(csv);
  expect(first.snapshots).toBe(2);
  await engine.importChannelSnapshots(csv);
  const channelBefore = engine.analytics
    .listChannelAccounts()
    .filter((item) => item.handleName === 'CSV测试号');
  expect(channelBefore).toHaveLength(1);
  const channel = engine.analytics
    .listChannelAccounts()
    .find((item) => item.handleName === 'CSV测试号');
  expect(channel?.followers).toBe(37000);
  const snapshots = engine.listChannelSnapshots(channel?.id ?? '');
  expect(snapshots[0]?.followers).toBe(37000);
  expect(snapshots[0]?.plays).toBeNull();
  expect(snapshots).toHaveLength(1);
});

test('纯 TS 解析 XLSX（ZIP+XML）并走同一校验管道', async () => {
  const today = dateOffset(0);
  const shared = `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>平台</t></si><si><t>账号</t></si><si><t>日期</t></si><si><t>粉丝</t></si><si><t>阅读</t></si></sst>`;
  const sheet = `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c></row>
<row r="2"><c r="A2" t="inlineStr"><is><t>bilibili</t></is></c><c r="B2" t="inlineStr"><is><t>XLSX号</t></is></c><c r="C2" t="inlineStr"><is><t>${today}</t></is></c><c r="D2"><v>123</v></c><c r="E2"><v>456</v></c></row>
</sheetData></worksheet>`;
  const workbook = `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const rels = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;
  const zip = createZip([
    { name: 'xl/workbook.xml', data: workbook },
    { name: 'xl/_rels/workbook.xml.rels', data: rels },
    { name: 'xl/sharedStrings.xml', data: shared },
    { name: 'xl/worksheets/sheet1.xml', data: sheet },
  ]);
  const result = await engine.importChannelSnapshotsFile(new Uint8Array(zip), 'account.xlsx');
  expect(result.snapshots).toBe(1);
  const channel = engine.analytics
    .listChannelAccounts()
    .find((item) => item.handleName === 'XLSX号');
  expect(channel?.platform).toBe('bilibili');
  const snapshots = engine.listChannelSnapshots(channel?.id ?? '');
  expect(snapshots[0]?.followers).toBe(123);
  expect(snapshots[0]?.reads).toBe(456);
});

test('completeStructuredJson 自动修复一次并拒绝二次失败', async () => {
  const schema = z.object({ ok: z.boolean(), value: z.number() });
  faux.setResponses([
    fauxAssistantMessage('这不是 JSON'),
    fauxAssistantMessage(JSON.stringify({ ok: true, value: 5 })),
  ]);
  const repaired = await completeStructuredJson({
    models: engine.models,
    schema,
    systemPrompt: '测试',
    userPrompt: '输出 {ok:true,value:5}',
  });
  expect(repaired.value).toBe(5);
  expect(faux.state.callCount).toBeGreaterThanOrEqual(2);

  faux.setResponses([
    fauxAssistantMessage('{"ok":"bad"}'),
    fauxAssistantMessage('{"ok":"still-bad"}'),
  ]);
  await expect(
    completeStructuredJson({
      models: engine.models,
      schema,
      systemPrompt: '测试',
      userPrompt: '输出 JSON',
    }),
  ).rejects.toMatchObject({ code: 'ERR_AI_SCHEMA_INVALID' });
});
