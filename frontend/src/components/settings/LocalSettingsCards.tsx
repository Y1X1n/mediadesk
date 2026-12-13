import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, unwrap } from '../../lib/api';
import type {
  AppInfoDto,
  MediaToolsStatusDto,
  ResolverConfigDto,
  ResolverInfoDto,
  YoutubeInfoDto,
  ConnectionTestDto,
} from '../../shared/types';
import { Button } from '../ui/Button';
import { useToast } from '../ui/Toast';
import './LocalSettingsCards.css';

// Never substitute an empty or positive result for a failed read. Only the
// newest request may publish a snapshot; edits are disabled until it settles.
export function useStatusTask<T>(read: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [busy, setBusy] = useState(true);
  const [issue, setIssue] = useState('');
  const sequence = useRef(0);
  const run = useCallback(
    async (job: () => Promise<T> = read) => {
      const id = ++sequence.current;
      setIssue('');
      setBusy(true);
      try {
        const next = await job();
        if (sequence.current !== id) return;
        setData(next);
        return next;
      } catch (error) {
        if (sequence.current === id) setIssue(errorMessage(error));
      } finally {
        if (sequence.current === id) setBusy(false);
      }
    },
    [read],
  );
  useEffect(() => {
    void run();
    return () => {
      sequence.current++;
    };
  }, [run]);
  return { data, busy, issue, run };
}

const readMedia = () => unwrap(window.mediadesk.media.toolsStatus());
const readInfo = () => unwrap(window.mediadesk.settings.info());
const readResolver = () => unwrap(window.mediadesk.settings.resolverInfo());
const readYT = () => unwrap(window.mediadesk.settings.youtubeInfo());

export function LocalMediaTools() {
  const status = useStatusTask<MediaToolsStatusDto>(readMedia);
  const toast = useToast();
  const [input, setInput] = useState('');
  const tools = status.data?.tools;
  const custom = tools?.configuredYtdlpPath;
  const [saving, setSaving] = useState(false);
  const invalid = custom && custom !== tools?.ytdlpPath;
  const hasBoth = tools?.ffmpegPath && tools.ffprobePath;
  const save = async (path: string | null) => {
    setSaving(true);
    const next = await status.run(() => unwrap(window.mediadesk.settings.saveYtdlpPath(path)));
    if (next) {
      setInput('');
      toast.notify(
        path ? '已记录 yt-dlp 路径，未运行该文件。' : '已清除指定路径，恢复自动检测。',
        'success',
      );
    }
    setSaving(false);
  };
  return (
    <section className="card local-settings" data-testid="settings-local-tools">
      <div className="card-header">
        <span className="card-title">本地媒体工具（可选）</span>
        <Button
          size="sm"
          disabled={status.busy}
          onClick={() => void status.run(() => unwrap(window.mediadesk.media.refreshTools()))}
        >
          {status.busy && !saving ? '检测中…' : '重新检测'}
        </Button>
      </div>
      <div className="card-body">
        {status.issue && (
          <div className="workflow-note is-warning" role="alert">
            {status.issue}
            {tools ? ' 下方保留上次结果。' : ' 请重新检测。'}
          </div>
        )}
        <div className="settings-row">
          <div>
            <div className="settings-row-label">FFmpeg / ffprobe</div>
            <div className="settings-row-desc">
              FFmpeg：
              {tools ? tools.ffmpegPath || '未检测到' : status.busy ? '检测中…' : '状态未知'}
            </div>
            <div className="settings-row-desc">
              ffprobe：
              {tools ? tools.ffprobePath || '未检测到' : status.busy ? '检测中…' : '状态未知'}
            </div>
          </div>
          <span
            data-testid="settings-ff-status"
            className={'badge' + (hasBoth && !status.issue ? ' is-success' : '')}
          >
            {status.busy
              ? '正在更新'
              : !tools || status.issue
                ? '待确认'
                : hasBoth
                  ? '已检测到两项'
                  : tools.ffmpegPath || tools.ffprobePath
                    ? '仅检测到一项'
                    : '未检测到'}
          </span>
        </div>
        <div className="settings-row">
          <div>
            <div className="settings-row-label">yt-dlp（可选）</div>
            {custom && (
              <div className="settings-row-desc" data-testid="settings-ytdlp-custom">
                指定路径：{custom}
              </div>
            )}
            {invalid && (
              <div className="workflow-note is-warning">
                指定文件已失效，请重新选择或恢复自动检测。
              </div>
            )}
            <div className="settings-row-desc">
              检测结果：
              {tools ? tools.ytdlpPath || '未找到文件' : status.busy ? '检测中…' : '状态未知'}
            </div>
            <div className="field-hint">
              仅检查本机文件位置，不会执行它、修改 PATH 或验证解析能力。
            </div>
          </div>
          <div className="row">
            <input
              className="input"
              aria-label="yt-dlp 路径"
              placeholder="本机可执行文件的完整路径"
              value={input}
              disabled={status.busy || !tools}
              onChange={(event) => setInput(event.currentTarget.value)}
            />
            <Button
              size="sm"
              data-testid="settings-ytdlp-save"
              disabled={!tools || !input.trim() || status.busy}
              onClick={() => void save(input.trim())}
            >
              保存
            </Button>
            {custom && (
              <Button size="sm" disabled={status.busy} onClick={() => void save(null)}>
                恢复自动检测
              </Button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

export function WorkspaceCard() {
  const state = useStatusTask<AppInfoDto>(readInfo);
  const toast = useToast();
  const engine = state.data?.engine;
  const [opening, setOpening] = useState(false);
  const choose = async () => {
    const next = await state.run(() => unwrap(window.mediadesk.settings.pickWorkspace()));
    if (!next) return;
    if (next.cancelled) {
      toast.notify('已取消，未更改目录。', 'info');
      return;
    }
    toast.notify(
      next.engine.restartRequired
        ? '已记录目录，下次启动生效。当前工作区不变。'
        : '选择的是当前工作区。',
      'success',
    );
  };
  const open = async () => {
    setOpening(true);
    try {
      const result = await unwrap(window.mediadesk.settings.openWorkspace());
      if (!result.opened) throw new Error('未能打开目录，请核对当前路径。');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setOpening(false);
    }
  };
  const active = engine && !state.issue && !state.busy;
  return (
    <section className="card local-settings" data-testid="settings-workspace">
      <div className="card-header">
        <span className="card-title">本地环境与工作区</span>
        <Button
          size="sm"
          data-testid="settings-refresh-system"
          disabled={state.busy}
          onClick={() => void state.run()}
        >
          刷新状态
        </Button>
      </div>
      <div className="card-body">
        {state.issue && (
          <div className="workflow-note is-warning" role="alert">
            {state.issue}
            {engine ? ' 下方保留上次结果。' : ''}
          </div>
        )}
        <div className="settings-row">
          <div>
            <div className="settings-row-label">当前路径</div>
            <div className="settings-row-desc" data-testid="settings-current-workspace">
              {engine?.workspaceRoot ?? (state.busy ? '读取中…' : '状态未知')}
            </div>
            <div className="field-hint">
              {engine?.workspacePinned
                ? '本次启动由 MEDIADESK_WORKSPACE 指定目录，无法在此切换。'
                : engine?.workspacePicker === false
                  ? '当前平台不支持目录选择。'
                  : '选择目录仅在下次启动生效，不会搬移现有项目。'}
            </div>
          </div>
          <div className="row">
            <Button
              size="sm"
              data-testid="pick-workspace"
              disabled={!active || !!engine?.workspacePinned || engine?.workspacePicker === false}
              onClick={() => void choose()}
            >
              选择目录
            </Button>
            <Button size="sm" disabled={!active || opening} onClick={() => void open()}>
              打开目录
            </Button>
          </div>
        </div>
        {engine?.nextWorkspaceRoot && (
          <div className="workflow-note" role="status">
            下次启动：{engine.nextWorkspaceRoot}
          </div>
        )}
        <div className="settings-row">
          <div>
            <div className="settings-row-label">本地索引 · MediaDesk {engine?.version}</div>
            <div className="settings-row-desc">
              {engine
                ? 'SQLite · schema v' + engine.schemaVersion + ' · ' + engine.dbPath
                : '暂无索引信息'}
            </div>
          </div>
          <span
            data-testid="settings-sqlite"
            className={'badge' + (active ? (engine?.sqlite ? ' is-success' : ' is-danger') : '')}
          >
            {state.busy
              ? '读取中…'
              : !active
                ? '状态待确认'
                : engine?.sqlite
                  ? 'SQLite 可读取'
                  : 'SQLite 读取失败'}
          </span>
        </div>
        {state.data?.encryption.warning && (
          <div className="workflow-note is-warning">{state.data.encryption.warning}</div>
        )}
      </div>
    </section>
  );
}

export function ResolverCard() {
  const state = useStatusTask<ResolverInfoDto>(readResolver);
  const [draft, setDraft] = useState<ResolverConfigDto | null>(null);
  const [token, setToken] = useState('');
  const [checking, setChecking] = useState(false);
  const [tested, setTested] = useState<ConnectionTestDto | null>(null);
  const toast = useToast();
  const model = draft ?? state.data;
  const update = (value: Partial<ResolverConfigDto>) => {
    if (model) setDraft({ ...model, ...value });
    setTested(null);
  };
  const disabled = state.busy || checking;
  const save = async () => {
    if (!model) return;
    const { provider, baseUrl, itemEndpointUrl, creatorEndpointUrl } = model;
    setTested(null);
    const saved = await state.run(() =>
      unwrap(
        window.mediadesk.settings.saveResolver({
          provider,
          baseUrl,
          itemEndpointUrl,
          creatorEndpointUrl,
        }),
      ),
    );
    if (saved) {
      setDraft(null);
      toast.notify('解析服务配置已保存。', 'success');
    }
  };
  const saveToken = async () => {
    setTested(null);
    const saved = await state.run(async () => {
      await unwrap(window.mediadesk.settings.saveResolverToken(token.trim()));
      setToken('');
      try {
        return await readResolver();
      } catch {
        throw new Error('已提交 Token，状态读取失败，请重新读取。');
      }
    });
    if (saved) toast.notify('解析 Token 已保存到本机。', 'success');
  };
  const check = async () => {
    setChecking(true);
    setTested(null);
    try {
      setTested(await unwrap(window.mediadesk.settings.testParser()));
    } catch (error) {
      setTested({ ok: false, message: errorMessage(error) });
    } finally {
      setChecking(false);
    }
  };
  return (
    <section className="card local-settings" data-testid="settings-resolver">
      <div className="card-header">
        <span className="card-title">其他平台解析服务（可选）</span>
        <span className="badge">
          {!state.data
            ? '状态待确认'
            : state.data.tokenConfigured
              ? 'Token 已配置'
              : 'Token 未配置'}
        </span>
      </div>
      <div className="card-body">
        {state.issue && (
          <div role="alert" className="workflow-note is-warning">
            {state.issue}
            <Button size="sm" disabled={disabled} onClick={() => void state.run()}>
              重新读取
            </Button>
          </div>
        )}
        {model && (
          <>
            <p className="field-hint">
              抖音作品由本机直连公开页面和官方开放接口，不使用以下服务或密钥。
            </p>
            <div className="form-grid">
              <label className="field">
                <span className="field-label">解析服务</span>
                <select
                  className="select"
                  disabled={disabled}
                  aria-label="解析服务"
                  data-testid="resolver-provider"
                  value={model.provider}
                  onChange={(e) =>
                    update({ provider: e.target.value as ResolverConfigDto['provider'] })
                  }
                >
                  <option value="off">关闭第三方解析</option>
                  <option value="tikhub">TikHub 合规聚合 API</option>
                  <option value="custom">自定义解析端点</option>
                </select>
              </label>
              {model.provider !== 'off' && (
                <>
                  <label className="field">
                    <span className="field-label">Base URL</span>
                    <input
                      className="input"
                      aria-label="解析服务地址"
                      disabled={disabled}
                      value={model.baseUrl ?? ''}
                      onChange={(e) => update({ baseUrl: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">作品解析地址</span>
                    <input
                      className="input"
                      aria-label="作品解析地址"
                      disabled={disabled}
                      value={model.itemEndpointUrl ?? ''}
                      onChange={(e) => update({ itemEndpointUrl: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">博主解析地址</span>
                    <input
                      className="input"
                      aria-label="博主解析地址"
                      disabled={disabled}
                      value={model.creatorEndpointUrl ?? ''}
                      onChange={(e) => update({ creatorEndpointUrl: e.target.value })}
                    />
                  </label>
                </>
              )}
            </div>
            {model.provider !== 'off' && (
              <div className="field-hint">
                填写实际使用的完整解析地址和 Token。单独填写 Base URL 不会启用解析。请确认地址可信。
              </div>
            )}
            <div className="provider-key-row">
              <input
                className="input"
                type="password"
                autoComplete="off"
                aria-label="解析服务 Token"
                value={token}
                placeholder="解析服务 Token"
                disabled={disabled}
                onChange={(event) => {
                  setToken(event.currentTarget.value);
                  setTested(null);
                }}
              />
              <Button
                size="sm"
                disabled={disabled || !token.trim()}
                onClick={() => void saveToken()}
              >
                保存 Token
              </Button>
              <Button
                variant="primary"
                size="sm"
                data-testid="resolver-save"
                disabled={disabled}
                onClick={() => void save()}
              >
                保存配置
              </Button>
              <Button
                size="sm"
                disabled={disabled || !!draft || !!token.trim()}
                onClick={() => void check()}
              >
                检查配置
              </Button>
            </div>
            {(draft || !!token.trim()) && (
              <div className="field-hint">有尚未保存的修改，保存后可检查本机配置。</div>
            )}
            {tested && (
              <div
                role="status"
                className={'provider-test-result ' + (tested.ok ? 'test-ok' : 'test-fail')}
              >
                {tested.message}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

export function YouTubeCard() {
  const state = useStatusTask<YoutubeInfoDto>(readYT);
  const [key, setKey] = useState('');
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<ConnectionTestDto | null>(null);
  const toast = useToast();
  const save = async () => {
    setResult(null);
    const saved = await state.run(async () => {
      await unwrap(window.mediadesk.settings.saveYoutubeKey(key.trim()));
      setKey('');
      try {
        return await readYT();
      } catch {
        throw new Error('密钥已提交，状态读取失败，请重新读取。');
      }
    });
    if (saved) toast.notify('YouTube 密钥已保存到本机。', 'success');
  };
  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      setResult(await unwrap(window.mediadesk.settings.testYoutube()));
    } catch (error) {
      setResult({ ok: false, message: errorMessage(error) });
    } finally {
      setTesting(false);
    }
  };
  const disabled = state.busy || testing || !state.data;
  return (
    <section className="card local-settings" data-testid="settings-youtube">
      <div className="card-header">
        <span className="card-title">YouTube Data API（可选）</span>
        <span className="badge">
          {!state.data ? '状态待确认' : state.data.configured ? '已配置' : '未配置'}
        </span>
      </div>
      <div className="card-body">
        {state.issue && (
          <div role="alert" className="workflow-note is-warning">
            {state.issue}
            <Button size="sm" disabled={state.busy || testing} onClick={() => void state.run()}>
              重新读取
            </Button>
          </div>
        )}
        <div className="provider-key-row">
          <input
            type="password"
            aria-label="YouTube API Key"
            autoComplete="off"
            className="input"
            data-testid="youtube-key"
            placeholder="YouTube Data API v3 Key"
            value={key}
            disabled={disabled}
            onChange={(e) => {
              setKey(e.currentTarget.value);
              setResult(null);
            }}
          />
          <Button size="sm" disabled={disabled || !key.trim()} onClick={() => void save()}>
            保存密钥
          </Button>
          <Button size="sm" disabled={disabled || !!key.trim()} onClick={() => void test()}>
            {testing ? '测试中…' : '测试连接'}
          </Button>
        </div>
        <p className="field-hint">
          {key.trim() ? '请先保存新密钥。' : '测试连接仅检查公开数据接口，不代表已登录。'}
        </p>
        {result && (
          <div
            role="status"
            className={'provider-test-result ' + (result.ok ? 'test-ok' : 'test-fail')}
          >
            {result.message}
          </div>
        )}
      </div>
    </section>
  );
}
