import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import type {
  ChromiumSearchEngineDto,
  ResearchConfigDto,
  SearchBackendDto,
} from '../shared/types';
import { apiV6 } from '../lib/api-v6';
import { errorMessage, unwrap } from '../lib/api';
import { useToast } from './ui/Toast';
import { Button } from './ui/Button';

interface BrowserStatusView {
  available: boolean;
  running: boolean;
  browserPath: string | null;
  candidates: Array<{ name: string; path: string; brand: string }>;
  port: number;
  profileDir: string;
  browserVersion: string | null;
  error: string | null;
}

const BACKEND_LABELS: Record<SearchBackendDto, string> = {
  searxng: 'SearXNG',
  chromium: 'Chromium 搜索页',
  deepseek: 'DeepSeek Search',
};

export function LocalEngineSettings(): ReactNode {
  const toast = useToast();
  const [browserPath, setBrowserPath] = useState('');
  const [port, setPort] = useState(9333);
  const [minIntervalMs, setMinIntervalMs] = useState(2500);
  const [status, setStatus] = useState<BrowserStatusView | null>(null);
  const [research, setResearch] = useState<ResearchConfigDto | null>(null);
  const [searxngUrl, setSearxngUrl] = useState('');
  const [order, setOrder] = useState<SearchBackendDto[]>(['chromium', 'searxng']);
  const [engine, setEngine] = useState<ChromiumSearchEngineDto>('bing');
  const [tools, setTools] = useState<string[]>([]);
  const [workspaceRoot, setWorkspaceRoot] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const loadBrowser = async (): Promise<void> => {
    try {
      const config = await unwrap(apiV6.settings.browserConfig());
      setBrowserPath(config.browserPath ?? '');
      setPort(config.port);
      setMinIntervalMs(config.minIntervalMs);
      const nextStatus = (await unwrap(apiV6.settings.browserStatus())) as BrowserStatusView;
      setStatus(nextStatus);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const loadResearch = async (): Promise<void> => {
    try {
      const config = await unwrap(apiV6.settings.researchConfig());
      setResearch(config);
      setSearxngUrl(config.searxngBaseUrl);
      setOrder(config.order);
      setEngine(config.chromiumEngine);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  useEffect(() => {
    void loadBrowser();
    void loadResearch();
    void (async () => {
      try {
        const info = await unwrap(apiV6.settings.info());
        setWorkspaceRoot(info.engine.workspaceRoot);
      } catch {
        setWorkspaceRoot('');
      }
    })();
  }, []);

  const saveBrowser = async (): Promise<void> => {
    setBusy('browser-save');
    try {
      await unwrap(
        apiV6.settings.saveBrowserConfig({
          browserPath: browserPath.trim().length > 0 ? browserPath.trim() : null,
          port,
          minIntervalMs,
        }),
      );
      await loadBrowser();
      toast.notify('专用 Chromium 配置已保存。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const launch = async (foreground: boolean): Promise<void> => {
    setBusy(foreground ? 'foreground' : 'launch');
    try {
      await unwrap(apiV6.settings.launchBrowser(foreground));
      await loadBrowser();
      toast.notify(
        foreground ? '已把专用 Chromium 切到前台。' : '专用 Chromium 已启动。',
        'success',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const saveResearch = async (): Promise<void> => {
    setBusy('research');
    try {
      const next = await unwrap(
        apiV6.settings.saveResearchConfig({
          searxngBaseUrl: searxngUrl.trim(),
          order,
          chromiumEngine: engine,
        }),
      );
      setResearch(next);
      toast.notify('搜索后端配置已保存。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const move = (index: number, direction: -1 | 1): void => {
    const target = index + direction;
    if (target < 0 || target >= order.length) {
      return;
    }
    const next = [...order];
    const current = next[index];
    const swap = next[target];
    if (current === undefined || swap === undefined) {
      return;
    }
    next[index] = swap;
    next[target] = current;
    setOrder(next);
  };

  const detectTools = async (): Promise<void> => {
    setBusy('tools');
    try {
      const result = await unwrap(apiV6.settings.detectTools());
      setTools([
        `ffmpeg：${result.tools.ffmpegPath ?? '未检测到'}`,
        `ffprobe：${result.tools.ffprobePath ?? '未检测到'}`,
        `yt-dlp：${result.tools.ytdlpPath ?? '未检测到'}`,
        `剪映草稿目录：${result.tools.configuredJianyingRoot ?? result.tools.detectedJianyingRoot ?? '未检测到'}`,
      ]);
      toast.notify('本地工具检测完成。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="card" data-testid="local-engine-settings">
      <div className="card-header">
        <span className="card-title">本地引擎与专用 Chromium</span>
        <span className="text-xs muted">仅监听 127.0.0.1 · CDP 零运行时依赖</span>
      </div>
      <div className="card-body">
        <div className="form-grid">
          <div className="field">
            <label className="field-label">Chrome / Edge / Chromium 可执行文件</label>
            {status !== null && status.candidates.length > 0 ? (
              <select
                className="select"
                value={browserPath}
                onChange={(e) => setBrowserPath(e.target.value)}
              >
                <option value="">自动选择（{status.candidates[0]?.name ?? '无'}）</option>
                {status.candidates.map((candidate) => (
                  <option key={candidate.path} value={candidate.path}>
                    {candidate.name} · {candidate.path}
                  </option>
                ))}
              </select>
            ) : (
              <input
                className="input"
                placeholder="C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
                value={browserPath}
                onChange={(e) => setBrowserPath(e.target.value)}
              />
            )}
            <div className="field-hint">
              检测结果：
              {status === null
                ? '读取中…'
                : status.available
                  ? '已找到 Chromium 系浏览器'
                  : '未找到，请手动填写路径'}
            </div>
          </div>
          <div className="field">
            <label className="field-label">CDP 调试端口（1024-65535）</label>
            <input
              className="input"
              type="number"
              min={1024}
              max={65535}
              value={port}
              onChange={(e) => setPort(Number(e.target.value) || 9333)}
            />
          </div>
          <div className="field">
            <label className="field-label">平台采集冷却间隔（毫秒，≥1000）</label>
            <input
              className="input"
              type="number"
              min={1000}
              step={100}
              value={minIntervalMs}
              onChange={(e) => setMinIntervalMs(Number(e.target.value) || 2500)}
            />
          </div>
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <Button
            variant="secondary"
            size="sm"
            disabled={busy !== null}
            onClick={() => void saveBrowser()}
          >
            {busy === 'browser-save' ? '保存中…' : '保存浏览器配置'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={busy !== null}
            onClick={() => void launch(false)}
          >
            {busy === 'launch' ? '启动中…' : '启动专用 Chromium'}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy !== null}
            onClick={() => void launch(true)}
          >
            切到前台
          </Button>
        </div>
        <div className="text-xs muted" data-testid="cdp-status">
          CDP 状态：
          {status === null
            ? '读取中…'
            : status.running
              ? `运行中 · ${status.browserVersion ?? 'Chromium'} · 端口 ${status.port}`
              : `未运行${status.error === null ? '' : ` · ${status.error}`}`}
          <br />
          隔离资料目录：{status?.profileDir ?? '—'}
          <br />
          工作区：{workspaceRoot || '—'}
        </div>

        <div className="section-title" style={{ marginTop: 16 }}>
          资料搜索后端（按优先级）
        </div>
        <div className="field">
          <label className="field-label">
            SearXNG 自托管地址（可留空；如 http://127.0.0.1:8080）
          </label>
          <input
            className="input"
            value={searxngUrl}
            placeholder="http://127.0.0.1:8080"
            onChange={(e) => setSearxngUrl(e.target.value)}
          />
        </div>
        <div className="search-order-list">
          {order.map((backend, index) => (
            <div key={backend} className="search-order-row">
              <span className="search-order-index">{index + 1}</span>
              <span>{BACKEND_LABELS[backend]}</span>
              <div className="spacer" />
              <Button variant="ghost" size="sm" onClick={() => move(index, -1)}>
                ↑
              </Button>
              <Button variant="ghost" size="sm" onClick={() => move(index, 1)}>
                ↓
              </Button>
            </div>
          ))}
        </div>
        <div className="field">
          <label className="field-label">Chromium 真实搜索页</label>
          <select
            className="select"
            value={engine}
            onChange={(e) => setEngine(e.target.value as ChromiumSearchEngineDto)}
          >
            <option value="bing">Bing（默认，失败自动切百度）</option>
            <option value="baidu">百度</option>
            <option value="sogou_wechat">搜狗微信搜索</option>
            <option value="duckduckgo">DuckDuckGo HTML</option>
          </select>
        </div>
        <div className="row">
          <Button
            variant="secondary"
            size="sm"
            disabled={busy !== null}
            onClick={() => void saveResearch()}
          >
            {busy === 'research' ? '保存中…' : '保存搜索配置'}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy !== null}
            onClick={() => void detectTools()}
          >
            {busy === 'tools' ? '检测中…' : '重新检测本地工具'}
          </Button>
          <span className="text-xs muted">
            当前优先级：{order.map((item) => BACKEND_LABELS[item]).join(' → ')}
          </span>
        </div>
        {tools.length > 0 ? (
          <div className="text-xs muted">
            {tools.map((line) => (
              <div key={line}>{line}</div>
            ))}
          </div>
        ) : null}
        {research === null ? null : (
          <div className="text-xs muted">
            已保存 SearXNG：{research.searxngBaseUrl || '未配置'} · Chromium 引擎：
            {research.chromiumEngine}
          </div>
        )}
      </div>
    </section>
  );
}
