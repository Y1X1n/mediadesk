import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { errorMessage, unwrap } from '../../lib/api';
import type {
  DouyinDoctorDto,
  DouyinDownloadResultDto,
  DouyinHotItemDto,
  DouyinInspectDto,
  DouyinLiveResultDto,
  DouyinParseResultDto,
  DouyinSearchItemDto,
  DouyinToolInfoDto,
  DouyinTranscribeResultDto,
  DouyinUserDto,
} from '../../shared/types';

type ActionSink = (label: string, ok: boolean, detail?: string) => void;

function count(n?: number): string {
  return typeof n === 'number' ? n.toLocaleString('zh-CN') : '—';
}

function depBadge(label: string, dep?: { available: boolean; install?: { command?: string; hint?: string } }) {
  const ok = dep?.available === true;
  return (
    <span key={label} className={'dt-dep' + (ok ? ' is-ok' : ' is-missing')} title={dep?.install?.command || dep?.install?.hint || ''}>
      {label} {ok ? '✓' : '✗'}
    </span>
  );
}

export function DouyinToolsPanel({ onAction, compact = false }: { onAction?: ActionSink; compact?: boolean }): ReactNode {
  const [group, setGroup] = useState(0);
  const [tools, setTools] = useState<DouyinToolInfoDto[]>([]);
  const [doctor, setDoctor] = useState<DouyinDoctorDto | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [importedIds, setImportedIds] = useState<Record<string, boolean>>({});
  const [creatorAdded, setCreatorAdded] = useState(false);
  const [parseInput, setParseInput] = useState('');
  const [parseResult, setParseResult] = useState<DouyinParseResultDto | null>(null);
  const [hotItems, setHotItems] = useState<DouyinHotItemDto[]>([]);
  const [searchKeyword, setSearchKeyword] = useState('');
  const [searchSort, setSearchSort] = useState<'general' | 'likes' | 'latest'>('general');
  const [searchDays, setSearchDays] = useState<0 | 1 | 7 | 182>(0);
  const [searchItems, setSearchItems] = useState<DouyinSearchItemDto[] | null>(null);
  const [inspectInput, setInspectInput] = useState('');
  const [inspectResult, setInspectResult] = useState<DouyinInspectDto | null>(null);
  const [userTarget, setUserTarget] = useState('');
  const [userResult, setUserResult] = useState<DouyinUserDto | null>(null);
  const [downloadUrl, setDownloadUrl] = useState('');
  const [downloadMode, setDownloadMode] = useState<'post' | 'like' | 'mix' | 'allmix' | 'music' | 'collect' | 'collectmix'>('post');
  const [downloadLimit, setDownloadLimit] = useState('10');
  const [downloadVideo, setDownloadVideo] = useState(true);
  const [downloadJSON, setDownloadJSON] = useState(false);
  const [downloadResult, setDownloadResult] = useState<DouyinDownloadResultDto | null>(null);
  const [liveUrl, setLiveUrl] = useState('');
  const [liveSeconds, setLiveSeconds] = useState('60');
  const [liveResult, setLiveResult] = useState<DouyinLiveResultDto | null>(null);
  const [transcribePath, setTranscribePath] = useState('');
  const [transcribeModel, setTranscribeModel] = useState('');
  const [transcribeLanguage, setTranscribeLanguage] = useState('zh');
  const [transcribeResult, setTranscribeResult] = useState<DouyinTranscribeResultDto | null>(null);
  const seq = useRef(0);

  const loadStatus = useCallback(async () => {
    const token = ++seq.current;
    const [statusResult, doctorResult] = await Promise.allSettled([
      unwrap(window.mediadesk.douyinTools.status()),
      unwrap(window.mediadesk.douyinTools.doctor()),
    ]);
    if (token !== seq.current) return;
    if (statusResult.status === 'fulfilled') setTools(statusResult.value.tools);
    setDoctor(doctorResult.status === 'fulfilled' ? doctorResult.value : null);
  }, []);

  useEffect(() => {
    void loadStatus();
    return () => {
      seq.current++;
    };
  }, [loadStatus]);

  const runOp = async (key: string, label: string, work: () => Promise<string | void>): Promise<void> => {
    if (busy) return;
    setBusy(key);
    setError('');
    setNotice('');
    try {
      const detail = await work();
      onAction?.(label, true, detail ?? undefined);
    } catch (e) {
      const msg = errorMessage(e);
      setError(msg);
      onAction?.(label, false, msg);
    } finally {
      setBusy(null);
    }
  };

  const toolOf = (id: string): DouyinToolInfoDto | undefined => tools.find((t) => t.id === id);
  const dl = toolOf('douyin-dl');
  const pv = toolOf('parse-video');
  const loginStatus = dl?.loginStatus ?? (dl?.loggedIn ? 'logged_in' : 'none');
  const loginText = !dl?.available ? '不可用' : loginStatus === 'logged_in' ? '已登录' : loginStatus === 'device_only' ? '登录已过期' : '未登录';
  const loginOk = loginStatus === 'logged_in';
  const deps = doctor?.deps;

  const runLogin = (): Promise<void> =>
    runOp('login', '扫码登录抖音', async () => {
      const r = await unwrap(window.mediadesk.douyinTools.login({ timeoutSec: 180 }));
      await loadStatus();
      return r.login_status === 'logged_in' ? '抖音登录成功' : '登录状态：' + r.login_status;
    });
  const runRefresh = (): Promise<void> =>
    runOp('refresh', '刷新 douyin-dl 状态', async () => {
      await loadStatus();
    });
  const runParse = (): Promise<void> =>
    runOp('parse', '解析抖音链接', async () => {
      const r = await unwrap(window.mediadesk.douyinTools.parse({ url: parseInput.trim() }));
      setParseResult(r);
      return r.title || '已解析';
    });
  const runHot = (): Promise<void> =>
    runOp('hot', '拉取抖音热榜', async () => {
      const r = await unwrap(window.mediadesk.douyinTools.hot({ max: 10 }));
      setHotItems(r.items);
      return `${r.items.length} 条`;
    });
  const runSearch = (): Promise<void> =>
    runOp('search', '搜索抖音作品', async () => {
      const r = await unwrap(
        window.mediadesk.douyinTools.search({ keyword: searchKeyword.trim(), max: 20, sort: searchSort, publishDays: searchDays }),
      );
      setSearchItems(r.items);
      return `${r.items.length} 条`;
    });
  const importSearchItem = (item: DouyinSearchItemDto): Promise<void> =>
    runOp('import-' + item.aweme_id, '加入参考素材', async () => {
      const canonicalUrl = 'https://www.douyin.com/video/' + item.aweme_id;
      const likes = item.stats?.digg ?? null;
      const comments = item.stats?.comment ?? null;
      const shares = item.stats?.share ?? null;
      const collects = item.stats?.collect ?? null;
      const payload = {
        resolution: 'metadata' as const,
        platform: 'douyin',
        kind: 'item' as const,
        canonicalUrl,
        itemId: item.aweme_id,
        url: canonicalUrl,
        sourceItemId: item.aweme_id,
        title: item.desc || item.aweme_id,
        author: item.author?.nickname ?? '',
        authorId: item.author?.sec_uid ?? null,
        authorAvatar: null,
        coverUrl: null,
        durationSec: item.duration_s ?? null,
        metrics: { views: null, likes, collects, comments, shares, fans: null },
        views: null,
        likes,
        collects,
        comments,
        shares,
        fans: null,
        description: item.desc || '',
        contentText: item.desc || '',
        transcript: null,
        transcriptSource: null,
        audioUrl: null,
        status: 'ok' as const,
        missingHints: [],
        sourceLayer: 'douyin_public',
      };
      const created = await unwrap(window.mediadesk.discover.importResolved(payload));
      setImportedIds((prev) => ({ ...prev, [item.aweme_id]: true }));
      setNotice('已加入参考素材：' + (created.title || item.desc || item.aweme_id));
      return created.title || item.desc;
    });
  const addUserAsCreator = (): Promise<void> =>
    runOp('add-creator', '加入对标博主', async () => {
      if (!userResult) return;
      const secUid = userResult.sec_uid;
      const creator = await unwrap(
        window.mediadesk.creators.addManual({
          platform: 'douyin',
          name: userResult.nickname || secUid,
          uid: secUid,
          profileUrl: 'https://www.douyin.com/user/' + secUid,
          bio: userResult.signature || null,
          followers: userResult.follower_count ?? null,
          totalLikes: userResult.total_favorited ?? null,
          totalWorks: userResult.aweme_count ?? null,
        }),
      );
      setCreatorAdded(true);
      try {
        const sync = await unwrap(window.mediadesk.creators.syncWorks(creator.id));
        setNotice(
          '已加入对标博主「' + creator.name + '」，同步 ' + sync.synced + ' 条作品（新增 ' + sync.inserted + '）' +
            (sync.source === 'douyin-dl' ? ' · douyin-dl' : ''),
        );
        return sync.synced + ' 条作品';
      } catch (e) {
        throw new Error('已加入对标博主「' + creator.name + '」，但作品同步未完成：' + errorMessage(e));
      }
    });
  const runInspect = (): Promise<void> =>
    runOp('inspect', '识别抖音链接', async () => {
      const r = await unwrap(window.mediadesk.douyinTools.inspect({ url: inspectInput.trim() }));
      setInspectResult(r);
      return r.url_type || '已识别';
    });
  const runUser = (): Promise<void> =>
    runOp('user', '查询抖音达人资料', async () => {
      const r = await unwrap(window.mediadesk.douyinTools.user({ target: userTarget.trim() }));
      setUserResult(r);
      return r.nickname || r.sec_uid;
    });
  const runDownload = (): Promise<void> =>
    runOp('download', 'douyin-dl 批量下载', async () => {
      const limit = Math.max(0, Math.min(500, Number.parseInt(downloadLimit, 10) || 0));
      const r = await unwrap(
        window.mediadesk.douyinTools.download({
          url: downloadUrl.trim(),
          mode: downloadMode,
          limit,
          video: downloadVideo,
          json: downloadJSON,
          comments: false,
        }),
      );
      setDownloadResult(r);
      if (!transcribePath.trim()) setTranscribePath(r.path);
      return `${r.count} 个文件 → ${r.path}`;
    });
  const runLive = (): Promise<void> =>
    runOp('live', 'douyin-dl 直播录制', async () => {
      const maxDurationSec = Math.max(1, Math.min(7200, Number.parseInt(liveSeconds, 10) || 60));
      const r = await unwrap(window.mediadesk.douyinTools.live({ url: liveUrl.trim(), maxDurationSec }));
      setLiveResult(r);
      return `${r.segments ?? 0} 段 → ${r.outDir}`;
    });
  const runTranscribe = (): Promise<void> =>
    runOp('transcribe', 'douyin-dl 本地转写', async () => {
      const r = await unwrap(
        window.mediadesk.douyinTools.transcribe({
          path: transcribePath.trim(),
          model: transcribeModel.trim() || undefined,
          language: transcribeLanguage.trim() || undefined,
        }),
      );
      setTranscribeResult(r);
      return `${r.count} 个文件`;
    });

  return (
    <div data-testid="douyin-panel">
      {!compact && <div className="sys-sec-head">
        <h2>抖音采集工具</h2>
        <span>
          已接入：parse-video（分享链解析）· douyin-dl（登录 / 热榜 / 搜索 / 达人资料 / 批量下载 / 直播录制 / 本地转写）
        </span>
      </div>}

      <section className="sys-panel dt-doctor" data-testid="dt-doctor">
        <div className="sys-panel-head-row">
          <h3>douyin-dl</h3>
          <span className={'badge' + (loginOk ? ' is-success' : dl?.available ? ' is-warning' : ' is-warning')} data-testid="dt-login-badge">
            {!dl ? '检测中' : dl.available ? loginText : '未就绪'}
          </span>
        </div>
        <div className="dt-tool-detail">{dl?.detail || '正在检测…'}</div>
        <div className="dt-deps">
          {depBadge('ffmpeg', deps?.ffmpeg)}
          {depBadge('playwright', deps?.playwright)}
          {depBadge('whisper', deps?.whisper)}
          {dl?.version ? <span className="dt-dep">版本 {dl.version}</span> : null}
        </div>
        {deps?.whisper && !deps.whisper.available ? (
          <div className="dt-hint">
            本地转写需要 Whisper：<code>{deps.whisper.install?.command || 'uv pip install openai-whisper'}</code>
          </div>
        ) : null}
        <div className="sys-toolbar">
          <Button variant="primary" size="sm" data-testid="dt-login-btn" disabled={busy !== null} onClick={() => void runLogin()}>
            {busy === 'login' ? '等待扫码登录…' : loginOk ? '重新扫码登录' : '扫码登录抖音'}
          </Button>
          <Button size="sm" data-testid="dt-refresh-btn" disabled={busy !== null} onClick={() => void runRefresh()}>
            {busy === 'refresh' ? '检测中…' : '刷新状态'}
          </Button>
          <span
            className="dt-hint"
            title="会在 MediaDesk 专用 Chrome 窗口打开抖音并自动识别登录（持久窗口，登录一次长期有效，之后不再新开 Chrome 窗口）；成功后搜索、达人资料、批量下载、对标博主同步都可用。"
          >
            专用 Chrome 窗口登录一次，长期有效。
          </span>
        </div>
        {error ? (
          <div className="research-empty" role="alert" data-testid="dt-error">{error}</div>
        ) : null}
        {notice ? (
          <div className="dt-notice" role="status" data-testid="dt-notice">{notice}</div>
        ) : null}
      </section>

      {compact && <div className="capture-tools" role="group" aria-label="选择抖音工具">
        {['解析与热榜','作品与达人搜索','链接与下载','直播与转写'].map((name,index) =>
          <button key={name} aria-pressed={group === index} onClick={() => setGroup(index)}>{name}</button>)}
      </div>}
      <div className="sys-2col dt-tools" hidden={compact && group !== 0}>
        <section className="sys-panel">
          <div className="sys-panel-head-row">
            <h3>parse-video · 分享链解析</h3>
            <span className={'badge' + (pv?.available ? ' is-success' : ' is-warning')} data-testid="dt-parse-badge">
              {pv ? (pv.available ? '可用' : '未就绪') : '检测中'}
            </span>
          </div>
          <div className="dt-tool-detail">{pv?.detail || '正在检测…'}</div>
          <div className="dt-parse-row">
            <input
              className="input"
              data-testid="dt-parse-input"
              placeholder="粘贴抖音分享链接或分享文案"
              value={parseInput}
              onChange={(e) => setParseInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void runParse();
                }
              }}
            />
            <Button variant="primary" size="sm" data-testid="dt-parse-submit" disabled={busy !== null || !parseInput.trim()} onClick={() => void runParse()}>
              {busy === 'parse' ? '解析中…' : '解析'}
            </Button>
          </div>
          {parseResult ? (
            <div className="dt-parse-result" data-testid="dt-parse-result">
              <div className="dt-parse-title">{parseResult.title || '（无标题）'}</div>
              <div className="dt-parse-meta">
                {parseResult.authorName || '未知作者'}
                {parseResult.authorUid ? ' · ' + parseResult.authorUid : ''}
                {parseResult.images.length ? ` · 图集 ${parseResult.images.length} 张` : ''}
              </div>
              <div className="dt-parse-links">
                {parseResult.videoUrl ? (
                  <a href={parseResult.videoUrl} target="_blank" rel="noreferrer">视频直链 ↗</a>
                ) : null}
                {parseResult.coverUrl ? (
                  <a href={parseResult.coverUrl} target="_blank" rel="noreferrer">封面 ↗</a>
                ) : null}
              </div>
            </div>
          ) : null}
        </section>

        <section className="sys-panel">
          <div className="sys-panel-head-row">
            <h3>抖音热榜</h3>
            <span className="badge">匿名可用</span>
          </div>
          <div className="dt-tool-detail">来自 douyin-dl agent hot（实时热榜前 10）。</div>
          <div className="sys-toolbar">
            <Button size="sm" data-testid="dt-hot-btn" disabled={busy !== null} onClick={() => void runHot()}>
              {busy === 'hot' ? '拉取中…' : '拉取抖音热榜'}
            </Button>
          </div>
          {hotItems.length > 0 ? (
            <ol className="dt-hot-list" data-testid="dt-hot-list">
              {hotItems.map((item, index) => (
                <li key={(item.rank ?? index) + '-' + item.word}>
                  <span className="dt-hot-rank">{item.rank ?? index + 1}</span>
                  <span className="dt-hot-word">{item.word}</span>
                </li>
              ))}
            </ol>
          ) : null}
        </section>
      </div>

      <div className="sys-2col dt-tools" hidden={compact && group !== 1}>
        <section className="sys-panel" data-testid="dt-search-card">
          <div className="sys-panel-head-row">
            <h3>搜索作品</h3>
            <span className="badge">需登录</span>
          </div>
          <div className="dt-parse-row">
            <input
              className="input"
              data-testid="dt-search-input"
              placeholder="关键词，如：露营"
              value={searchKeyword}
              onChange={(e) => setSearchKeyword(e.target.value)}
            />
            <Button variant="primary" size="sm" data-testid="dt-search-submit" disabled={busy !== null || !searchKeyword.trim()} onClick={() => void runSearch()}>
              {busy === 'search' ? '搜索中…' : '搜索'}
            </Button>
          </div>
          <div className="dt-inline-fields">
            <label className="sys-field">
              <span>排序</span>
              <select className="select" data-testid="dt-search-sort" value={searchSort} onChange={(e) => setSearchSort(e.target.value as 'general' | 'likes' | 'latest')}>
                <option value="general">综合</option>
                <option value="likes">最多点赞</option>
                <option value="latest">最新发布</option>
              </select>
            </label>
            <label className="sys-field">
              <span>发布时间</span>
              <select className="select" data-testid="dt-search-days" value={searchDays} onChange={(e) => setSearchDays(Number(e.target.value) as 0 | 1 | 7 | 182)}>
                <option value={0}>不限</option>
                <option value={1}>一天内</option>
                <option value={7}>一周内</option>
                <option value={182}>半年内</option>
              </select>
            </label>
          </div>
          {searchItems ? (
            searchItems.length === 0 ? (
              <div className="research-empty">没有搜到作品。</div>
            ) : (
              <ul className="dt-result-list" data-testid="dt-search-list">
                {searchItems.map((item) => (
                  <li key={item.aweme_id}>
                    <div className="dt-result-main">
                      <span className="dt-result-title">{item.desc || item.aweme_id}</span>
                      <span className="dt-result-meta">
                        {item.author?.nickname || '未知作者'}
                        {' · 赞 ' + count(item.stats?.digg) + ' · 评 ' + count(item.stats?.comment) + ' · 藏 ' + count(item.stats?.collect)}
                        {item.media_type === 'gallery' ? ' · 图集' : ''}
                      </span>
                    </div>
                    {item.share_url ? (
                      <a className="dt-result-link" href={item.share_url} target="_blank" rel="noreferrer">打开 ↗</a>
                    ) : null}
                    {item.media_type !== 'gallery' && item.share_url === 'https://www.douyin.com/video/' + item.aweme_id ? (
                      importedIds[item.aweme_id] ? (
                        <span className="dt-result-meta" data-testid={'dt-imported-' + item.aweme_id}>已入库</span>
                      ) : (
                        <button
                          type="button"
                          className="dt-result-action"
                          data-testid={'dt-import-' + item.aweme_id}
                          disabled={busy !== null}
                          onClick={() => void importSearchItem(item)}
                        >
                          {busy === 'import-' + item.aweme_id ? '入库中…' : '加入素材库'}
                        </button>
                      )
                    ) : null}
                  </li>
                ))}
              </ul>
            )
          ) : null}
        </section>

        <section className="sys-panel" data-testid="dt-user-card">
          <div className="sys-panel-head-row">
            <h3>达人资料</h3>
            <span className="badge">需登录（Cookie）</span>
          </div>
          <div className="dt-parse-row">
            <input
              className="input"
              data-testid="dt-user-input"
              placeholder="博主主页链接或 sec_uid"
              value={userTarget}
              onChange={(e) => setUserTarget(e.target.value)}
            />
            <Button variant="primary" size="sm" data-testid="dt-user-submit" disabled={busy !== null || !userTarget.trim()} onClick={() => void runUser()}>
              {busy === 'user' ? '查询中…' : '查询'}
            </Button>
          </div>
          {userResult ? (
            <div className="dt-parse-result" data-testid="dt-user-result">
              <div className="dt-parse-title">{userResult.nickname || userResult.sec_uid}</div>
              <div className="dt-parse-meta">
                {userResult.unique_id ? '抖音号 ' + userResult.unique_id + ' · ' : ''}
                粉丝 {count(userResult.follower_count)} · 获赞 {count(userResult.total_favorited)} · 作品 {count(userResult.aweme_count)}
                {userResult.ip_location ? ' · IP ' + userResult.ip_location : ''}
              </div>
              {userResult.signature ? <div className="dt-parse-meta">{userResult.signature}</div> : null}
              <div className="sys-toolbar">
                <Button size="sm" data-testid="dt-user-add-creator" disabled={busy !== null} onClick={() => void addUserAsCreator()}>
                  {busy === 'add-creator' ? '加入并同步中…' : creatorAdded ? '已在达人库 · 重新同步作品' : '加入对标博主'}
                </Button>
                <span className="dt-hint">加入达人库后自动用 douyin-dl 同步主页作品。</span>
              </div>
            </div>
          ) : null}
        </section>
      </div>

      <div className="sys-2col dt-tools" hidden={compact && group !== 2}>
        <section className="sys-panel" data-testid="dt-inspect-card">
          <div className="sys-panel-head-row">
            <h3>链接识别</h3>
            <span className="badge">匿名可用</span>
          </div>
          <div className="dt-parse-row">
            <input
              className="input"
              data-testid="dt-inspect-input"
              placeholder="抖音链接 / 短链 / 分享文案"
              value={inspectInput}
              onChange={(e) => setInspectInput(e.target.value)}
            />
            <Button variant="primary" size="sm" data-testid="dt-inspect-submit" disabled={busy !== null || !inspectInput.trim()} onClick={() => void runInspect()}>
              {busy === 'inspect' ? '识别中…' : '识别'}
            </Button>
          </div>
          {inspectResult ? (
            <div className="dt-parse-result" data-testid="dt-inspect-result">
              <div className="dt-parse-title">
                {inspectResult.url_type || '未知'} · {inspectResult.capability || '—'}
              </div>
              <div className="dt-parse-meta">{inspectResult.resolved_url || inspectResult.input || ''}</div>
              {inspectResult.suggested_verb ? <div className="dt-parse-meta">建议命令：{inspectResult.suggested_verb}</div> : null}
              {inspectResult.note ? <div className="dt-parse-meta">{inspectResult.note}</div> : null}
            </div>
          ) : null}
        </section>

        <section className="sys-panel" data-testid="dt-download-card">
          <div className="sys-panel-head-row">
            <h3>批量下载（CLI 模式）</h3>
            <span className="badge">需登录</span>
          </div>
          <div className="dt-parse-row">
            <input
              className="input"
              data-testid="dt-download-url"
              placeholder="主页 / 合集 / 单作品 链接"
              value={downloadUrl}
              onChange={(e) => setDownloadUrl(e.target.value)}
            />
          </div>
          <div className="dt-inline-fields">
            <label className="sys-field">
              <span>模式</span>
              <select className="select" data-testid="dt-download-mode" value={downloadMode} onChange={(e) => setDownloadMode(e.target.value as typeof downloadMode)}>
                <option value="post">主页作品</option>
                <option value="like">喜欢</option>
                <option value="mix">合集</option>
                <option value="collect">收藏</option>
                <option value="music">音乐</option>
                <option value="allmix">全部合集</option>
                <option value="collectmix">收藏合集</option>
              </select>
            </label>
            <label className="sys-field">
              <span>数量（0 = 不限）</span>
              <input className="input" type="number" min={0} max={500} data-testid="dt-download-limit" value={downloadLimit} onChange={(e) => setDownloadLimit(e.target.value)} />
            </label>
          </div>
          <div className="dt-checks">
            <label className="dt-check"><input type="checkbox" checked={downloadVideo} onChange={(e) => setDownloadVideo(e.target.checked)} />下载视频</label>
            <label className="dt-check"><input type="checkbox" checked={downloadJSON} onChange={(e) => setDownloadJSON(e.target.checked)} />保存作品 JSON</label>
          </div>
          <div className="sys-toolbar">
            <Button variant="primary" size="sm" data-testid="dt-download-submit" disabled={busy !== null || !downloadUrl.trim()} onClick={() => void runDownload()}>
              {busy === 'download' ? '下载中…' : '开始批量下载'}
            </Button>
            <span className="dt-hint">保存到工作区 douyin-downloads/ 目录。</span>
          </div>
          {downloadResult ? (
            <div className="dt-parse-result" data-testid="dt-download-result">
              <div className="dt-parse-title">{downloadResult.count} 个文件 · {downloadResult.mode}</div>
              {downloadResult.commentImport?.message && (
                <p role="status" data-testid="dt-comment-import">{downloadResult.commentImport.message}</p>
              )}
              <div className="dt-parse-meta">{downloadResult.path}</div>
              {downloadResult.files.length > 0 ? (
                <ul className="dt-file-list">
                  {downloadResult.files.slice(0, 20).map((file) => (
                    <li key={file}>{file}</li>
                  ))}
                </ul>
              ) : null}
              {downloadResult.output ? (
                <details className="dt-output">
                  <summary>命令输出</summary>
                  <pre>{downloadResult.output}</pre>
                </details>
              ) : null}
            </div>
          ) : null}
        </section>
      </div>

      <div className="sys-2col dt-tools" hidden={compact && group !== 3}>
        <section className="sys-panel" data-testid="dt-live-card">
          <div className="sys-panel-head-row">
            <h3>直播录制</h3>
            <span className="badge">匿名可用</span>
          </div>
          <div className="dt-parse-row">
            <input
              className="input"
              data-testid="dt-live-url"
              placeholder="直播间链接 https://live.douyin.com/…"
              value={liveUrl}
              onChange={(e) => setLiveUrl(e.target.value)}
            />
            <input
              className="input dt-number"
              type="number"
              min={1}
              max={7200}
              data-testid="dt-live-seconds"
              aria-label="录制秒数"
              value={liveSeconds}
              onChange={(e) => setLiveSeconds(e.target.value)}
            />
            <Button variant="primary" size="sm" data-testid="dt-live-submit" disabled={busy !== null || !liveUrl.trim()} onClick={() => void runLive()}>
              {busy === 'live' ? '录制中…' : '录制'}
            </Button>
          </div>
          {liveResult ? (
            <div className="dt-parse-result" data-testid="dt-live-result">
              <div className="dt-parse-title">{liveResult.segments ?? 0} 段 · {liveResult.duration_s ?? 0} 秒</div>
              <div className="dt-parse-meta">{liveResult.outDir}</div>
              {liveResult.stopped_reason ? <div className="dt-parse-meta">停止原因：{liveResult.stopped_reason}</div> : null}
              {liveResult.files?.length ? <ul className="dt-file-list">{liveResult.files.map((f) => <li key={f}>{f}</li>)}</ul> : null}
            </div>
          ) : null}
        </section>

        <section className="sys-panel" data-testid="dt-transcribe-card">
          <div className="sys-panel-head-row">
            <h3>本地转写</h3>
            <span className="badge">需 Whisper</span>
          </div>
          <div className="dt-parse-row">
            <input
              className="input"
              data-testid="dt-transcribe-path"
              placeholder="工作区内的媒体文件或目录（相对工作区）"
              value={transcribePath}
              onChange={(e) => setTranscribePath(e.target.value)}
            />
          </div>
          <div className="dt-inline-fields">
            <label className="sys-field">
              <span>模型（可空，默认 base）</span>
              <input className="input" data-testid="dt-transcribe-model" value={transcribeModel} onChange={(e) => setTranscribeModel(e.target.value)} placeholder="base / small" />
            </label>
            <label className="sys-field">
              <span>语言</span>
              <input className="input" data-testid="dt-transcribe-language" value={transcribeLanguage} onChange={(e) => setTranscribeLanguage(e.target.value)} placeholder="zh" />
            </label>
          </div>
          <div className="sys-toolbar">
            <Button variant="primary" size="sm" data-testid="dt-transcribe-submit" disabled={busy !== null || !transcribePath.trim()} onClick={() => void runTranscribe()}>
              {busy === 'transcribe' ? '转写中…' : '开始转写'}
            </Button>
          </div>
          {transcribeResult ? (
            <div className="dt-parse-result" data-testid="dt-transcribe-result">
              <div className="dt-parse-title">{transcribeResult.count} 个文件 · 失败 {transcribeResult.failed}</div>
              {transcribeResult.items.length > 0 ? (
                <ul className="dt-file-list">
                  {transcribeResult.items.map((item) => (
                    <li key={item.input}>{item.input} → {item.transcript_path || '—'}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
