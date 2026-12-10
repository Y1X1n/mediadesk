import type {
  AccountCreateDto,
  AccountDto,
  AccountUpdateDto,
  AnalyticsOverviewDto,
  AngleDto,
  AppInfoDto,
  AsrInfoDto,
  BreakdownSummaryDto,
  CardDeckDto,
  CardDeckSummaryDto,
  CardExportResultDto,
  CardSlideDto,
  ChannelAccountDto,
  ChannelDiagnosisDto,
  ChannelPlatformDto,
  ChannelProfileDto,
  ChannelSnapshotDto,
  CommentAnalysisDto,
  ComplianceHitDto,
  ConnectionTestDto,
  CopilotEventDto,
  CopilotMessageDto,
  CopilotSendDto,
  CopilotSessionDto,
  CopyStateDto,
  CreateProjectDto,
  CreationEventDto,
  CreatorDto,
  CreatorOverviewDto,
  CreatorWorkDto,
  CustomProviderDto,
  DeaiRewriteResultDto,
  DeaiScanDto,
  DeepBreakdownReportDto,
  DeepseekSearchItemDto,
  DeepseekToolsInfoDto,
  DeconstructResultDto,
  DiscoverColumnDto,
  DiscoverSyncResultDto,
  EditPlanDto,
  ErrorEnvelope,
  GenerateCoverRequestDto,
  GenerateCoverResultDto,
  ImportMediaDto,
  ImportStatsDto,
  IpcResult,
  JianyingExportDto,
  MaterialFilterDto,
  McpInfoDto,
  MediaAssetDto,
  MediaToolsStatusDto,
  MediaTranscribeResultDto,
  MediadeskApi,
  ModelCatalogDto,
  ModelsConfigDto,
  NewsFeedDto,
  NewsItemDto,
  NewsRefreshResultDto,
  ParsedShareDto,
  PlatformDto,
  PlatformExportResultDto,
  PrepDocsDto,
  ProjectDto,
  ProjectStage,
  ProviderOAuthEventDto,
  ProviderTestResultDto,
  PublishMetricsDto,
  PublishRecordDto,
  PublishVideoPrepareDto,
  RadarFilterDto,
  ReferenceDto,
  ResolverConfigDto,
  ResolverInfoDto,
  ResolvedContentItemDto,
  ResolvedCreatorDto,
  ReviewAnalysisDto,
  ReviewConfirmDto,
  SaveScriptDto,
  SaveScriptResultDto,
  ScriptReadDto,
  ScriptVersionDto,
  SnapshotImportResultDto,
  SubtitleCueDto,
  TopicAnalysisFilterDto,
  TopicCollectionDto,
  TopicItemDto,
  ViralScoreDto,
  WechatDraftResultDto,
  WechatExportDto,
  WechatInfoDto,
  WechatRenderDto,
  WechatThemeDto,
  YoutubeInfoDto,
} from '../shared/types';

export class ApiError extends Error {
  readonly code: string;
  readonly detail?: string;

  constructor(envelope: ErrorEnvelope) {
    super(envelope.message);
    this.name = 'ApiError';
    this.code = envelope.code;
    if (envelope.detail !== undefined) {
      this.detail = envelope.detail;
    }
  }
}

export async function unwrap<T>(promise: Promise<IpcResult<T>>): Promise<T> {
  const result = await promise;
  if (!result.ok) {
    throw new ApiError(result.error);
  }
  return result.data;
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return '发生未知错误。';
}

function isEnvelope(value: unknown): value is IpcResult<unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    record['ok'] === true ||
    (record['ok'] === false && typeof record['error'] === 'object' && record['error'] !== null)
  );
}

export async function apiRequest(
  path: string,
  init: RequestInit = {},
): Promise<IpcResult<unknown>> {
  try {
    const headers: Record<string, string> =
      typeof init.body === 'string' ? { 'Content-Type': 'application/json' } : {};
    const response = await fetch(path, {
      ...init,
      credentials: 'same-origin',
      headers: { ...headers, ...(init.headers ?? {}) },
    });
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (isEnvelope(payload)) {
      if (!response.ok && payload.ok) {
        return {
          ok: false,
          error: {
            code: 'ERR_INTERNAL',
            message: `本地服务返回异常状态 HTTP ${response.status}。`,
          },
        };
      }
      return payload;
    }
    return {
      ok: false,
      error: {
        code: 'ERR_INTERNAL',
        message: `本地服务响应格式无效（HTTP ${response.status}）。`,
      },
    };
  } catch (error) {
    return {
      ok: false,
      error: {
        code: 'ERR_INTERNAL',
        message: `无法连接本地服务：${error instanceof Error ? error.message : String(error)}`,
      },
    };
  }
}

export async function apiGet<T>(path: string): Promise<IpcResult<T>> {
  return (await apiRequest(path, { method: 'GET' })) as IpcResult<T>;
}

export async function apiPost<T>(path: string, payload?: unknown): Promise<IpcResult<T>> {
  return (await apiRequest(path, {
    method: 'POST',
    body: JSON.stringify(payload ?? {}),
  })) as IpcResult<T>;
}

async function legacy<T>(domain: string, action: string, payload?: unknown): Promise<IpcResult<T>> {
  return apiPost<T>(`/api/${domain}/${action}`, payload);
}

function pickFiles(options: { accept: string; multiple?: boolean }): Promise<File[]> {
  return new Promise((resolvePick) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = options.accept;
    input.multiple = options.multiple === true;
    input.style.display = 'none';
    let settled = false;
    const finish = (files: File[]): void => {
      if (settled) {
        return;
      }
      settled = true;
      input.remove();
      resolvePick(files);
    };
    input.addEventListener('change', () => {
      finish(input.files === null ? [] : Array.from(input.files));
    });
    const cancellable = input as unknown as { oncancel: (() => void) | null };
    cancellable.oncancel = () => {
      finish([]);
    };
    document.body.appendChild(input);
    input.click();
  });
}

async function uploadFiles(
  files: File[],
): Promise<IpcResult<{ files: Array<{ name: string; path: string; size: number }> }>> {
  const form = new FormData();
  for (const file of files) {
    form.append('file', file, file.name);
  }
  return (await apiRequest('/api/system/upload', { method: 'POST', body: form })) as IpcResult<{
    files: Array<{ name: string; path: string; size: number }>;
  }>;
}

export function downloadText(name: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const listenerSets = {
  copilot: new Set<(event: CopilotEventDto) => void>(),
  writing: new Set<(event: CreationEventDto) => void>(),
  oauth: new Set<(event: ProviderOAuthEventDto) => void>(),
};

async function readEventStream(
  response: Response,
  onEvent: (event: unknown) => void,
): Promise<void> {
  if (response.body === null) {
    return;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    let separator = buffer.indexOf('\n\n');
    while (separator >= 0) {
      const chunk = buffer.slice(0, separator);
      buffer = buffer.slice(separator + 2);
      for (const line of chunk.split('\n')) {
        if (!line.startsWith('data:')) {
          continue;
        }
        const data = line.slice(5).trim();
        if (data.length === 0) {
          continue;
        }
        try {
          onEvent(JSON.parse(data));
        } catch {
          // 忽略无法解析的 SSE 片段。
        }
      }
      separator = buffer.indexOf('\n\n');
    }
  }
}

async function streamRequest(
  path: string,
  body: unknown,
  onEvent: (event: unknown) => void,
  timeoutMs = 600_000,
): Promise<IpcResult<unknown>> {
  try {
    const response = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (
      !response.ok ||
      response.headers.get('content-type')?.includes('application/json') === true
    ) {
      let payload: unknown = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (isEnvelope(payload)) {
        return payload;
      }
      return {
        ok: false,
        error: { code: 'ERR_INTERNAL', message: `流式接口失败（HTTP ${response.status}）。` },
      };
    }
    await readEventStream(response, onEvent);
    return { ok: true, data: { completed: true } };
  } catch (error) {
    return {
      ok: false,
      error: {
        code: 'ERR_INTERNAL',
        message: `流式接口异常：${error instanceof Error ? error.message : String(error)}`,
      },
    };
  }
}

async function openWorkspace(): Promise<IpcResult<{ opened: boolean }>> {
  const info = await apiGet<{ workspaceRoot: string }>('/api/system/workspace');
  if (!info.ok) {
    return { ok: false, error: info.error };
  }
  return apiPost<{ opened: boolean }>('/api/system/open-folder', {
    path: info.data.workspaceRoot,
  });
}

async function importViaUpload<T>(
  accept: string,
  multiple: boolean,
  path: string,
  extra: Record<string, unknown>,
  key: string,
): Promise<IpcResult<T | null>> {
  const files = await pickFiles({ accept, multiple });
  if (files.length === 0) {
    return { ok: true, data: null };
  }
  const uploaded = await uploadFiles(files);
  if (!uploaded.ok) {
    return { ok: false, error: uploaded.error };
  }
  return apiPost<T>(path, {
    ...extra,
    [key]: uploaded.data.files.map((file) => file.path),
  });
}

async function exportViaServer(
  path: string,
  body: unknown,
  fallbackName: string,
): Promise<IpcResult<{ savedPath: string | null }>> {
  const result = await apiPost<{ content?: unknown; filename?: unknown }>(path, body);
  if (!result.ok) {
    return result as IpcResult<{ savedPath: string | null }>;
  }
  const data = result.data;
  if (typeof data.content !== 'string') {
    return { ok: false, error: { code: 'ERR_INTERNAL', message: '导出内容为空。' } };
  }
  const filename = typeof data.filename === 'string' ? data.filename : fallbackName;
  downloadText(filename, data.content, filename.endsWith('.md') ? 'text/markdown' : 'text/plain');
  return { ok: true, data: { savedPath: filename } };
}

export const api: MediadeskApi = {
  settings: {
    info: () => apiGet<AppInfoDto>('/api/info'),
    catalog: () => legacy<ModelCatalogDto>('settings', 'catalog'),
    saveDefaults: (config: ModelsConfigDto) =>
      legacy<ModelCatalogDto>('settings', 'saveDefaults', config),
    saveCustomProviders: (list: CustomProviderDto[]) =>
      legacy<ModelCatalogDto>('settings', 'saveCustomProviders', list),
    saveKey: (input: { providerId: string; key: string }) =>
      legacy<{ maskedKey: string }>('settings', 'saveKey', input),
    deleteKey: (providerId: string) =>
      legacy<ModelCatalogDto>('settings', 'deleteKey', { providerId }),
    testProvider: (input: { provider?: string; modelId?: string }) =>
      legacy<ProviderTestResultDto>('settings', 'testProvider', input),
    startProviderOAuth: async (providerId: string) => {
      const result = await streamRequest('/api/settings/oauth/start', { providerId }, (event) => {
        if (typeof event !== 'object' || event === null) {
          return;
        }
        const payload = event as ProviderOAuthEventDto;
        if (typeof payload.requestId !== 'string') {
          return;
        }
        for (const listener of listenerSets.oauth) {
          listener(payload);
        }
      });
      return result as IpcResult<{ authType: 'oauth' }>;
    },
    submitProviderOAuthInput: (promptId: string, value: string) =>
      apiPost<{ accepted: boolean }>('/api/settings/oauth/input', { promptId, value }),
    logoutProvider: (providerId: string) =>
      legacy<{ loggedOut: boolean }>('settings', 'logoutProvider', { providerId }),
    onProviderOAuthEvent: (callback: (event: ProviderOAuthEventDto) => void) => {
      listenerSets.oauth.add(callback);
      return () => {
        listenerSets.oauth.delete(callback);
      };
    },
    pickWorkspace: () => apiGet<AppInfoDto>('/api/info'),
    openWorkspace,
    deepseekTools: () => legacy<DeepseekToolsInfoDto>('settings', 'deepseekTools'),
    saveDeepseekTools: (input: { enabled: boolean; baseUrl: string }) =>
      legacy<DeepseekToolsInfoDto>('settings', 'saveDeepseekTools', input),
    asrTools: () => legacy<AsrInfoDto>('settings', 'asrTools'),
    saveAsrTools: (input: { mode: 'deepseek' | 'whisper'; baseUrl: string; model: string }) =>
      legacy<AsrInfoDto>('settings', 'saveAsrTools', input),
    saveAsrKey: (key: string) => legacy<{ maskedKey: string }>('settings', 'saveAsrKey', { key }),
    resolverInfo: () => legacy<ResolverInfoDto>('settings', 'resolverInfo'),
    saveResolver: (input: ResolverConfigDto) =>
      legacy<ResolverInfoDto>('settings', 'saveResolver', input),
    saveResolverToken: (token: string) =>
      legacy<{ maskedKey: string }>('settings', 'saveResolverToken', { token }),
    testParser: () => legacy<ConnectionTestDto>('settings', 'testParser'),
    youtubeInfo: () => legacy<YoutubeInfoDto>('settings', 'youtubeInfo'),
    saveYoutubeKey: (key: string) =>
      legacy<{ maskedKey: string }>('settings', 'saveYoutubeKey', { key }),
    testYoutube: () => legacy<ConnectionTestDto>('settings', 'testYoutube'),
    saveYtdlpPath: (path: string | null) =>
      legacy<MediaToolsStatusDto>('settings', 'saveYtdlpPath', { path }),
    mcpInfo: () => legacy<McpInfoDto>('settings', 'mcpInfo'),
    saveMcp: (input: { enabled: boolean; port: number }) =>
      legacy<McpInfoDto>('settings', 'saveMcp', input),
    rotateMcpToken: () => legacy<{ maskedKey: string }>('settings', 'rotateMcpToken'),
    copyMcpConfig: async () => {
      const result = await legacy<{ config: string }>('settings', 'copyMcpConfig');
      if (!result.ok) {
        return { ok: false as const, error: result.error };
      }
      try {
        await navigator.clipboard.writeText(result.data.config);
      } catch {
        downloadText('mediadesk-mcp.json', result.data.config, 'application/json');
      }
      return { ok: true as const, data: { copied: true } };
    },
  },
  analytics: {
    overview: (metric: 'followers' | 'reads' | 'plays' | 'new_followers', rangeDays: number) =>
      legacy<AnalyticsOverviewDto>('analytics', 'overview', { metric, rangeDays }),
    platforms: () => legacy<ChannelPlatformDto[]>('analytics', 'platforms'),
    listChannels: () => legacy<ChannelAccountDto[]>('analytics', 'listChannels'),
    upsertChannel: (input: Record<string, unknown>) =>
      legacy<ChannelAccountDto>('analytics', 'upsertChannel', input),
    oauthConnect: (input: Record<string, unknown>) =>
      legacy<{ account: ChannelAccountDto; profile: ChannelProfileDto; expiresAt: string }>(
        'analytics',
        'oauthConnect',
        input,
      ),
    inspectProfile: (input: {
      platform: string;
      platformUid?: string | null;
      profileUrl?: string | null;
    }) => legacy<ChannelProfileDto>('analytics', 'inspectProfile', input),
    deleteChannel: (id: string) =>
      legacy<{ deleted: boolean }>('analytics', 'deleteChannel', { id }),
    listSnapshots: (id: string) =>
      legacy<ChannelSnapshotDto[]>('analytics', 'listSnapshots', { id }),
    recordSnapshot: (input: Record<string, unknown>) =>
      legacy<ChannelSnapshotDto>('analytics', 'recordSnapshot', input),
    importFile: async () => {
      const files = await pickFiles({ accept: '.csv,.tsv,.xlsx' });
      if (files.length === 0) {
        return { ok: true as const, data: null };
      }
      const uploaded = await uploadFiles(files);
      if (!uploaded.ok) {
        return { ok: false as const, error: uploaded.error };
      }
      const file = uploaded.data.files[0];
      return legacy<SnapshotImportResultDto>('analytics', 'importFilePath', { path: file?.path });
    },
    syncOfficial: (id: string) =>
      legacy<{ account: ChannelAccountDto; snapshot: ChannelSnapshotDto }>(
        'analytics',
        'syncOfficial',
        { id },
      ),
    diagnose: (id: string) =>
      legacy<{ diagnosis: ChannelDiagnosisDto; account: ChannelAccountDto }>(
        'analytics',
        'diagnose',
        { id },
      ),
  },
  portal: {
    open: (platform: string) =>
      legacy<{ opened: boolean; platform: string }>('portal', 'open', { platform }),
    sessionStatus: () => legacy<Record<string, boolean>>('portal', 'sessionStatus'),
    onSessionChanged: (_callback: () => void) => () => undefined,
  },
  resolver: {
    parse: (rawInput: string) => legacy<ParsedShareDto>('resolver', 'parse', { rawInput }),
    resolve: (rawInput: string, extractTranscript?: boolean) =>
      legacy<ResolvedContentItemDto>('resolver', 'resolve', { rawInput, extractTranscript }),
    resolveCreator: (rawInput: string) =>
      legacy<ResolvedCreatorDto>('resolver', 'creator', { rawInput }),
  },
  discover: {
    columns: () => legacy<DiscoverColumnDto[]>('discover', 'columns'),
    list: (filter: MaterialFilterDto) => legacy<ReferenceDto[]>('discover', 'list', filter),
    sync: (column: string, query?: string) =>
      legacy<DiscoverSyncResultDto>('discover', 'sync', { column, query }),
    setStatus: (id: string, status: string) =>
      legacy<ReferenceDto>('discover', 'setStatus', { id, status }),
    importResolved: (item: ResolvedContentItemDto) =>
      legacy<ReferenceDto>('discover', 'importResolved', item),
    exportCsv: (filter: MaterialFilterDto) =>
      legacy<{ csv: string }>('discover', 'exportCsv', filter),
  },
  news: {
    feeds: () => legacy<NewsFeedDto[]>('news', 'feeds'),
    upsertFeed: (input: Record<string, unknown>) =>
      legacy<NewsFeedDto>('news', 'upsertFeed', input),
    deleteFeed: (id: string) => legacy<{ deleted: boolean }>('news', 'deleteFeed', { id }),
    refresh: (feedIds?: string[]) => legacy<NewsRefreshResultDto>('news', 'refresh', { feedIds }),
    items: (filter?: Record<string, unknown>) => legacy<NewsItemDto[]>('news', 'items', filter),
    searchHot: (query: string) => legacy<DeepseekSearchItemDto[]>('news', 'searchHot', { query }),
    toggleBookmark: (id: string) => legacy<NewsItemDto>('news', 'toggleBookmark', { id }),
    sendToTopic: (id: string) => legacy<{ referenceId: string }>('news', 'sendToTopic', { id }),
    sendToShortCopy: (id: string) =>
      legacy<{ projectId: string }>('news', 'sendToShortCopy', { id }),
  },
  creators: {
    list: (platform?: string) => legacy<CreatorDto[]>('creators', 'list', { platform }),
    detail: (id: string, metric?: string) =>
      legacy<{ creator: CreatorDto; works: CreatorWorkDto[]; overview: CreatorOverviewDto }>(
        'creators',
        'detail',
        { id, metric },
      ),
    addFromUrl: (url: string) =>
      legacy<{ creator: CreatorDto; syncError: string | null }>('creators', 'addFromUrl', { url }),
    addManual: (input: Record<string, unknown>) =>
      legacy<CreatorDto>('creators', 'addManual', input),
    delete: (id: string) => legacy<{ deleted: boolean }>('creators', 'delete', { id }),
    syncWorks: (id: string) =>
      legacy<{ synced: number; inserted: number }>('creators', 'syncWorks', { id }),
    importWorksCsv: async (id: string) => {
      const result = await importViaUpload<{ rows: number; inserted: number; failed: number }>(
        '.csv',
        false,
        '/api/creators/importWorksCsvPaths',
        { id },
        'paths',
      );
      return result as IpcResult<{ rows: number; inserted: number; failed: number } | null>;
    },
  },
  copy: {
    state: (projectId: string) => legacy<CopyStateDto>('copy', 'state', { projectId }),
    scan: (input: { projectId: string; text?: string; useAi?: boolean }) =>
      legacy<{ content: string; hits: ComplianceHitDto[]; aiUsed: boolean }>('copy', 'scan', input),
    applyFixes: (input: { projectId: string; content: string; fixIds: string[] }) =>
      legacy<{ content: string; applied: number; backupRelPath: string; saved: boolean }>(
        'copy',
        'applyFixes',
        input,
      ),
    score: (projectId: string) => legacy<ViralScoreDto>('copy', 'score', { projectId }),
    optimize: (projectId: string) =>
      legacy<{ version: ScriptVersionDto; text: string; score: ViralScoreDto }>(
        'copy',
        'optimize',
        { projectId },
      ),
    setStep: (projectId: string, step: string) =>
      legacy<CopyStateDto>('copy', 'setStep', { projectId, step }),
  },
  cards: {
    list: (projectId?: string) => legacy<CardDeckSummaryDto[]>('cards', 'list', { projectId }),
    get: (id: string) => legacy<CardDeckDto>('cards', 'get', { id }),
    create: (input: {
      title: string;
      projectId?: string | null;
      themeId?: string;
      slideCount?: number;
    }) => legacy<CardDeckDto>('cards', 'create', input),
    generate: (input: { deckId: string; sourceText: string; count: 4 | 6 | 8 }) =>
      legacy<CardDeckDto>('cards', 'generate', input),
    update: (id: string, patch: { title?: string; themeId?: string; slides?: CardSlideDto[] }) =>
      legacy<CardDeckDto>('cards', 'update', { id, ...patch }),
    delete: (id: string) => legacy<{ deleted: boolean }>('cards', 'delete', { id }),
    preview: (input: { deckId: string; slideIndex: number }) =>
      legacy<{ html: string }>('cards', 'preview', input),
    exportPng: (id: string) => legacy<CardExportResultDto>('cards', 'exportPng', { id }),
    exportMarkdown: (id: string) => legacy<{ markdown: string }>('cards', 'exportMarkdown', { id }),
  },
  breakdown: {
    list: () => legacy<BreakdownSummaryDto[]>('breakdown', 'list'),
    get: (referenceId: string) =>
      legacy<{ reference: ReferenceDto; report: DeepBreakdownReportDto }>('breakdown', 'get', {
        referenceId,
      }),
    runFromText: (input: { text: string; title?: string }) =>
      legacy<{ referenceId: string; report: DeepBreakdownReportDto }>(
        'breakdown',
        'runText',
        input,
      ),
    runFromInput: (rawInput: string) =>
      legacy<{ referenceId: string; report: DeepBreakdownReportDto }>('breakdown', 'runInput', {
        rawInput,
      }),
    rewriteForProduct: (input: {
      referenceId: string;
      productContext: string;
      accountId?: string | null;
    }) => legacy<DeepBreakdownReportDto>('breakdown', 'rewrite', input),
    exportMarkdown: async (referenceId: string) => {
      const result = await legacy<{ markdown: string; title: string }>('breakdown', 'exportMd', {
        referenceId,
      });
      if (result.ok) {
        downloadText(`${result.data.title.slice(0, 40)}.md`, result.data.markdown, 'text/markdown');
      }
      return result;
    },
    sendToCopy: (referenceId: string) =>
      legacy<{ projectId: string }>('breakdown', 'sendToCopy', { referenceId }),
    analyzeComments: (input: { referenceId: string; text?: string }) =>
      legacy<{ analysis: CommentAnalysisDto; stored: boolean }>('breakdown', 'comments', input),
  },
  topics: {
    collections: () => legacy<TopicCollectionDto[]>('topics', 'collections'),
    createCollection: (input: { name: string; description?: string }) =>
      legacy<TopicCollectionDto>('topics', 'createCollection', input),
    deleteCollection: (id: string) =>
      legacy<{ deleted: boolean }>('topics', 'deleteCollection', { id }),
    list: (filter: {
      collectionId?: string;
      analysis?: TopicAnalysisFilterDto;
      keyword?: string;
    }) => legacy<TopicItemDto[]>('topics', 'list', filter),
    assign: (referenceId: string, collectionId: string) =>
      legacy<{ assigned: boolean }>('topics', 'assign', { referenceId, collectionId }),
    remove: (referenceId: string, collectionId: string) =>
      legacy<{ removed: boolean }>('topics', 'remove', { referenceId, collectionId }),
  },
  accounts: {
    list: () => legacy<AccountDto[]>('accounts', 'list'),
    create: (input: AccountCreateDto) => legacy<AccountDto>('accounts', 'create', input),
    update: (id: string, patch: AccountUpdateDto) =>
      legacy<AccountDto>('accounts', 'update', { id, patch }),
    delete: (id: string) => legacy<{ deleted: boolean }>('accounts', 'delete', { id }),
  },
  projects: {
    list: () => legacy<ProjectDto[]>('projects', 'list'),
    create: (input: CreateProjectDto) => legacy<ProjectDto>('projects', 'create', input),
    updateStage: (id: string, stage: ProjectStage) =>
      legacy<ProjectDto>('projects', 'updateStage', { id, stage }),
    delete: (id: string) => legacy<{ deleted: boolean }>('projects', 'delete', { id }),
    openFolder: async (id: string) => {
      const folder = await legacy<{ absolutePath: string }>('projects', 'openFolder', { id });
      if (!folder.ok) {
        return folder as IpcResult<{ opened: boolean }>;
      }
      return apiPost<{ opened: boolean }>('/api/system/open-folder', {
        path: folder.data.absolutePath,
      });
    },
  },
  script: {
    read: (projectId: string) => legacy<ScriptReadDto>('script', 'read', { projectId }),
    save: (input: SaveScriptDto) => legacy<SaveScriptResultDto>('script', 'save', input),
    versions: (projectId: string) =>
      legacy<ScriptVersionDto[]>('script', 'versions', { projectId }),
    readVersion: (projectId: string, relPath: string) =>
      legacy<{ content: string }>('script', 'readVersion', { projectId, relPath }),
    applyVersion: (projectId: string, relPath: string) =>
      legacy<SaveScriptResultDto>('script', 'applyVersion', { projectId, relPath }),
  },
  copilot: {
    startSession: (input: { projectId?: string | null; title?: string }) =>
      legacy<CopilotSessionDto>('copilot', 'startSession', input),
    sessions: (projectId?: string | null) =>
      legacy<CopilotSessionDto[]>('copilot', 'sessions', { projectId }),
    history: (sessionId: string) =>
      legacy<CopilotMessageDto[]>('copilot', 'history', { sessionId }),
    send: async (input: CopilotSendDto) => {
      const result = await streamRequest('/api/copilot/send', input, (event) => {
        if (typeof event !== 'object' || event === null) {
          return;
        }
        const payload = event as CopilotEventDto;
        if (typeof payload.type !== 'string') {
          return;
        }
        for (const listener of listenerSets.copilot) {
          listener(payload);
        }
      });
      return result as IpcResult<{ completed: boolean }>;
    },
    abort: (sessionId: string) => legacy<{ aborted: boolean }>('copilot', 'abort', { sessionId }),
    onEvent: (callback: (event: CopilotEventDto) => void) => {
      listenerSets.copilot.add(callback);
      return () => {
        listenerSets.copilot.delete(callback);
      };
    },
  },
  radar: {
    list: (filter?: RadarFilterDto) => legacy<ReferenceDto[]>('radar', 'list', filter),
    get: (id: string) => legacy<ReferenceDto>('radar', 'get', { id }),
    importCsv: async () => {
      const result = await importViaUpload<ImportStatsDto>(
        '.csv',
        false,
        '/api/radar/importCsvPaths',
        {},
        'paths',
      );
      return result as IpcResult<ImportStatsDto>;
    },
    importJson: async () => {
      const result = await importViaUpload<ImportStatsDto>(
        '.json',
        false,
        '/api/radar/importJsonPaths',
        {},
        'paths',
      );
      return result as IpcResult<ImportStatsDto>;
    },
    importUrl: (url: string) =>
      legacy<{ item: ReferenceDto; created: boolean }>('radar', 'importUrl', { url }),
    importText: (input: { title?: string; text: string; url?: string }) =>
      legacy<ReferenceDto>('radar', 'importText', input),
    search: (query: string, count?: number) =>
      legacy<DeepseekSearchItemDto[]>('radar', 'search', { query, count }),
    importSearch: (items: DeepseekSearchItemDto[]) =>
      legacy<ImportStatsDto>('radar', 'importSearch', items),
    toggleStar: (id: string) => legacy<ReferenceDto>('radar', 'toggleStar', { id }),
  },
  deconstruct: {
    run: (referenceId: string) =>
      legacy<{ reference: ReferenceDto; result: DeconstructResultDto }>('deconstruct', 'run', {
        referenceId,
      }),
    extractAngles: (referenceId: string) =>
      legacy<AngleDto[]>('angles', 'extract', { referenceId }),
  },
  angles: {
    list: (filter?: { referenceId?: string; accountId?: string }) =>
      legacy<AngleDto[]>('angles', 'list', filter),
    create: (input: Record<string, unknown>) => legacy<AngleDto>('angles', 'create', input),
    update: (id: string, patch: Record<string, unknown>) =>
      legacy<AngleDto>('angles', 'update', { id, ...patch }),
    delete: (id: string) => legacy<{ deleted: boolean }>('angles', 'delete', { id }),
    createProject: (angleId: string, title?: string) =>
      legacy<ProjectDto>('angles', 'createProject', { angleId, title }),
  },
  media: {
    list: (projectId: string) => legacy<MediaAssetDto[]>('media', 'list', { projectId }),
    import: async (projectId: string) => {
      const files = await pickFiles({
        accept:
          '.mp4,.mov,.mkv,.webm,.avi,.m4v,.mp3,.wav,.m4a,.aac,.flac,.ogg,.opus,.png,.jpg,.jpeg,.webp',
        multiple: true,
      });
      if (files.length === 0) {
        return { ok: true as const, data: null };
      }
      const uploaded = await uploadFiles(files);
      if (!uploaded.ok) {
        return { ok: false as const, error: uploaded.error };
      }
      return legacy<ImportMediaDto>('media', 'importPaths', {
        projectId,
        paths: uploaded.data.files.map((file) => file.path),
      });
    },
    transcribe: (input: { assetId: string; requestId: string }) =>
      legacy<MediaTranscribeResultDto>('media', 'transcribe', input),
    abortTranscribe: (requestId: string) =>
      legacy<{ aborted: boolean }>('media', 'abortTranscribe', { requestId }),
    saveSubtitles: (assetId: string, cues: SubtitleCueDto[]) =>
      legacy<{ asset: MediaAssetDto; relPath: string }>('media', 'saveSubtitles', {
        assetId,
        cues,
      }),
    readSrt: (assetId: string) => legacy<{ content: string }>('media', 'readSrt', { assetId }),
    exportSrt: (assetId: string) =>
      exportViaServer('/api/media/exportSrt', { assetId }, 'subtitles.srt'),
    readImage: (assetId: string) =>
      legacy<{ dataUrl: string; mimeType: string }>('media', 'readImage', { assetId }),
    setCover: (projectId: string, assetId: string) =>
      legacy<{ done: boolean }>('media', 'setCover', { projectId, assetId }),
    suggestCoverPrompt: (projectId: string) =>
      legacy<{ prompt: string }>('media', 'suggestCover', { projectId }),
    generateCover: (input: GenerateCoverRequestDto) =>
      legacy<GenerateCoverResultDto>('media', 'generateCover', input),
    plan: (projectId: string, preferences: string) =>
      legacy<EditPlanDto>('media', 'plan', { projectId, preferences }),
    readPlan: (projectId: string) => legacy<EditPlanDto | null>('media', 'readPlan', { projectId }),
    savePlan: (projectId: string, plan: EditPlanDto) =>
      legacy<EditPlanDto>('media', 'savePlan', { projectId, plan }),
    exportJianying: (projectId: string, copyToDraftRoot: boolean) =>
      legacy<JianyingExportDto>('media', 'exportJianying', { projectId, copyToDraftRoot }),
    toolsStatus: () => legacy<MediaToolsStatusDto>('media', 'toolsStatus'),
    refreshTools: () => apiPost<MediaToolsStatusDto>('/api/system/detect-tools'),
    pickJianyingRoot: async () => {
      const path = window.prompt('输入剪映专业版草稿根目录绝对路径（留空则取消）') ?? '';
      if (path.trim().length === 0) {
        return legacy<MediaToolsStatusDto>('media', 'toolsStatus');
      }
      return legacy<MediaToolsStatusDto>('settings', 'saveJianyingRoot', { path });
    },
    clearJianyingRoot: () =>
      legacy<MediaToolsStatusDto>('settings', 'saveJianyingRoot', { path: null }),
    openPath: async (projectId: string, relPath: string) => {
      const target = await legacy<{ absolutePath: string }>('media', 'resolvePath', {
        projectId,
        relPath,
      });
      if (!target.ok) {
        return target as IpcResult<{ opened: boolean }>;
      }
      return apiPost<{ opened: boolean }>('/api/system/open-folder', {
        path: target.data.absolutePath,
      });
    },
  },
  publish: {
    themes: () => legacy<WechatThemeDto[]>('publish', 'themes'),
    wechatInfo: () => legacy<WechatInfoDto>('publish', 'wechatInfo'),
    saveWechatConfig: (input: { appId: string; appSecret: string }) =>
      legacy<WechatInfoDto>('publish', 'saveWechatConfig', input),
    render: (input: {
      projectId: string;
      themeId: string;
      title?: string;
      digest?: string;
      markdown?: string;
    }) => legacy<WechatRenderDto>('publish', 'render', input),
    suggestTitles: (projectId: string) =>
      legacy<{ titles: string[]; digest: string }>('publish', 'suggestTitles', { projectId }),
    exportHtml: (input: { projectId: string; themeId: string; title?: string; digest?: string }) =>
      legacy<WechatExportDto>('publish', 'exportHtml', input),
    pushDraft: (input: {
      projectId: string;
      themeId: string;
      title?: string;
      digest?: string;
      coverAssetId?: string;
    }) => legacy<WechatDraftResultDto>('publish', 'pushDraft', input),
    platforms: () => legacy<PlatformDto[]>('publish', 'platforms'),
    prepareVideo: async (projectId: string) => {
      const files = await pickFiles({ accept: '.mp4,.mov,.mkv,.webm,.avi,.m4v' });
      if (files.length === 0) {
        return { ok: true as const, data: null };
      }
      const uploaded = await uploadFiles(files);
      if (!uploaded.ok) {
        return { ok: false as const, error: uploaded.error };
      }
      return legacy<PublishVideoPrepareDto>('publish', 'prepareVideoPaths', {
        projectId,
        path: uploaded.data.files[0]?.path,
      });
    },
    exportPlatform: (projectId: string, platform: string) =>
      legacy<PlatformExportResultDto>('publish', 'exportPlatform', { projectId, platform }),
    records: (projectId?: string) =>
      legacy<PublishRecordDto[]>('publish', 'records', { projectId }),
    createRecord: (input: {
      projectId: string;
      platform: string;
      status?: string;
      publishedUrl?: string | null;
      publishedAt?: string | null;
      metrics?: PublishMetricsDto;
      reviewNotes?: string;
    }) => legacy<PublishRecordDto>('publish', 'createRecord', input),
    updateRecord: (
      id: string,
      patch: {
        status?: string;
        publishedUrl?: string | null;
        publishedAt?: string | null;
        metrics?: PublishMetricsDto;
        reviewNotes?: string;
      },
    ) => legacy<PublishRecordDto>('publish', 'updateRecord', { id, ...patch }),
    analyze: (recordId: string) => legacy<ReviewAnalysisDto>('publish', 'analyze', { recordId }),
    confirm: (recordId: string, rules: string[]) =>
      legacy<ReviewConfirmDto>('publish', 'confirm', { recordId, rules }),
  },
  writing: {
    variants: async (input: { projectId: string; requestId: string }) => {
      let versions: ScriptVersionDto[] = [];
      let failure: ErrorEnvelope | null = null;
      const result = await streamRequest('/api/writing/variants', input, (event) => {
        if (typeof event !== 'object' || event === null) {
          return;
        }
        const payload = event as CreationEventDto;
        if (typeof payload.type !== 'string') {
          return;
        }
        if (payload.type === 'variants_done' && Array.isArray(payload.versions)) {
          versions = payload.versions;
        }
        if (payload.type === 'variants_error') {
          failure = { code: 'ERR_PROVIDER_REQUEST', message: payload.message };
        }
        for (const listener of listenerSets.writing) {
          listener(payload);
        }
      });
      if (!result.ok) {
        return { ok: false as const, error: result.error };
      }
      if (failure !== null) {
        return { ok: false as const, error: failure };
      }
      return { ok: true as const, data: { versions } };
    },
    abort: (requestId: string) => legacy<{ aborted: boolean }>('writing', 'abort', { requestId }),
    onVariantEvent: (callback: (event: CreationEventDto) => void) => {
      listenerSets.writing.add(callback);
      return () => {
        listenerSets.writing.delete(callback);
      };
    },
    deaiScan: (projectId: string, content?: string) =>
      legacy<DeaiScanDto>('writing', 'deaiScan', { projectId, content }),
    deaiRewrite: (projectId: string, content?: string) =>
      legacy<DeaiRewriteResultDto>('writing', 'deaiRewrite', { projectId, content }),
    prepDocs: (projectId: string) => legacy<PrepDocsDto>('writing', 'prepDocs', { projectId }),
    readPrepDocs: (projectId: string) =>
      legacy<{
        teleprompter: string;
        shotList: string;
        teleprompterPath: string;
        shotListPath: string;
      }>('writing', 'prepRead', { projectId }),
  },
};
