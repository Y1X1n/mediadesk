import { basename } from 'node:path';
import { BrowserWindow, clipboard, ipcMain } from 'electron';
import { z } from 'zod';
import { loadCapabilities, initAccount, resolveAppStateDir, toMdeskError } from '@mediadesk/core';
import type {
  CreateSheetTaskInput,
  ScriptTaskInput,
  SelectScriptTaskInput,
  TaskDto,
  TaskFilterInput,
  UiResult,
} from '../shared/ipc.js';
import { readAccountList, readArtifactPreview, readSheetDetail, readSheetList } from './data.js';
import { readSheetDelivery } from './delivery.js';
import { readAgentInfo } from './agent.js';
import { DeconstructData } from './deconstruct.js';
import { ConnectorData } from './connectors.js';
import { DataCenterData } from './data-center.js';
import { DirectorData } from './director.js';
import { RadarData } from './radar.js';
import { RewriteData } from './rewrite.js';
import { ScriptVersionData } from './script-versions.js';
import { WechatData } from './wechat.js';
import { PublishData } from './publish.js';
import { OnboardingStore } from './onboarding.js';
import { SecureStore } from './secure.js';
import { createElectronSafeStorageBackend } from './safe-storage-backend.js';
import { writeDiagnostics } from './diagnostics.js';
import { cleanLogFiles, listLogFiles, writeDiagnosticsBundle } from './diagnostics-bundle.js';
import { readUnacknowledgedCrash, ackCrash } from './crash.js';
import { bootstrapProvidersConfig, providersConfigExists } from './providers-bootstrap.js';
import { TaskQueue } from './tasks.js';
import { createTaskExecutors } from './workflows.js';
import {
  accountInput,
  accountCreateSchema,
  artifactPreviewInputSchema,
  connectorAccountSchema,
  connectorConnectSchema,
  connectorListSchema,
  directorDecideSchema,
  directorAdoptSchema,
  dataCenterSummarySchema,
  metricsImportSchema,
  directorDiscussionSchema,
  directorExtractFromReportSchema,
  directorExtractSchema,
  directorKeepReferenceSchema,
  directorProposalInputSchema,
  directorKeepReportReferenceSchema,
  directorSaveAngleSchema,
  clipboardWriteSchema,
  createSheetTaskSchema,
  deconstructCreateSheetSchema,
  emptyInput,
  crashAckSchema,
  parseInput,
  scriptTaskSchema,
  selectTaskSchema,
  sheetInput,
  taskFilterSchema,
  taskIdInputSchema,
  taskIdSchema,
  wechatGenerateSchema,
  wechatPublishSchema,
  publishTaskInputSchema,
  publishManualCompleteSchema,
  radarAddTopicSchema,
  radarFilterSchema,
  radarImportSchema,
  radarRemoveTopicSchema,
  scriptVersionRecordSchema,
  scriptVersionSelectSchema,
  scriptVersionTeleprompterSchema,
  rewriteFinalizeSchema,
  rewriteRunSchema,
  onboardingUpdateSchema,
  secureSetSchema,
  secureRemoveSchema,
} from './ipc-schemas.js';

function stripUndefined<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined),
  ) as T;
}

function delayForE2e(): Promise<void> {
  const raw = Number(process.env['MEDESK_E2E_DELAY_MS'] ?? 0);
  if (!Number.isFinite(raw) || raw <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolveDelay) => setTimeout(resolveDelay, Math.min(raw, 5000)));
}

async function invoke<T>(work: () => Promise<T>): Promise<UiResult<T>> {
  try {
    await delayForE2e();
    return { ok: true, data: await work() };
  } catch (error) {
    const normalized = toMdeskError(error);
    return {
      ok: false,
      error: {
        code: normalized.code,
        message: normalized.message,
        ...(normalized.remediation === undefined
          ? {}
          : { remediation: normalized.remediation }),
        ...(normalized.details === undefined ? {} : { details: normalized.details }),
      },
    };
  }
}

export interface IpcContext {
  root: string;
  version: string;
  appDir?: string;
}

function broadcastTask(task: TaskDto): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send('mdesk:task:event', task);
  }
}

export async function registerIpc(context: IpcContext): Promise<void> {
  const appDir = context.appDir ?? process.env['MEDESK_E2E_APP_DIR'] ?? resolveAppStateDir({ env: process.env });
  // secure 在 queue 之前创建：真实模型任务需从 safeStorage 读取引导页保存的 key。
  const secure = new SecureStore({ appDir, backend: createElectronSafeStorageBackend() });
  const queue = new TaskQueue({
    root: context.root,
    appDir,
    executors: createTaskExecutors({ root: context.root, appDir, secure }),
    onEvent: broadcastTask,
  });
  await queue.init();
  const radar = await RadarData.create({ root: context.root, appDir });
  const rewrite = new RewriteData({ root: context.root, appDir });
  const scriptVersions = new ScriptVersionData(context.root);
  const onboarding = new OnboardingStore({ appDir });
  // E2E 专用：仅 fixture 模式下暴露给 Playwright 主进程断言真实 safeStorage 往返。
  if (process.env['MEDESK_E2E_FIXTURE'] === '1') {
    (globalThis as unknown as { __mdeskSecureForE2e?: SecureStore }).__mdeskSecureForE2e = secure;
  }
  const deconstruct = new DeconstructData({ root: context.root, appDir });
  const connectors = new ConnectorData({ appDir });
  const dataCenter = new DataCenterData(context.root, connectors);
  const director = new DirectorData({ root: context.root });
  const wechat = new WechatData({
    root: context.root,
    appDir,
    onProgress: (event) => {
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send('mdesk:wechat:publish-progress', event);
      }
    },
  });
  const publish = new PublishData({ root: context.root, appDir });
  ipcMain.handle('mdesk:app:info', async (_event, payload: unknown) => {
    return invoke(async () => {
      parseInput(emptyInput, payload);
      const fixture = process.env['MEDESK_E2E_FIXTURE'] === '1';
      const capabilities = await loadCapabilities(context.root, process.env);
      return {
        version: context.version,
        // 渲染进程只需要显示名；真实绝对 root 仅保留在 main 进程。
        root: basename(context.root) || '<root>',
        offline: true as const,
        fixture,
        capabilities: {
          videoRender: capabilities.video_render,
          jianyingExport: capabilities.jianying_export,
        },
      };
    });
  });

  ipcMain.handle('mdesk:accounts:list', async (_event, payload: unknown) => {
    return invoke(async () => {
      parseInput(emptyInput, payload);
      return readAccountList(context.root);
    });
  });

  ipcMain.handle('mdesk:accounts:create', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(accountCreateSchema, payload);
      // 已存在由 initAccount 抛 MD_ACC_EXISTS（退出 4），不覆盖；非法 id 抛 MD_ACC_INVALID_ID。
      const result = await initAccount({
        root: context.root,
        id: input.id,
        mode: input.mode,
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.role === undefined ? {} : { role: input.role }),
        ...(input.audience === undefined ? {} : { audience: input.audience }),
      });
      return { accountId: result.accountId, mode: result.mode };
    });
  });

  ipcMain.handle('mdesk:sheets:list', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(accountInput, payload);
      return readSheetList(context.root, input.accountId);
    });
  });

  ipcMain.handle('mdesk:sheet:read', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(sheetInput, payload);
      return readSheetDetail(context.root, input.accountId, input.sheetId);
    });
  });

  ipcMain.handle('mdesk:sheet:artifact-preview', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(artifactPreviewInputSchema, payload);
      return readArtifactPreview(context.root, input.accountId, input.sheetId, input.path);
    });
  });

  ipcMain.handle('mdesk:sheet:delivery', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(sheetInput, payload);
      return readSheetDelivery(context.root, input);
    });
  });

  ipcMain.handle('mdesk:tasks:list', async (_event, payload: unknown) => {
    return invoke(async () => {
      const filter = parseInput(taskFilterSchema, payload ?? {});
      const tasks = await queue.list(filter as TaskFilterInput);
      return { tasks, recovery: queue.recoverySummary() };
    });
  });

  ipcMain.handle('mdesk:tasks:get', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(taskIdInputSchema, payload);
      return queue.get(input.taskId);
    });
  });

  ipcMain.handle('mdesk:tasks:create-sheet', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(createSheetTaskSchema, payload) as CreateSheetTaskInput;
      return queue.create('sheet_new', input as unknown as Record<string, unknown>);
    });
  });

  ipcMain.handle('mdesk:tasks:generate-script', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(scriptTaskSchema, payload) as ScriptTaskInput;
      // 离线演示（MEDIADESK_OFFLINE=1 或显式 offline）用 fixture；否则调用真实模型。
      const offline = input.offline === true || process.env['MEDIADESK_OFFLINE'] === '1';
      return queue.create('script_generate', {
        ...input,
        offline,
      } as unknown as Record<string, unknown>);
    });
  });

  ipcMain.handle('mdesk:tasks:select-script', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(selectTaskSchema, payload) as SelectScriptTaskInput;
      return queue.create('sheet_select', input as unknown as Record<string, unknown>);
    });
  });

  ipcMain.handle('mdesk:tasks:generate-prep', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(scriptTaskSchema, payload) as ScriptTaskInput;
      return queue.create('prep_generate', input as unknown as Record<string, unknown>);
    });
  });

  ipcMain.handle('mdesk:tasks:cancel', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(taskIdInputSchema, payload);
      return queue.cancel(input.taskId);
    });
  });

  ipcMain.handle('mdesk:tasks:retry', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(taskIdInputSchema, payload);
      return queue.retry(input.taskId);
    });
  });

  ipcMain.handle('mdesk:tasks:export', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(
        z.object({
          format: z.enum(['csv', 'json']),
          taskId: taskIdSchema.optional(),
        }).strict(),
        payload,
      );
      return {
        format: input.format,
        content: await queue.exportLogs(input.format, input.taskId),
      };
    });
  });

  ipcMain.handle('mdesk:agent:info', async (_event, payload: unknown) => {
    return invoke(async () => {
      parseInput(emptyInput, payload);
      return readAgentInfo(context.root, await queue.list(), { appDir });
    });
  });

  ipcMain.handle('mdesk:clipboard:write', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(clipboardWriteSchema, payload);
      clipboard.writeText(input.text);
      return { copied: true as const };
    });
  });

  // E2E 默认视为已完成，避免向导遮挡既有用例；MEDESK_E2E_ONBOARDING=1 时保留真实未完成态。
  const e2eSkipOnboarding =
    process.env['MEDESK_E2E_FIXTURE'] === '1' && process.env['MEDESK_E2E_ONBOARDING'] !== '1';

  ipcMain.handle('mdesk:onboarding:get', async (_event, payload: unknown) => {
    return invoke(async () => {
      parseInput(emptyInput, payload);
      const view = await onboarding.read();
      if (e2eSkipOnboarding) {
        return {
          ...toOnboardingDto(view),
          state: { ...toOnboardingDto(view).state, skipped: true, completedAt: view.state.completed_at },
          complete: true,
        };
      }
      return toOnboardingDto(view);
    });
  });

  ipcMain.handle('mdesk:onboarding:update', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(onboardingUpdateSchema, payload);
      return toOnboardingDto(await onboarding.update(input));
    });
  });

  ipcMain.handle('mdesk:secure:status', async (_event, payload: unknown) => {
    return invoke(async () => {
      parseInput(emptyInput, payload);
      return secure.status();
    });
  });

  ipcMain.handle('mdesk:secure:set', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(secureSetSchema, payload);
      await secure.set(input.name, input.value);
      return secure.status();
    });
  });

  ipcMain.handle('mdesk:secure:remove', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(secureRemoveSchema, payload);
      await secure.delete(input.name);
      return secure.status();
    });
  });

  ipcMain.handle('mdesk:providers:status', async (_event, payload: unknown) => {
    return invoke(async () => {
      parseInput(emptyInput, payload);
      return { configured: await providersConfigExists(context.root) };
    });
  });

  ipcMain.handle('mdesk:providers:bootstrap', async (_event, payload: unknown) => {
    return invoke(async () => {
      parseInput(emptyInput, payload);
      const result = await bootstrapProvidersConfig(context.root);
      return { path: result.path, created: result.created, configured: true };
    });
  });

  ipcMain.handle('mdesk:publish:capabilities', async (_event, payload: unknown) => {
    return invoke(async () => {
      parseInput(emptyInput, payload);
      return { capabilities: publish.capabilities() };
    });
  });

  ipcMain.handle('mdesk:publish:list', async (_event, payload: unknown) => {
    return invoke(async () => {
      parseInput(emptyInput, payload);
      return { tasks: await publish.list() };
    });
  });

  ipcMain.handle('mdesk:publish:export', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(publishTaskInputSchema, payload);
      return publish.exportTask(input);
    });
  });

  ipcMain.handle('mdesk:publish:manual-complete', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(publishManualCompleteSchema, payload);
      return publish.manualComplete(input);
    });
  });

  ipcMain.handle('mdesk:publish:export-text', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(publishTaskInputSchema, payload);
      return publish.exportText(input);
    });
  });

  ipcMain.handle('mdesk:publish:reveal', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(publishTaskInputSchema, payload);
      const { exportDir } = await publish.exportTask(input);
      // 仅允许打开导出目录（main 生成、path-guard 内），不接收任意路径。
      const { shell } = await import('electron');
      const error = await shell.openPath(exportDir);
      return { opened: error === '' };
    });
  });

  ipcMain.handle('mdesk:wechat:status', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(accountInput, payload);
      return wechat.status(input.accountId);
    });
  });

  ipcMain.handle('mdesk:wechat:read', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(sheetInput, payload);
      return wechat.read(input);
    });
  });

  ipcMain.handle('mdesk:wechat:generate', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(wechatGenerateSchema, payload);
      return wechat.generate(input);
    });
  });

  ipcMain.handle('mdesk:wechat:titles', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(sheetInput, payload);
      return wechat.titleCandidates(input);
    });
  });

  ipcMain.handle('mdesk:wechat:cover', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(sheetInput, payload);
      return wechat.cover(input);
    });
  });

  ipcMain.handle('mdesk:wechat:export', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(sheetInput, payload);
      return wechat.export(input);
    });
  });

  ipcMain.handle('mdesk:wechat:readback', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(sheetInput, payload);
      return wechat.readback(input);
    });
  });

  ipcMain.handle('mdesk:wechat:publish', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(wechatPublishSchema, payload);
      return wechat.publish(input);
    });
  });

  ipcMain.handle('mdesk:diagnostics:export', async (_event, payload: unknown) => {
    return invoke(async () => {
      parseInput(emptyInput, payload);
      const secureStatus = await secure.status();
      return writeDiagnostics({
        appDir,
        version: context.version,
        root: context.root,
        platform: process.platform,
        arch: process.arch,
        safeStorage: {
          available: secureStatus.available,
          backend: secureStatus.backend,
          insecure: secureStatus.insecure,
        },
      });
    });
  });

  ipcMain.handle('mdesk:diagnostics:bundle', async (_event, payload: unknown) => {
    return invoke(async () => {
      parseInput(emptyInput, payload);
      const secureStatus = await secure.status();
      return writeDiagnosticsBundle({
        appDir,
        root: context.root,
        version: context.version,
        platform: process.platform,
        arch: process.arch,
        safeStorage: {
          available: secureStatus.available,
          backend: secureStatus.backend,
          insecure: secureStatus.insecure,
        },
      });
    });
  });

  ipcMain.handle('mdesk:logs:list', async (_event, payload: unknown) => {
    return invoke(async () => {
      parseInput(emptyInput, payload);
      return { files: await listLogFiles(appDir) };
    });
  });

  ipcMain.handle('mdesk:logs:clean', async (_event, payload: unknown) => {
    return invoke(async () => {
      parseInput(emptyInput, payload);
      return cleanLogFiles({ appDir });
    });
  });

  ipcMain.handle('mdesk:recovery:crash', async (_event, payload: unknown) => {
    return invoke(async () => {
      parseInput(emptyInput, payload);
      const latest = await readUnacknowledgedCrash(appDir);
      if (latest === undefined) {
        return null;
      }
      return {
        at: latest.record.at,
        kind: latest.record.kind,
        message: latest.record.message,
        fileName: latest.fileName,
        hint: '上次异常退出；已恢复可见任务状态（running 已标记失败需重试，queued 保留）',
      };
    });
  });

  ipcMain.handle('mdesk:recovery:crash-ack', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(crashAckSchema, payload);
      await ackCrash(appDir, input.fileName);
      return { fileName: input.fileName };
    });
  });

  ipcMain.handle('mdesk:about', async (_event, payload: unknown) => {
    return invoke(async () => {
      parseInput(emptyInput, payload);
      return onboarding.about(context.version);
    });
  });

  ipcMain.handle('mdesk:rewrite:read', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(sheetInput, payload);
      return rewrite.readReport(input.accountId, input.sheetId);
    });
  });

  ipcMain.handle('mdesk:rewrite:run', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(rewriteRunSchema, payload);
      return rewrite.run(input);
    });
  });

  ipcMain.handle('mdesk:rewrite:finalize', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(rewriteFinalizeSchema, payload);
      return rewrite.finalize(input);
    });
  });

  ipcMain.handle('mdesk:rewrite:deconstruct-source', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(sheetInput, payload);
      return rewrite.sourceFromDeconstruct(input.accountId, input.sheetId);
    });
  });

  ipcMain.handle('mdesk:deconstruct:read', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(sheetInput, payload);
      return deconstruct.readReport(input.accountId, input.sheetId);
    });
  });

  ipcMain.handle('mdesk:deconstruct:run', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(sheetInput, payload);
      return deconstruct.run(input.accountId, input.sheetId);
    });
  });

  ipcMain.handle('mdesk:deconstruct:create-sheet', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(deconstructCreateSheetSchema, payload);
      return deconstruct.createSheetFromReport(input);
    });
  });

  ipcMain.handle('mdesk:radar:config', async (_event, payload: unknown) => {
    return invoke(async () => {
      parseInput(emptyInput, payload);
      return radar.configDto();
    });
  });

  ipcMain.handle('mdesk:radar:search', async (_event, payload: unknown) => {
    return invoke(async () => {
      const filter = parseInput(radarFilterSchema, payload ?? {});
      return radar.search(stripUndefined(filter));
    });
  });

  ipcMain.handle('mdesk:radar:topics:list', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(accountInput, payload);
      return { topics: await radar.listTopics(input.accountId) };
    });
  });

  ipcMain.handle('mdesk:radar:topics:add', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(radarAddTopicSchema, payload);
      return radar.addTopic(input);
    });
  });

  ipcMain.handle('mdesk:radar:topics:remove', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(radarRemoveTopicSchema, payload);
      return radar.removeTopic(input.accountId, input.topicId);
    });
  });

  ipcMain.handle('mdesk:radar:export-csv', async (_event, payload: unknown) => {
    return invoke(async () => {
      const filter = parseInput(radarFilterSchema, payload ?? {});
      return radar.exportCsv(stripUndefined(filter));
    });
  });

  ipcMain.handle('mdesk:director:extract-angles', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(directorExtractSchema, payload);
      return director.extractAngles(input);
    });
  });

  ipcMain.handle('mdesk:director:extract-angles-from-report', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(directorExtractFromReportSchema, payload);
      return director.extractAnglesFromReport(input);
    });
  });

  ipcMain.handle('mdesk:director:keep-report-reference', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(directorKeepReportReferenceSchema, payload);
      return director.keepReportReference(input);
    });
  });

  ipcMain.handle('mdesk:director:save-angle', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(directorSaveAngleSchema, payload);
      return director.saveAngle(input);
    });
  });

  ipcMain.handle('mdesk:director:list-angles', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(accountInput, payload);
      return { angles: await director.listAngles(input.accountId) };
    });
  });

  ipcMain.handle('mdesk:director:run-discussion', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(directorDiscussionSchema, payload);
      return director.runDiscussion(input);
    });
  });

  ipcMain.handle('mdesk:director:list-proposals', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(accountInput, payload);
      return { proposals: await director.listProposals(input.accountId) };
    });
  });

  ipcMain.handle('mdesk:director:decision-history', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(directorProposalInputSchema, payload);
      return director.decisionHistory(input);
    });
  });

  ipcMain.handle('mdesk:director:decide', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(directorDecideSchema, payload);
      return director.decide(input);
    });
  });

  ipcMain.handle('mdesk:director:resubmit', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(directorProposalInputSchema, payload);
      return director.resubmit(input);
    });
  });

  ipcMain.handle('mdesk:director:adopt', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(directorAdoptSchema, payload);
      return director.adopt(input);
    });
  });

  ipcMain.handle('mdesk:director:keep-reference', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(directorKeepReferenceSchema, payload);
      return radar.keepReference(input);
    });
  });
  ipcMain.handle('mdesk:radar:import', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(radarImportSchema, payload);
      return radar.importReferences(input);
    });
  });

  ipcMain.handle('mdesk:script-version:list', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(sheetInput, payload);
      return scriptVersions.list(input);
    });
  });

  ipcMain.handle('mdesk:script-version:record-human', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(scriptVersionRecordSchema, payload);
      return scriptVersions.recordHuman(input);
    });
  });

  ipcMain.handle('mdesk:script-version:select', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(scriptVersionSelectSchema, payload);
      return scriptVersions.select(input);
    });
  });

  ipcMain.handle('mdesk:script-version:teleprompter', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(scriptVersionTeleprompterSchema, payload);
      return scriptVersions.teleprompter(input);
    });
  });


  ipcMain.handle('mdesk:connectors:list', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(connectorListSchema, payload ?? {});
      return { accounts: await connectors.list(input.accountId) };
    });
  });

  ipcMain.handle('mdesk:data-center:summary', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(dataCenterSummarySchema, payload);
      return dataCenter.summary(input);
    });
  });

  ipcMain.handle('mdesk:data-center:import-metrics', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(metricsImportSchema, payload);
      return dataCenter.importMetrics(input);
    });
  });

  ipcMain.handle('mdesk:connectors:connect', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(connectorConnectSchema, payload);
      return connectors.connect(input);
    });
  });

  ipcMain.handle('mdesk:connectors:verify', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(connectorAccountSchema, payload);
      return connectors.verify(input.platformAccountId, input.accountId);
    });
  });

  ipcMain.handle('mdesk:connectors:disconnect', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(connectorAccountSchema, payload);
      return connectors.disconnect(input.platformAccountId);
    });
  });
}

function toOnboardingDto(view: Awaited<ReturnType<OnboardingStore['read']>>): {
  state: {
    root: string | null;
    accountId: string | null;
    providersConfigured: boolean;
    asrMode: 'cloud' | 'local' | null;
    cloudConsent: boolean;
    complianceAccepted: boolean;
    skipped: boolean;
    completedAt: string | null;
  };
  steps: Array<{ key: string; label: string; done: boolean; required: boolean }>;
  complete: boolean;
  needsConsent: boolean;
} {
  return {
    state: {
      root: view.state.root,
      accountId: view.state.accountId,
      providersConfigured: view.state.providersConfigured,
      asrMode: view.state.asrMode,
      cloudConsent: view.state.cloudConsent,
      complianceAccepted: view.state.complianceAccepted,
      skipped: view.state.skipped,
      completedAt: view.state.completed_at,
    },
    steps: view.steps,
    complete: view.complete,
    needsConsent: view.needsConsent,
  };
}
