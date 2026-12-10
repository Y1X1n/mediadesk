import { randomUUID } from 'node:crypto';
import { Agent, type AgentEvent, type AgentMessage } from '@earendil-works/pi-agent-core';
import {
  createAssistantMessageEventStream,
  type AssistantMessage,
  type AssistantMessageEventStream,
  type Message,
  type Model,
  type Api,
  type Usage,
} from '@earendil-works/pi-ai';
import { toErrorEnvelope } from '../infra/errors.js';
import { redact } from '../infra/logger.js';
import type { Db } from '../storage/db.js';
import type { AccountsService } from '../accounts/service.js';
import type { ProjectsService } from '../projects/service.js';
import type { Workspace } from '../storage/workspace.js';
import type { ModelRegistry } from './models.js';
import type { CopilotApplyAction, CopilotTools } from './tools/index.js';
import {
  buildContextBlock,
  buildCopilotSystemPrompt,
  type CopilotPageContext,
} from '../prompts/copilot.js';

export interface CopilotSessionSummary {
  id: string;
  projectId: string | null;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface CopilotMessageView {
  id: string;
  role: string;
  content: string;
  toolCalls: unknown;
  usage: CopilotUsageSummary | null;
  createdAt: string;
}

export interface CopilotUsageSummary {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
  costTotal: number;
}

export type CopilotEvent =
  | { type: 'delta'; sessionId: string; text: string }
  | { type: 'tool_start'; sessionId: string; toolName: string; argsSummary: string }
  | {
      type: 'tool_end';
      sessionId: string;
      toolName: string;
      status: 'ok' | 'error';
      summary: string;
      durationMs?: number;
      applyAction?: CopilotApplyAction;
    }
  | {
      type: 'done';
      sessionId: string;
      text: string;
      usage?: CopilotUsageSummary;
      aborted?: boolean;
    }
  | { type: 'error'; sessionId: string; code: string; message: string; detail?: string };

export interface CopilotSendInput {
  sessionId?: string;
  text: string;
  pageContext: CopilotPageContext;
}

interface SessionRow {
  id: string;
  project_id: string | null;
  title: string;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  session_id: string;
  role: string;
  content_text: string;
  tool_calls_json: string | null;
  usage_json: string | null;
  created_at: string;
}

interface AgentRuntime {
  agent: Agent;
  abortRequested: boolean;
}

interface CopilotDeps {
  db: Db;
  workspace: Workspace;
  projects: ProjectsService;
  accounts: AccountsService;
  models: ModelRegistry;
  tools: CopilotTools;
}

const EMPTY_USAGE: Usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function zeroAssistantMessage(text: string, errorMessage?: string): AssistantMessage {
  return {
    role: 'assistant',
    content: text.length > 0 ? [{ type: 'text', text }] : [],
    api: 'unknown',
    provider: 'unknown',
    model: 'unknown',
    usage: EMPTY_USAGE,
    stopReason: errorMessage === undefined ? 'stop' : 'error',
    ...(errorMessage === undefined ? {} : { errorMessage }),
    timestamp: Date.now(),
  };
}

function errorStream(errorMessage: string): AssistantMessageEventStream {
  const stream = createAssistantMessageEventStream();
  stream.push({
    type: 'error',
    reason: 'error',
    error: zeroAssistantMessage('', errorMessage),
  });
  return stream;
}

function assistantTextOf(message: AssistantMessage): string {
  return message.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('')
    .trim();
}

function summarizeUsage(usage: Usage): CopilotUsageSummary {
  return {
    input: usage.input,
    output: usage.output,
    cacheRead: usage.cacheRead,
    cacheWrite: usage.cacheWrite,
    total: usage.totalTokens,
    costTotal: usage.cost.total,
  };
}

function summarizeArgs(args: unknown): string {
  try {
    const redacted = redact(args);
    const text = JSON.stringify(redacted);
    return text.length > 300 ? `${text.slice(0, 300)}…` : text;
  } catch {
    return '（参数无法序列化）';
  }
}

function extractToolOutcome(result: unknown): {
  summary: string;
  applyAction?: CopilotApplyAction;
} {
  if (typeof result !== 'object' || result === null) {
    return { summary: '（无结果）' };
  }
  const record = result as Record<string, unknown>;
  let summary = '';
  const content = record['content'];
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const block of content) {
      if (
        typeof block === 'object' &&
        block !== null &&
        (block as Record<string, unknown>)['type'] === 'text'
      ) {
        const text = (block as Record<string, unknown>)['text'];
        if (typeof text === 'string') {
          parts.push(text);
        }
      }
    }
    summary = parts.join('').trim();
  }
  const details = record['details'];
  let applyAction: CopilotApplyAction | undefined;
  if (typeof details === 'object' && details !== null) {
    const candidate = (details as Record<string, unknown>)['applyAction'];
    if (typeof candidate === 'object' && candidate !== null) {
      const action = candidate as Record<string, unknown>;
      if (
        action['kind'] === 'apply_script' &&
        typeof action['projectId'] === 'string' &&
        typeof action['versionRelPath'] === 'string' &&
        typeof action['label'] === 'string' &&
        typeof action['charCount'] === 'number'
      ) {
        applyAction = {
          kind: 'apply_script',
          projectId: action['projectId'],
          versionRelPath: action['versionRelPath'],
          label: action['label'],
          charCount: action['charCount'],
        };
      }
    }
  }
  if (summary.length === 0) {
    summary = '（工具已执行）';
  }
  return applyAction === undefined ? { summary } : { summary, applyAction };
}

export class CopilotService {
  private readonly runtimes = new Map<string, AgentRuntime>();

  constructor(private readonly deps: CopilotDeps) {}

  startSession(input: { projectId?: string | null; title?: string }): CopilotSessionSummary {
    const id = randomUUID();
    const date = new Date();
    const now = date.toISOString();
    const pad = (value: number): string => String(value).padStart(2, '0');
    const stamp = `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    const title = input.title ?? `新对话 ${stamp}`;
    this.deps.db
      .prepare(
        'INSERT INTO copilot_sessions (id, project_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(id, input.projectId ?? null, title, now, now);
    return {
      id,
      projectId: input.projectId ?? null,
      title,
      createdAt: now,
      updatedAt: now,
    };
  }

  listSessions(projectId?: string | null): CopilotSessionSummary[] {
    const rows =
      projectId === undefined || projectId === null
        ? this.deps.db
            .prepare('SELECT * FROM copilot_sessions ORDER BY updated_at DESC')
            .all<SessionRow>()
        : this.deps.db
            .prepare('SELECT * FROM copilot_sessions WHERE project_id = ? ORDER BY updated_at DESC')
            .all<SessionRow>(projectId);
    return rows.map((row) => ({
      id: row.id,
      projectId: row.project_id,
      title: row.title,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  history(sessionId: string): CopilotMessageView[] {
    const rows = this.deps.db
      .prepare('SELECT * FROM copilot_messages WHERE session_id = ? ORDER BY created_at ASC')
      .all<MessageRow>(sessionId);
    return rows.map((row) => ({
      id: row.id,
      role: row.role,
      content: row.content_text,
      toolCalls: row.tool_calls_json === null ? null : safeParse(row.tool_calls_json),
      usage: row.usage_json === null ? null : safeParseUsage(row.usage_json),
      createdAt: row.created_at,
    }));
  }

  abort(sessionId: string): boolean {
    const runtime = this.runtimes.get(sessionId);
    if (runtime === undefined) {
      return false;
    }
    runtime.abortRequested = true;
    runtime.agent.abort();
    return true;
  }

  async send(input: CopilotSendInput, emit: (event: CopilotEvent) => void): Promise<void> {
    const session = this.ensureSession(input);
    this.deps.db
      .prepare('UPDATE copilot_sessions SET updated_at = ? WHERE id = ?')
      .run(new Date().toISOString(), session.id);
    this.persistMessage(session.id, 'user', input.text, null, null);

    const model = await this.deps.models.resolveWithFallback('chat');
    const runtime = await this.getRuntime(session, model);
    runtime.abortRequested = false;

    const contextBlock = await this.buildContextBlock(input.pageContext);
    this.applyContext(runtime.agent, contextBlock);

    let accumulated = '';
    let lastAssistant: AssistantMessage | undefined;
    const toolCalls: Array<{ name: string; status: 'ok' | 'error'; summary: string }> = [];

    const unsubscribe = runtime.agent.subscribe((event: AgentEvent) => {
      switch (event.type) {
        case 'message_update': {
          if (event.assistantMessageEvent.type === 'text_delta') {
            accumulated += event.assistantMessageEvent.delta;
            emit({
              type: 'delta',
              sessionId: session.id,
              text: event.assistantMessageEvent.delta,
            });
          }
          break;
        }
        case 'tool_execution_start': {
          emit({
            type: 'tool_start',
            sessionId: session.id,
            toolName: event.toolName,
            argsSummary: summarizeArgs(event.args),
          });
          break;
        }
        case 'tool_execution_end': {
          const outcome = extractToolOutcome(event.result);
          toolCalls.push({
            name: event.toolName,
            status: event.isError ? 'error' : 'ok',
            summary: outcome.summary,
          });
          emit({
            type: 'tool_end',
            sessionId: session.id,
            toolName: event.toolName,
            status: event.isError ? 'error' : 'ok',
            summary: outcome.summary,
            ...(event.durationMs === undefined ? {} : { durationMs: event.durationMs }),
            ...(outcome.applyAction === undefined ? {} : { applyAction: outcome.applyAction }),
          });
          break;
        }
        case 'message_end': {
          if (event.message.role === 'assistant') {
            lastAssistant = event.message;
          }
          break;
        }
        default:
          break;
      }
    });

    try {
      await runtime.agent.prompt(input.text);
      await runtime.agent.waitForIdle();
    } catch (error) {
      const envelope = toErrorEnvelope(error);
      this.persistPartial(session.id, accumulated, toolCalls);
      emit({
        type: 'error',
        sessionId: session.id,
        code: envelope.code,
        message: envelope.message,
        ...(envelope.detail === undefined ? {} : { detail: envelope.detail }),
      });
      return;
    } finally {
      unsubscribe();
    }

    const finalText = lastAssistant === undefined ? accumulated : assistantTextOf(lastAssistant);
    const usage = lastAssistant === undefined ? undefined : summarizeUsage(lastAssistant.usage);
    this.persistMessage(
      session.id,
      'assistant',
      finalText,
      toolCalls.length === 0 ? null : JSON.stringify(toolCalls),
      usage === undefined ? null : JSON.stringify(usage),
    );
    this.touchSessionTitle(session.id, input.text);

    const agentError = runtime.agent.state.errorMessage;
    if (agentError !== undefined && finalText.length === 0) {
      emit({
        type: 'error',
        sessionId: session.id,
        code: 'ERR_PROVIDER_REQUEST',
        message: agentError,
      });
      return;
    }
    emit({
      type: 'done',
      sessionId: session.id,
      text: finalText,
      ...(usage === undefined ? {} : { usage }),
      ...(runtime.abortRequested ? { aborted: true } : {}),
    });
  }

  private ensureSession(input: CopilotSendInput): CopilotSessionSummary {
    if (input.sessionId !== undefined && input.sessionId.length > 0) {
      const row = this.deps.db
        .prepare('SELECT * FROM copilot_sessions WHERE id = ?')
        .get<SessionRow>(input.sessionId);
      if (row !== undefined) {
        return {
          id: row.id,
          projectId: row.project_id,
          title: row.title,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        };
      }
    }
    return this.startSession({ projectId: input.pageContext.projectId ?? null });
  }

  private persistMessage(
    sessionId: string,
    role: 'user' | 'assistant',
    content: string,
    toolCallsJson: string | null,
    usageJson: string | null,
  ): void {
    this.deps.db
      .prepare(
        `INSERT INTO copilot_messages (id, session_id, role, content_text, tool_calls_json, usage_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        sessionId,
        role,
        content,
        toolCallsJson,
        usageJson,
        new Date().toISOString(),
      );
  }

  private persistPartial(
    sessionId: string,
    accumulated: string,
    toolCalls: Array<{ name: string; status: 'ok' | 'error'; summary: string }>,
  ): void {
    if (accumulated.length === 0 && toolCalls.length === 0) {
      return;
    }
    this.persistMessage(
      sessionId,
      'assistant',
      accumulated,
      toolCalls.length === 0 ? null : JSON.stringify(toolCalls),
      null,
    );
  }

  private touchSessionTitle(sessionId: string, text: string): void {
    const row = this.deps.db
      .prepare('SELECT title FROM copilot_sessions WHERE id = ?')
      .get<{ title: string }>(sessionId);
    if (row !== undefined && row.title.startsWith('新对话')) {
      const title = text.trim().slice(0, 24);
      if (title.length > 0) {
        this.deps.db
          .prepare('UPDATE copilot_sessions SET title = ? WHERE id = ?')
          .run(title, sessionId);
      }
    }
  }

  private async getRuntime(
    session: CopilotSessionSummary,
    model: Model<Api>,
  ): Promise<AgentRuntime> {
    const existing = this.runtimes.get(session.id);
    if (existing !== undefined) {
      existing.agent.state.model = model;
      return existing;
    }
    const seed = this.loadSeedMessages(session.id);
    const agent = new Agent({
      initialState: {
        systemPrompt: buildCopilotSystemPrompt(),
        model,
        thinkingLevel: 'off',
        messages: seed,
        tools: [...this.deps.tools],
      },
      streamFn: (streamModel, context, options) => {
        try {
          return this.deps.models.models.streamSimple(streamModel, context, options);
        } catch (error) {
          return errorStream(error instanceof Error ? error.message : String(error));
        }
      },
      convertToLlm: (messages) =>
        messages.filter(
          (message): message is Message =>
            message.role === 'system' ||
            message.role === 'user' ||
            message.role === 'assistant' ||
            message.role === 'toolResult',
        ),
    });
    const runtime: AgentRuntime = { agent, abortRequested: false };
    this.runtimes.set(session.id, runtime);
    return runtime;
  }

  private loadSeedMessages(sessionId: string): AgentMessage[] {
    const rows = this.deps.db
      .prepare('SELECT * FROM copilot_messages WHERE session_id = ? ORDER BY created_at ASC')
      .all<MessageRow>(sessionId);
    const messages: AgentMessage[] = [];
    for (const row of rows) {
      const timestamp = Date.parse(row.created_at);
      if (row.role === 'user') {
        messages.push({ role: 'user', content: row.content_text, timestamp });
      } else if (row.role === 'assistant' && row.content_text.trim().length > 0) {
        messages.push(zeroAssistantMessage(row.content_text));
      }
    }
    return messages;
  }

  private async buildContextBlock(pageContext: CopilotPageContext): Promise<string> {
    const enriched = { ...pageContext };
    if (pageContext.projectId !== undefined && pageContext.projectId !== null) {
      try {
        const project = this.deps.projects.get(pageContext.projectId);
        enriched.projectTitle = project.title;
        enriched.projectStage = project.stage;
        const script = await this.deps.projects.readScript(pageContext.projectId);
        enriched.scriptCharCount = script.charCount;
        if (project.accountId !== null) {
          const account = this.deps.accounts.list().find((item) => item.id === project.accountId);
          if (account !== undefined) {
            enriched.accountId = account.id;
            enriched.accountName = account.name;
          }
        }
      } catch {
        // 项目已被删除时保持上下文为空，不阻断对话。
      }
    }
    return buildContextBlock(enriched);
  }

  private applyContext(agent: Agent, contextBlock: string): void {
    const marker = '[MediaDesk 上下文]';
    const kept = agent.state.messages.filter(
      (message) =>
        !(
          message.role === 'system' &&
          typeof message.content === 'string' &&
          message.content.startsWith(marker)
        ),
    );
    agent.state.messages = [
      ...kept,
      { role: 'system', content: contextBlock, timestamp: Date.now() },
    ];
  }
}

function safeParse(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function safeParseUsage(json: string): CopilotUsageSummary | null {
  const parsed = safeParse(json);
  if (typeof parsed !== 'object' || parsed === null) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  const fields = ['input', 'output', 'cacheRead', 'cacheWrite', 'total', 'costTotal'];
  for (const field of fields) {
    if (typeof record[field] !== 'number') {
      return null;
    }
  }
  return {
    input: record['input'] as number,
    output: record['output'] as number,
    cacheRead: record['cacheRead'] as number,
    cacheWrite: record['cacheWrite'] as number,
    total: record['total'] as number,
    costTotal: record['costTotal'] as number,
  };
}
