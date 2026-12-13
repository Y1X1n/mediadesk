import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type {
  MediaAssetDto,
  TimelinePresetsDto,
  TranscriptCueDto,
  CleanOptionsDto,
  SubtitleStyleDto,
  RenderSettingsDto,
} from '../../shared/types';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { Icon } from '../Icons';
import { DeliveryShelf } from './DeliveryShelf';
import { unwrap } from '../../lib/api';
import { CutPreview } from './CutPreview';
import { formatClock, running, useTimeline } from './useTimeline';
import './chatcut.css';

interface Props {
  projectId: string;
  assets: MediaAssetDto[];
  selectedId: string | null;
  selectAsset: (id: string) => void;
  editSubtitles: (id: string) => void;
  importMedia: () => void;
  canRender: boolean | null;
  onBusy: (busy: boolean) => void;
}

const PANES = {
  text: '转写稿',
  clean: '智能清理',
  style: '字幕样式',
  cuts: '剪辑点',
  export: '导出',
};
type Pane = keyof typeof PANES;
const JOB_LABELS = {
  queued: '排队中',
  running: '渲染中',
  cancelling: '正在取消',
  succeeded: '渲染完成',
  failed: '渲染失败',
  cancelled: '已取消',
};
const RESOLUTIONS = ['1920x1080', '1280x720', '1080x1920', '720x1280'];
const SPEEDS = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow'];
const num = (value: string, min: number, max: number) =>
  Math.max(min, Math.min(max, Math.round(Number(value) || 0)));
const words = (value: string) =>
  value
    .split(/[,，、\r\n]+/)
    .map((x) => x.trim())
    .filter(Boolean);

function Numeric({
  label,
  value,
  min,
  max,
  update,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  update: (n: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label>
      {label}
      <input
        className="input"
        type="number"
        value={draft ?? value}
        min={min}
        max={max}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (draft !== null && draft !== '') update(num(draft, min, max));
          setDraft(null);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur();
        }}
      />
    </label>
  );
}

export function ChatCutPanel({
  projectId,
  assets,
  selectedId,
  selectAsset,
  editSubtitles,
  importMedia,
  canRender,
  onBusy,
}: Props): ReactNode {
  const op = useTimeline(projectId);
  const { view, timeline: t, job, locked, busy, conflict } = op;
  const [pane, setPane] = useState<Pane>('text');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'off' | 'on'>('all');
  const [presets, setPresets] = useState<TimelinePresetsDto | null>(null);
  const [selection, setSelection] = useState<{ id: string; from: number; to: number } | null>(null);
  const [time, setTime] = useState(0);
  const [seek, setSeek] = useState<{ ms: number; token: number; source?: boolean } | null>(null);
  const [outputName, setName] = useState('chatcut');
  const [rawWords, setRawWords] = useState<string | null>(null);
  const [follow, setFollow] = useState(true);
  const list = useRef<HTMLDivElement>(null);
  const sourceId = useRef('');
  const [pinned, setPinned] = useState('');
  const focusAfterWrite = useRef<HTMLElement | null>(null);
  const api = window.mediadesk.timeline;
  const media = useMemo(
    () => assets.filter((a) => a.kind === 'video' || a.kind === 'audio'),
    [assets],
  );
  const source = media.find((a) => a.id === t?.primaryAssetId);
  const chosen = media.find((a) => a.id === selectedId) ?? source ?? media[0];
  const currentCue = t?.cues.find((c) => c.startMs <= time && c.endMs > time);
  const cues = t?.cues ?? [];
  // Re-render lengthy transcripts at cue boundaries, not on every video frame.
  const playbackKey = useRef('');
  const reportTime = useCallback(
    (ms: number) => {
      const cue = t?.cues.find((c) => c.startMs <= ms && c.endMs > ms);
      const range = view?.cutList?.find((c) => c.startMs <= ms && c.endMs > ms);
      const key = JSON.stringify([cue?.id, range?.startMs]);
      if (key !== playbackKey.current) {
        playbackKey.current = key;
        setTime(ms);
      }
    },
    [t?.cues, view?.cutList],
  );
  const visible = useMemo(
    () =>
      cues.filter(
        (c) =>
          (filter === 'all' || c.enabled === (filter === 'on')) &&
          (pinned === c.id ||
            !query.trim() ||
            c.text.toLowerCase().includes(query.trim().toLowerCase())),
      ),
    [cues, query, filter, pinned],
  );

  useEffect(() => {
    let live = true;
    void unwrap(window.mediadesk.timeline.presets())
      .then((data) => {
        if (live) setPresets(data);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    onBusy(!!busy);
    return () => onBusy(false);
  }, [busy, onBusy]);
  useEffect(() => {
    if (source) {
      if ((sourceId.current && sourceId.current !== source.id) || !selectedId)
        selectAsset(source.id);
      sourceId.current = source.id;
    }
  }, [source, selectedId, selectAsset]);
  useEffect(() => {
    if (locked || !focusAfterWrite.current) return;
    const node = focusAfterWrite.current;
    focusAfterWrite.current = null;
    if (document.activeElement === document.body && node.isConnected)
      node.focus({ preventScroll: true });
  }, [locked]);
  useEffect(() => {
    setSelection(null);
    setRawWords(null);
  }, [view]);
  useEffect(() => {
    playbackKey.current = '';
    setTime(0);
    setSeek(null);
    setQuery('');
    setFilter('all');
  }, [t?.primaryAssetId]);
  useEffect(() => {
    const el = list.current;
    const row = el?.querySelector<HTMLElement>('[data-current="true"]');
    if (!el || !row || !follow || el.contains(document.activeElement)) return;
    const rect = el.getBoundingClientRect(),
      hit = row.getBoundingClientRect();
    if (hit.top < rect.top || hit.bottom > rect.bottom) el.scrollTop += hit.top - rect.top - 22;
  }, [currentCue?.id, follow, pane]);

  const locate = (ms: number, original = false) =>
    setSeek((old) => ({ ms, token: (old?.token ?? 0) + 1, source: original }));
  const showError = op.error && (
    <div role="alert" className="cc-notice danger">
      {op.error}{' '}
      <Button variant="ghost" size="sm" disabled={locked} onClick={op.reload}>
        重新载入
      </Button>
    </div>
  );
  if (!t || !view)
    return <>{showError || <EmptyState icon="clock" title="正在载入剪辑时间线…" />}</>;
  if (!media.length)
    return (
      <EmptyState
        icon="film"
        title="需要一段视频或音频"
        description="导入素材后就能按文字剪辑。已有图片可切到「封面与配图」查看。"
        action={<Button onClick={importMedia}>导入媒体</Button>}
      />
    );

  const disabled = locked || conflict;
  const changedSource = chosen?.id !== t.primaryAssetId;
  const stats = t.stats;
  const style = t.subtitleStyle,
    clean = t.cleanOptions,
    render = t.render;
  const setStyle = (changes: Partial<SubtitleStyleDto>) =>
    op.change({ subtitleStyle: { ...style, ...changes } });
  const setClean = (changes: Partial<CleanOptionsDto>) =>
    op.change({ cleanOptions: { ...clean, ...changes } });
  const setRender = (changes: Partial<RenderSettingsDto>) =>
    op.change({ render: { ...render, ...changes } });
  const resetSource = () => {
    if (!chosen) return;
    if (
      t.primaryAssetId &&
      !window.confirm(
        (changedSource
          ? '切换到「' + chosen.filename + '」'
          : '重新读取「' + chosen.filename + '」的原始字幕') +
          '将重建整条时间线，替换现有字幕、剪点和清理结果。不会修改原始媒体；本页可撤销。继续吗？',
      )
    ) {
      if (source) selectAsset(source.id);
      return;
    }
    op.apply('载入剪辑源', () => unwrap(api.setSource({ projectId, assetId: chosen.id })));
    setPane('text');
  };
  const changeText = (id: string, value: string) => {
    setSelection(null);
    op.change({ cues: cues.map((c) => (c.id === id ? { ...c, text: value } : c)) });
  };
  const toggle = (cue: TranscriptCueDto) =>
    op.apply(cue.enabled ? '剪掉整句' : '恢复整句', () =>
      unwrap(api.setCueEnabled({ projectId, cueId: cue.id, enabled: !cue.enabled })),
    );
  const cut = (cue: TranscriptCueDto, selected: boolean) => {
    const span = formatClock(cue.startMs) + ' – ' + formatClock(cue.endMs);
    if (selected && selection?.id === cue.id && selection.to > selection.from) {
      const part = cue.text.slice(selection.from, selection.to);
      if (
        !window.confirm(
          '剪掉「' +
            part.slice(0, 65) +
            '」和对应的音画？\n所在句：' +
            span +
            '。切点按字数比例估算，可在本页撤销。',
        )
      )
        return;
      const startOffset = Array.from(cue.text.slice(0, selection.from)).length;
      const endOffset = Array.from(cue.text.slice(0, selection.to)).length;
      op.apply('剪掉选字', () =>
        unwrap(api.removeCueText({ projectId, cueId: cue.id, startOffset, endOffset })),
      );
    } else if (
      !selected &&
      window.confirm(
        '删除字幕并剪掉 ' + span + ' 的音画？\n如需反复对比，可改用取消勾选。删除后在本页可撤销。',
      )
    ) {
      op.apply('删除整句', () => unwrap(api.deleteCue({ projectId, cueId: cue.id })));
    }
  };
  const activeRender = running(job);
  const progress = job ? Math.round(Math.max(0, Math.min(1, job.progress || 0)) * 100) : 0;
  const resolution = render.width + 'x' + render.height;
  const renderReady = source?.kind === 'video' && canRender !== false && !!stats.outputDurationMs;
  const hasSrt =
    (view.outputCues?.length ?? 0) > 0 ||
    (op.dirty && cues.some((c) => c.enabled && c.text.trim()));
  return (
    <div className="cc-work" data-testid="chatcut-panel">
      <div className="cc-desk">
        <div className="cc-source">
          <Icon name="film" size={16} />
          <select
            className="select"
            aria-label="选择主素材"
            value={chosen?.id ?? ''}
            disabled={disabled}
            onChange={(event) => selectAsset(event.target.value)}
          >
            {media.map((a) => (
              <option key={a.id} value={a.id}>
                {a.filename}
                {a.id === t.primaryAssetId ? ' · 当前剪辑源' : ''}
              </option>
            ))}
          </select>
          <Button
            size="sm"
            disabled={disabled}
            variant={changedSource ? 'primary' : 'ghost'}
            onClick={resetSource}
            data-testid="chatcut-source"
            title="从原始字幕重建时间线"
          >
            {changedSource ? '设为剪辑源' : '重载字幕'}
          </Button>
        </div>
        <div className="cc-history">
          <span className="cc-status" role="status">
            {busy
              ? busy + '…'
              : activeRender
                ? JOB_LABELS[job!.status] + ' ' + progress + '%'
                : conflict
                  ? '版本冲突'
                  : op.dirty
                    ? '有未保存修改'
                    : op.feedback || (t.revision ? '已保存 · v' + t.revision : '跟随原素材')}
          </span>
          <Button
            size="sm"
            variant="ghost"
            disabled={disabled || !op.canUndo}
            onClick={op.undo}
            title="撤销最近一次剪辑或保存"
          >
            撤销
          </Button>
          <Button size="sm" variant="ghost" disabled={disabled || !op.canRedo} onClick={op.redo}>
            重做
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={disabled || !op.dirty}
            onClick={op.saveDraft}
            data-testid="chatcut-save"
          >
            保存
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={locked}
            onClick={op.reload}
            aria-label="重新载入时间线"
            title="重新载入时间线"
          >
            <Icon name="refresh" size={14} />
          </Button>
        </div>
      </div>
      {showError}
      {conflict && !op.error && (
        <div className="cc-notice danger" role="alert">
          当前是未保存的旧稿，暂不可写入。请先复制要保留的文本，再重新载入。
        </div>
      )}
      {changedSource && source && (
        <div className="cc-notice">
          预览和导出仍对应「{source.filename}」。点击「设为剪辑源」后切换。
          <Button size="sm" variant="ghost" onClick={() => selectAsset(source.id)}>
            保留当前源
          </Button>
        </div>
      )}
      {!source ? (
        <EmptyState
          icon="film"
          title="待载入剪辑源"
          description="选择一个音频或视频，点击「设为剪辑源」开始。"
        />
      ) : (
        <div className="cc-studio">
          <CutPreview
            key={source.id}
            asset={source}
            timeline={t}
            view={view}
            seek={seek}
            onTime={reportTime}
            showStyle={pane === 'style'}
          />
          <aside className="cc-editor" aria-label="转写剪辑工具">
            <div className="cc-panes" role="group" aria-label="剪辑面板">
              {(Object.keys(PANES) as Pane[]).map((id) => (
                <button
                  type="button"
                  key={id}
                  className={'pane-' + id}
                  data-testid={'chatcut-tab-' + id}
                  aria-pressed={pane === id}
                  onClick={() => setPane(id)}
                >
                  {PANES[id]}
                  {id === 'export' && activeRender ? ' ' + progress + '%' : ''}
                </button>
              ))}
            </div>
            {pane === 'text' && (
              <>
                {cues.length > 0 && (
                  <div className="cc-search">
                    <input
                      type="search"
                      className="input"
                      aria-label="搜索字幕"
                      placeholder={'查找 ' + cues.length + ' 句字幕'}
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                    <select
                      className="select"
                      aria-label="筛选字幕"
                      value={filter}
                      onChange={(e) => setFilter(e.target.value as typeof filter)}
                    >
                      <option value="all">全部</option>
                      <option value="on">已保留</option>
                      <option value="off">已剪掉</option>
                    </select>
                    <label className="cc-check">
                      <input
                        type="checkbox"
                        checked={follow}
                        onChange={(e) => setFollow(e.target.checked)}
                      />
                      跟随
                    </label>
                  </div>
                )}
                <div className="cc-script" ref={list} aria-busy={!!busy}>
                  {!cues.length ? (
                    <EmptyState
                      icon="pen"
                      title="还没有转写稿"
                      description="可先转写或手动录入字幕，再回到这里载入。没有字幕也能去静音。"
                      action={
                        <Button size="sm" onClick={() => editSubtitles(source.id)}>
                          转写或录入字幕
                        </Button>
                      }
                    />
                  ) : !visible.length ? (
                    <EmptyState
                      title="没有符合条件的句子"
                      action={
                        <Button
                          onClick={() => {
                            setFilter('all');
                            setQuery('');
                          }}
                        >
                          清空筛选
                        </Button>
                      }
                    />
                  ) : (
                    visible.map((c) => {
                      const picked = selection?.id === c.id && selection.to > selection.from;
                      const label = formatClock(c.startMs);
                      return (
                        <div
                          key={c.id}
                          className={'cc-line' + (c.enabled ? '' : ' is-off')}
                          data-current={currentCue?.id === c.id}
                          data-testid="chatcut-cue"
                          onBlur={(event) => {
                            if (!event.currentTarget.contains(event.relatedTarget)) setPinned('');
                          }}
                        >
                          <div className="cc-line-top">
                            <label className="cc-check">
                              <input
                                type="checkbox"
                                checked={c.enabled}
                                disabled={disabled}
                                onChange={(e) => {
                                  focusAfterWrite.current = e.currentTarget;
                                  toggle(c);
                                }}
                                aria-label={'保留 ' + label + ' 的音画'}
                              />
                              {c.enabled ? '保留' : '已剪'}
                            </label>
                            <button
                              className="cc-jump"
                              type="button"
                              onClick={() => locate(c.startMs, true)}
                              aria-label={'定位原片 ' + label}
                            >
                              {label} → {formatClock(c.endMs)}
                            </button>

                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={disabled}
                              onClick={() => cut(c, false)}
                              aria-label={'删除整句 ' + label + ' 及对应音画'}
                              title="删除整句及音画"
                            >
                              <Icon name="trash" size={13} />
                            </Button>
                          </div>
                          <textarea
                            aria-label={'字幕 ' + label}
                            value={c.text}
                            rows={2}
                            onFocus={() => setPinned(c.id)}
                            readOnly={disabled}
                            onChange={(e) => changeText(c.id, e.target.value)}
                            onSelect={(e) => {
                              const el = e.currentTarget;
                              setSelection({
                                id: c.id,
                                from: el.selectionStart,
                                to: el.selectionEnd,
                              });
                            }}
                          />
                          {picked && (
                            <button
                              type="button"
                              className="cc-selected"
                              disabled={disabled}
                              onClick={() => cut(c, true)}
                            >
                              剪掉选字与对应音画 · 按字估算
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
                <div className="cc-foot">点时间定位 · 取消勾选可剪掉整句，改字只校对字幕。</div>
              </>
            )}
            {pane === 'clean' && (
              <div className="cc-fields">
                <h3>清理停顿与口癖</h3>
                <fieldset disabled={disabled}>
                  <label className="cc-check">
                    <input
                      type="checkbox"
                      checked={clean.removeFillers}
                      onChange={(e) => setClean({ removeFillers: e.target.checked })}
                    />
                    去口癖
                  </label>
                  <label>
                    词表 · 用逗号或顿号分隔
                    <textarea
                      rows={2}
                      className="textarea"
                      disabled={!clean.removeFillers}
                      value={rawWords ?? (clean.fillerWords ?? []).join('，')}
                      onChange={(e) => {
                        setRawWords(e.target.value);
                        setClean({ fillerWords: words(e.target.value) });
                      }}
                    />
                  </label>
                  <label className="cc-check">
                    <input
                      type="checkbox"
                      checked={clean.removeSilence}
                      onChange={(e) => setClean({ removeSilence: e.target.checked })}
                    />
                    去静音
                  </label>
                  <div className="cc-pair">
                    <Numeric
                      label="静音阈值 (dB)"
                      min={-90}
                      max={-1}
                      value={clean.silenceThresholdDb}
                      update={(silenceThresholdDb) => setClean({ silenceThresholdDb })}
                    />
                    <Numeric
                      label="最短静音 (ms)"
                      min={1}
                      max={60000}
                      value={clean.silenceMinDurationMs}
                      update={(silenceMinDurationMs) => setClean({ silenceMinDurationMs })}
                    />
                    <Numeric
                      label="保留气口 (ms)"
                      min={0}
                      max={5000}
                      value={clean.silencePaddingMs}
                      update={(silencePaddingMs) => setClean({ silencePaddingMs })}
                    />
                    <Numeric
                      label="口癖边距 (ms)"
                      min={0}
                      max={3000}
                      value={clean.fillerPaddingMs}
                      update={(fillerPaddingMs) => setClean({ fillerPaddingMs })}
                    />
                  </div>
                  <p>
                    按当前词表和阈值重新计算，完成后可撤销。都不勾选则移除自动清理，保留手工剪点。
                  </p>
                  {clean.removeSilence && canRender === false && (
                    <p role="status">未检测到 FFmpeg，请先关闭「去静音」或重新检测工具。</p>
                  )}
                  <Button
                    variant="primary"
                    data-testid="chatcut-clean"
                    disabled={clean.removeSilence && canRender === false}
                    onClick={() =>
                      op.apply('自动清理', (doc) =>
                        unwrap(api.autoClean({ projectId, cues: doc.cues, ...doc.cleanOptions })),
                      )
                    }
                  >
                    {busy === '自动清理' ? '清理中…' : '一键清理'}
                  </Button>
                </fieldset>
                <div className="cc-summary">
                  已处理口癖 {stats.fillerCount} 处 · 静音 {stats.silenceCount} 处<br />
                  时长 {formatClock(stats.sourceDurationMs)} → {formatClock(stats.outputDurationMs)}
                </div>
              </div>
            )}

            {pane === 'style' && (
              <div className="cc-fields">
                <h3>字幕样式</h3>
                <p>预览仅供参考。烧录效果以导出的画面为准。</p>
                <fieldset disabled={disabled}>
                  <label>
                    预设
                    <select
                      className="select"
                      aria-label="字幕预设"
                      value={style.preset}
                      onChange={(event) => {
                        const next = presets?.subtitlePresets.find(
                          (p) => p.id === event.target.value,
                        );
                        if (next) op.change({ subtitleStyle: { ...next.style } });
                      }}
                    >
                      {!presets?.subtitlePresets.some((p) => p.id === style.preset) && (
                        <option value={style.preset}>当前样式</option>
                      )}
                      {presets?.subtitlePresets.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    字体
                    <input
                      className="input"
                      value={style.fontFamily}
                      placeholder="系统中文字体"
                      onChange={(e) => setStyle({ fontFamily: e.target.value })}
                    />
                  </label>
                  <div className="cc-pair">
                    <Numeric
                      label="字号"
                      min={8}
                      max={240}
                      value={style.fontSize}
                      update={(fontSize) => setStyle({ fontSize })}
                    />
                    <Numeric
                      label="描边宽度"
                      min={0}
                      max={16}
                      value={style.outlineWidth}
                      update={(outlineWidth) => setStyle({ outlineWidth })}
                    />
                    <label>
                      文字颜色
                      <input
                        type="color"
                        value={style.primaryColor.slice(0, 7)}
                        onChange={(e) => setStyle({ primaryColor: e.target.value.toUpperCase() })}
                      />
                    </label>
                    <label>
                      描边颜色
                      <input
                        type="color"
                        value={style.outlineColor.slice(0, 7)}
                        onChange={(e) => setStyle({ outlineColor: e.target.value.toUpperCase() })}
                      />
                    </label>
                    <label>
                      位置
                      <select
                        className="select"
                        aria-label="字幕位置"
                        value={style.position}
                        onChange={(e) => setStyle({ position: e.target.value })}
                      >
                        <option value="bottom">底部</option>
                        <option value="middle">居中</option>
                        <option value="top">顶部</option>
                      </select>
                    </label>
                    <Numeric
                      label="垂直边距"
                      min={0}
                      max={800}
                      value={style.marginV}
                      update={(marginV) => setStyle({ marginV })}
                    />
                  </div>
                  <label className="cc-check">
                    <input
                      type="checkbox"
                      checked={style.bold}
                      onChange={(e) => setStyle({ bold: e.target.checked })}
                    />
                    文字加粗
                  </label>
                  <Button variant="primary" disabled={!op.dirty} onClick={op.saveDraft}>
                    保存字幕与样式
                  </Button>
                </fieldset>
              </div>
            )}
            {pane === 'cuts' && (
              <div className="cc-fields">
                <h3>保留区间 · {view.cutList?.length ?? 0} 段</h3>
                <p>点击区间跳转到原片入点。粗剪试播会跳过剪掉的部分，精确时长以渲染文件为准。</p>
                {(view.cutList ?? []).map((range, i) => (
                  <button
                    type="button"
                    key={i}
                    onClick={() => locate(range.startMs)}
                    className="cc-cut"
                    aria-current={time >= range.startMs && time < range.endMs ? 'true' : undefined}
                  >
                    <span>{String(i + 1).padStart(2, '0')}</span>
                    <span>
                      {formatClock(range.startMs)} → {formatClock(range.endMs)}
                    </span>
                    <strong>{((range.endMs - range.startMs) / 1000).toFixed(2)}s</strong>
                  </button>
                ))}
              </div>
            )}
            {pane === 'export' && (
              <div className="cc-fields">
                <h3>
                  成片导出 <small>MP4 · H.264 / AAC</small>
                </h3>
                {job && (
                  <div className="cc-job">
                    <div role="status">
                      {JOB_LABELS[job.status]}
                      {activeRender ? ' · ' + progress + '%' : ''}
                      {op.pollError ? '，正在重连…' : ''}
                    </div>
                    {activeRender && <progress max={100} value={progress} aria-label="渲染进度" />}
                    {activeRender && (
                      <Button
                        size="sm"
                        disabled={!!busy || job.status === 'cancelling'}
                        onClick={() => void op.cancel()}
                      >
                        取消渲染
                      </Button>
                    )}
                    {job.status === 'failed' && job.error && <p role="alert">{job.error}</p>}
                  </div>
                )}
                <DeliveryShelf
                  key={projectId}
                  projectId={projectId}
                  refreshKey={JSON.stringify([t.revision, job?.id, job?.status, op.srt?.relPath])}
                  unsaved={op.dirty || conflict}
                />
                {!renderReady && (
                  <p role="status">
                    {source.kind !== 'video'
                      ? '纯音频暂不支持 MP4 合成，可导出字幕。'
                      : canRender === false
                        ? '未检测到 FFmpeg，请重新检测工具或先导出字幕。'
                        : '还没有可渲染的有效片段。'}
                  </p>
                )}
                <fieldset disabled={disabled}>
                  <div className="cc-pair">
                    <label>
                      画面尺寸
                      <select
                        className="select"
                        aria-label="画面尺寸"
                        value={resolution}
                        onChange={(e) => {
                          const [width, height] = e.target.value.split('x').map(Number);
                          setRender({ width, height });
                        }}
                      >
                        {!RESOLUTIONS.includes(resolution) && (
                          <option value={resolution}>{resolution}</option>
                        )}
                        {RESOLUTIONS.map((x) => (
                          <option key={x} value={x}>
                            {x.replace('x', ' × ')}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      编码速度
                      <select
                        aria-label="编码速度"
                        className="select"
                        value={render.preset}
                        onChange={(e) => setRender({ preset: e.target.value })}
                      >
                        {[...new Set([...SPEEDS, render.preset])].map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label>
                    文件名
                    <input
                      className="input"
                      placeholder="chatcut"
                      value={outputName}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </label>
                  <label className="cc-check">
                    <input
                      type="checkbox"
                      disabled={!hasSrt}
                      checked={render.burnSubtitles && hasSrt}
                      onChange={(e) => setRender({ burnSubtitles: e.target.checked })}
                    />
                    烧录字幕{!hasSrt ? '（暂无可用字幕）' : ''}
                  </label>
                  <Button
                    variant="primary"
                    data-testid="chatcut-render"
                    disabled={!renderReady}
                    onClick={() => op.render(outputName)}
                  >
                    {job?.status === 'failed' ? '重试渲染' : '开始渲染'}
                  </Button>
                  <Button
                    variant="secondary"
                    data-testid="chatcut-srt"
                    disabled={!hasSrt}
                    onClick={op.exportSrt}
                  >
                    导出剪后 SRT
                  </Button>
                  <p>
                    导出前自动保存。每次生成独立文件，保留最近 20 条记录。更早的文件仍在项目的 exports 目录。
                  </p>
                </fieldset>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
