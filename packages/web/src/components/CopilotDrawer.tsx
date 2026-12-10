import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CopilotApplyActionDto,
  CopilotEventDto,
  CopilotMessageDto,
  CopilotSessionDto,
  CopilotUsageDto,
} from '../shared/types';
import { api, errorMessage, unwrap } from '../lib/api';
import { useApp } from '../state/AppContext';
import { useToast } from './ui/Toast';
import { Icon } from './Icons';

type CopilotItem =
  | { kind: 'user'; key: string; text: string }
  | { kind: 'assistant'; key: string; text: string; streaming?: boolean; usage?: CopilotUsageDto }
  | {
      kind: 'tool';
      key: string;
      toolName: string;
      status: 'running' | 'ok' | 'error';
      summary: string;
      argsSummary?: string;
      durationMs?: number;
      applyAction?: CopilotApplyActionDto;
    }
  | { kind: 'error'; key: string; message: string; code: string };

const PAGE_LABELS: Record<string, string> = {
  frameworks: '文案框架库',
  benchmark: '对标账号分析',
  breakdown: '视频深度拆解',
  shortcopy: '短视频创作台',
  hotspots: '全网自动热点',
  research: '资料检索与素材',
  wechat: '公众号与贴图',
  media: '剪辑与剪映',
  channels: '渠道总览与复盘',
  platforms: '平台登录与发布',
  accounts: '账号人设',
  settings: '设置',
};

const QUICK_CHIPS: Record<string, string[]> = {
  frameworks: ['看看框架库', '帮我挑一套适合门店引流的框架'],
  benchmark: ['看看对标账号', '横向对比这几个账号的爆款率'],
  breakdown: ['拆解一条爆款口播', '评论区有哪些未被满足的问题？'],
  shortcopy: ['读取当前项目稿件', '换 3 个切入角', '去 AI 味并重写'],
  hotspots: ['今天有哪些热点适合我的赛道？'],
  research: ['搜一下门店引流的最新玩法', '把这篇资料抓成正文'],
  wechat: ['把当前稿排成公众号', '生成 3:4 贴图卡片'],
  media: ['读取当前项目字幕', '帮我做 AI 剪辑重排', '生成一张封面'],
  channels: ['我的全渠道粉丝怎么样？', '生成第 7 天复盘'],
  platforms: ['体检一下我各平台的登录态'],
  accounts: ['查看账号人设', '帮我梳理账号定位'],
  settings: ['如何配置 DeepSeek？'],
};

function historyToItems(messages: CopilotMessageDto[]): CopilotItem[] {
  const items: CopilotItem[] = [];
  let counter = 0;
  const nextKey = (): string => {
    counter += 1;
    return `history-${counter}`;
  };
  for (const message of messages) {
    if (message.role === 'user') {
      items.push({ kind: 'user', key: nextKey(), text: message.content });
      continue;
    }
    if (message.role === 'assistant') {
      const toolCalls = Array.isArray(message.toolCalls) ? message.toolCalls : [];
      for (const call of toolCalls) {
        if (typeof call !== 'object' || call === null) {
          continue;
        }
        const record = call as Record<string, unknown>;
        const name = typeof record['name'] === 'string' ? record['name'] : '工具';
        const status = record['status'] === 'error' ? 'error' : 'ok';
        const summary = typeof record['summary'] === 'string' ? record['summary'] : '';
        items.push({ kind: 'tool', key: nextKey(), toolName: name, status, summary });
      }
      if (message.content.trim().length > 0) {
        items.push({
          kind: 'assistant',
          key: nextKey(),
          text: message.content,
          ...(message.usage === null ? {} : { usage: message.usage }),
        });
      }
    }
  }
  return items;
}

export function CopilotDrawer(): ReactNode {
  const {
    page,
    catalog,
    activeProject,
    activeAccountId,
    activeProjectId,
    accounts,
    setPage,
    refreshCatalog,
    refreshProjects,
    markScriptChanged,
    copilotPreset,
    setCopilotPreset,
  } = useApp();
  const toast = useToast();

  const [sessions, setSessions] = useState<CopilotSessionDto[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [items, setItems] = useState<CopilotItem[]>([]);
  const [composer, setComposer] = useState('');
  const [sending, setSending] = useState(false);
  const [appliedKeys, setAppliedKeys] = useState<string[]>([]);
  const [switchingModel, setSwitchingModel] = useState(false);

  const sessionRef = useRef<string | null>(null);
  const seqRef = useRef(0);
  const counterRef = useRef(0);
  const bootedRef = useRef(false);
  const messagesRef = useRef<HTMLDivElement | null>(null);

  const nextKey = useCallback((): string => {
    counterRef.current += 1;
    return `item-${counterRef.current}`;
  }, []);

  const loadHistory = useCallback(async (id: string) => {
    const seq = ++seqRef.current;
    const history = await unwrap(api.copilot.history(id));
    if (seq !== seqRef.current) {
      return;
    }
    sessionRef.current = id;
    setSessionId(id);
    setItems(historyToItems(history));
  }, []);

  const startNew = useCallback(async (projectId: string | null): Promise<string> => {
    const session = await unwrap(api.copilot.startSession(projectId === null ? {} : { projectId }));
    setSessions((current) => [session, ...current]);
    sessionRef.current = session.id;
    setSessionId(session.id);
    setItems([]);
    return session.id;
  }, []);

  useEffect(() => {
    if (bootedRef.current) {
      return;
    }
    bootedRef.current = true;
    void (async () => {
      try {
        const list = await unwrap(api.copilot.sessions());
        setSessions(list);
        const first = list[0];
        if (first !== undefined) {
          await loadHistory(first.id);
        } else {
          await startNew(activeProjectId);
        }
      } catch (error) {
        toast.notify(errorMessage(error), 'error');
      }
    })();
  }, [activeProjectId, loadHistory, startNew, toast]);

  useEffect(() => {
    const unsubscribe = api.copilot.onEvent((event: CopilotEventDto) => {
      if (event.sessionId !== sessionRef.current) {
        return;
      }
      if (event.type === 'delta') {
        setItems((current) => {
          const next = [...current];
          for (let index = next.length - 1; index >= 0; index -= 1) {
            const item = next[index];
            if (item !== undefined && item.kind === 'assistant' && item.streaming === true) {
              next[index] = { ...item, text: item.text + event.text };
              return next;
            }
          }
          next.push({ kind: 'assistant', key: nextKey(), text: event.text, streaming: true });
          return next;
        });
        return;
      }
      if (event.type === 'tool_start') {
        setItems((current) => [
          ...current,
          {
            kind: 'tool',
            key: nextKey(),
            toolName: event.toolName,
            status: 'running',
            summary: '',
            argsSummary: event.argsSummary,
          },
        ]);
        return;
      }
      if (event.type === 'tool_end') {
        setItems((current) => {
          const next = [...current];
          for (let index = next.length - 1; index >= 0; index -= 1) {
            const item = next[index];
            if (
              item !== undefined &&
              item.kind === 'tool' &&
              item.status === 'running' &&
              item.toolName === event.toolName
            ) {
              next[index] = {
                ...item,
                status: event.status,
                summary: event.summary,
                ...(event.durationMs === undefined ? {} : { durationMs: event.durationMs }),
                ...(event.applyAction === undefined ? {} : { applyAction: event.applyAction }),
              };
              return next;
            }
          }
          next.push({
            kind: 'tool',
            key: nextKey(),
            toolName: event.toolName,
            status: event.status,
            summary: event.summary,
            ...(event.durationMs === undefined ? {} : { durationMs: event.durationMs }),
            ...(event.applyAction === undefined ? {} : { applyAction: event.applyAction }),
          });
          return next;
        });
        return;
      }
      if (event.type === 'done') {
        setItems((current) => {
          const next = [...current];
          let replaced = false;
          for (let index = next.length - 1; index >= 0; index -= 1) {
            const item = next[index];
            if (item !== undefined && item.kind === 'assistant' && item.streaming === true) {
              next[index] = {
                kind: 'assistant',
                key: item.key,
                text: event.text.length > 0 ? event.text : item.text,
                ...(event.usage === undefined ? {} : { usage: event.usage }),
              };
              replaced = true;
              break;
            }
          }
          if (!replaced && event.text.length > 0) {
            next.push({
              kind: 'assistant',
              key: nextKey(),
              text: event.text,
              ...(event.usage === undefined ? {} : { usage: event.usage }),
            });
          }
          return next;
        });
        setSending(false);
        return;
      }
      setItems((current) => [
        ...current,
        { kind: 'error', key: nextKey(), message: event.message, code: event.code },
      ]);
      setSending(false);
    });
    return unsubscribe;
  }, [nextKey]);

  useEffect(() => {
    if (copilotPreset === null) {
      return;
    }
    setComposer(copilotPreset);
    setCopilotPreset(null);
  }, [copilotPreset, setCopilotPreset]);

  useEffect(() => {
    const node = messagesRef.current;
    if (node !== null) {
      node.scrollTop = node.scrollHeight;
    }
  }, [items]);

  const send = async (): Promise<void> => {
    const text = composer.trim();
    if (text.length === 0 || sending) {
      return;
    }
    setSending(true);
    setItems((current) => [
      ...current,
      { kind: 'user', key: nextKey(), text },
      { kind: 'assistant', key: nextKey(), text: '', streaming: true },
    ]);
    setComposer('');
    try {
      let id = sessionRef.current;
      if (id === null) {
        id = await startNew(activeProjectId);
      }
      const accountId = activeAccountId === 'all' ? null : activeAccountId;
      const result = await api.copilot.send({
        sessionId: id,
        text,
        pageContext: { page, projectId: activeProjectId, accountId },
      });
      if (!result.ok) {
        setItems((current) => {
          const next = current.filter(
            (item) => !(item.kind === 'assistant' && item.streaming === true && item.text === ''),
          );
          next.push({
            kind: 'error',
            key: nextKey(),
            message: result.error.message,
            code: result.error.code,
          });
          return next;
        });
      }
    } catch (error) {
      setItems((current) => [
        ...current.filter(
          (item) => !(item.kind === 'assistant' && item.streaming === true && item.text === ''),
        ),
        { kind: 'error', key: nextKey(), message: errorMessage(error), code: 'ERR_REQUEST' },
      ]);
    } finally {
      setSending(false);
    }
  };

  const stop = (): void => {
    const id = sessionRef.current;
    if (id !== null) {
      void api.copilot.abort(id);
    }
  };

  const applyAction = async (itemKey: string, action: CopilotApplyActionDto): Promise<void> => {
    try {
      const result = await unwrap(api.script.applyVersion(action.projectId, action.versionRelPath));
      if (!result.saved) {
        toast.notify('检测到主稿已被其他编辑修改，请先回到创作室处理冲突。', 'error');
        return;
      }
      setAppliedKeys((current) => [...current, itemKey]);
      toast.notify(`已应用版本「${action.label}」到主稿。`, 'success');
      await refreshProjects();
      markScriptChanged();
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const switchModel = async (value: string): Promise<void> => {
    if (catalog === null || value.length === 0) {
      return;
    }
    const separator = value.indexOf(':');
    if (separator <= 0) {
      return;
    }
    const provider = value.slice(0, separator);
    const id = value.slice(separator + 1);
    setSwitchingModel(true);
    try {
      await unwrap(
        api.settings.saveDefaults({
          ...catalog.defaults,
          chat: { provider, id },
        }),
      );
      await refreshCatalog();
      toast.notify('主力模型已切换。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setSwitchingModel(false);
    }
  };

  const chatOptions: Array<{ provider: string; name: string; models: string[] }> =
    catalog?.providers.map((provider) => ({
      provider: provider.id,
      name: provider.name,
      models: provider.models,
    })) ?? [];
  const selectedValue =
    catalog?.defaults.chat === null || catalog?.defaults.chat === undefined
      ? ''
      : `${catalog.defaults.chat.provider}:${catalog.defaults.chat.id}`;
  const anyConfigured = catalog?.providers.some((provider) => provider.configured) ?? false;
  const accountName =
    activeAccountId === 'all'
      ? null
      : (accounts.find((account) => account.id === activeAccountId)?.name ?? null);
  const chips = QUICK_CHIPS[page] ?? [];

  return (
    <aside className="copilot-drawer" data-testid="copilot-drawer">
      <div className="copilot-head">
        <div className="copilot-head-row">
          <div className="copilot-title">AI 编导副驾</div>
          <div className="row">
            <button
              type="button"
              className="icon-btn"
              data-testid="copilot-new-session"
              title="新建对话"
              onClick={() => {
                void startNew(activeProjectId);
              }}
            >
              <Icon name="plus" />
            </button>
            <select
              className="copilot-model-select"
              value={sessionId ?? ''}
              onChange={(event) => {
                const value = event.target.value;
                if (value.length > 0) {
                  void loadHistory(value);
                }
              }}
              aria-label="历史会话"
            >
              {sessions.length === 0 ? <option value="">新对话</option> : null}
              {sessions.map((session) => (
                <option key={session.id} value={session.id}>
                  {session.title}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="copilot-context">
          <span className="copilot-context-chip">{PAGE_LABELS[page] ?? page}</span>
          <span className="copilot-context-chip">
            {activeProject === null ? '未选择项目' : `项目：${activeProject.title}`}
          </span>
          {accountName === null ? null : (
            <span className="copilot-context-chip">人设：{accountName}</span>
          )}
        </div>
      </div>

      <div className="copilot-messages" ref={messagesRef}>
        {anyConfigured ? null : (
          <div className="copilot-tool">
            <div className="copilot-tool-body">
              尚未配置任何可用的模型服务。请先到设置页填入一个 API Key，然后即可开始真实对话。
              <div className="copilot-apply">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setPage('settings');
                  }}
                >
                  前往设置
                </button>
              </div>
            </div>
          </div>
        )}
        {items.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-title">随时开始编导对话</div>
            <div className="empty-state-desc">
              副驾会带上当前页面、选中项目与账号人设作为上下文，也可以直接调用工具读取项目、保存稿件版本。
            </div>
          </div>
        ) : null}
        {items.map((item) => {
          if (item.kind === 'user') {
            return (
              <div key={item.key} className="copilot-msg is-user">
                <div className="copilot-msg-role">你</div>
                <div className="copilot-msg-body">{item.text}</div>
              </div>
            );
          }
          if (item.kind === 'assistant') {
            return (
              <div key={item.key} className="copilot-msg is-assistant">
                <div className="copilot-msg-role">副驾</div>
                <div className="copilot-msg-body">
                  {item.text.length === 0 ? '正在思考…' : item.text}
                </div>
                {item.usage === undefined ? null : (
                  <div className="copilot-usage">
                    tokens {item.usage.total} · 成本 ${item.usage.costTotal.toFixed(4)}
                  </div>
                )}
              </div>
            );
          }
          if (item.kind === 'tool') {
            const applied = appliedKeys.includes(item.key);
            const action = item.applyAction;
            return (
              <details key={item.key} className="copilot-tool">
                <summary>
                  <Icon
                    name={
                      item.status === 'ok' ? 'check' : item.status === 'error' ? 'alert' : 'clock'
                    }
                    size={13}
                  />
                  <span>
                    {item.status === 'running'
                      ? `正在执行 ${item.toolName}`
                      : `${item.status === 'ok' ? '已执行' : '执行失败'} ${item.toolName}`}
                  </span>
                  {item.durationMs === undefined ? null : (
                    <span className="muted">· {item.durationMs}ms</span>
                  )}
                </summary>
                <div className="copilot-tool-body">
                  {item.argsSummary === undefined ? null : `参数：${item.argsSummary}\n`}
                  {item.summary}
                  {action === undefined ? null : (
                    <div className="copilot-apply">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={applied}
                        onClick={() => {
                          void applyAction(item.key, action);
                        }}
                      >
                        {applied ? '已应用' : '应用到主稿'}
                      </button>
                    </div>
                  )}
                </div>
              </details>
            );
          }
          return (
            <div key={item.key} className="copilot-msg is-error">
              <div className="copilot-msg-role">错误</div>
              <div className="copilot-msg-body">
                {item.message}
                <div className="copilot-apply">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setPage('settings');
                    }}
                  >
                    前往设置
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="copilot-composer">
        <div className="copilot-chips">
          {chips.map((chip) => (
            <button
              key={chip}
              type="button"
              className="chip"
              onClick={() => {
                setComposer(chip);
              }}
            >
              {chip}
            </button>
          ))}
        </div>
        <textarea
          className="copilot-input"
          data-testid="copilot-input"
          value={composer}
          placeholder="Enter 发送，Shift+Enter 换行"
          onChange={(event) => {
            setComposer(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <div className="copilot-composer-row">
          <select
            className="copilot-model-select"
            value={selectedValue}
            disabled={switchingModel || chatOptions.length === 0}
            onChange={(event) => {
              void switchModel(event.target.value);
            }}
            aria-label="主力模型"
          >
            <option value="">跟随默认模型</option>
            {chatOptions.map((option) => (
              <optgroup key={option.provider} label={option.name}>
                {option.models.map((modelId) => (
                  <option
                    key={`${option.provider}:${modelId}`}
                    value={`${option.provider}:${modelId}`}
                  >
                    {modelId}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <div className="row">
            {sending ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={stop}>
                <Icon name="stop" size={13} />
                停止
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-primary btn-sm"
              data-testid="copilot-send"
              disabled={sending || composer.trim().length === 0}
              onClick={() => {
                void send();
              }}
            >
              <Icon name="send" size={13} />
              发送
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
