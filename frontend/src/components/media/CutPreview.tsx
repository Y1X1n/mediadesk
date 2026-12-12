import { useEffect, useRef, useState } from 'react';
import type { EditTimelineDto, MediaAssetDto, TimelineViewDto } from '../../shared/types';
import { formatClock, mediaFileUrl } from './useTimeline';

interface Props {
  asset: MediaAssetDto;
  timeline: EditTimelineDto;
  view: TimelineViewDto;
  seek: { ms: number; token: number; source?: boolean } | null;
  onTime: (ms: number) => void;
  showStyle: boolean;
}

export function CutPreview({ asset, timeline, view, seek, onTime, showStyle }: Props) {
  const ref = useRef<HTMLVideoElement | null>(null);
  const [playhead, setPlayhead] = useState(0);
  const [rough, setRough] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [broken, setBroken] = useState(false);
  const [speed, setSpeed] = useState(1);
  const cuts = view.cutList ?? [];
  const srcTotal = timeline.sourceDurationMs || timeline.stats.sourceDurationMs || duration;
  const outTotal = timeline.stats.outputDurationMs;
  const hasCuts = cuts.length > 0;
  const cutMode = rough && hasCuts;
  const kept = cuts.findIndex((c) => c.startMs <= playhead && playhead < c.endMs);
  const position = cuts.reduce(
    (sum, c) => sum + Math.max(0, Math.min(playhead, c.endMs) - c.startMs),
    0,
  );
  const active = timeline.cues.find((c) => c.startMs <= playhead && c.endMs > playhead);
  const style = timeline.subtitleStyle;
  const text = showStyle
    ? active?.text || timeline.cues.find((c) => c.enabled)?.text || '字幕样式预览'
    : active && (!cutMode || (active.enabled && kept >= 0))
      ? active.text
      : '';
  const jump = (value: number) => {
    const ms = Math.max(0, Math.min(srcTotal || duration, value));
    if (ref.current && Number.isFinite(ms)) ref.current.currentTime = ms / 1000;
    setPlayhead(ms);
    onTime(ms);
  };
  useEffect(() => {
    if (seek) {
      if (seek.source) setRough(false);
      jump(seek.ms);
    }
  }, [seek]);
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last = -1;
    const tick = () => {
      const node = ref.current;
      if (!node || node.paused) return;
      let time = node.currentTime * 1000;
      if (cutMode && !node.seeking) {
        const next = cuts.find((c) => c.endMs > time);
        if (!next) {
          node.pause();
          jump(cuts.at(-1)?.endMs || srcTotal);
          return;
        }
        if (time + 0.5 < next.startMs) {
          time = next.startMs;
          node.currentTime = time / 1000;
        }
      }
      if (last < 0 || Math.abs(time - last) >= 40) {
        last = time;
        setPlayhead(time);
        onTime(time);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, cutMode, view.cutList, onTime, srcTotal]);

  const toggle = () => {
    const node = ref.current;
    if (!node) return;
    if (!node.paused) {
      node.pause();
      return;
    }
    if (cutMode && playhead >= (cuts.at(-1)?.endMs ?? srcTotal) - 1) jump(cuts[0]?.startMs ?? 0);
    void node.play().catch(() => {
      if (node.error) setBroken(true);
    });
  };
  const previous = cuts
    .slice()
    .reverse()
    .find((c) => c.startMs < playhead - 5);
  const next = cuts.find((c) => c.startMs > playhead + 5);
  return (
    <section
      className="cc-monitor"
      aria-label="素材监看与时间线"
      aria-description="空格播放或暂停，方向键按 0.1 秒移动，按住 Shift 则按 1 秒移动。"
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || event.nativeEvent.isComposing) return;
        if (event.code === 'Space') {
          event.preventDefault();
          toggle();
        }
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          jump(playhead + (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 1000 : 100));
        }
      }}
      tabIndex={0}
      aria-keyshortcuts="Space ArrowLeft ArrowRight"
    >
      <div className="cc-monitor-head">
        <div className="cc-mode" aria-label="预览模式" role="group">
          <button type="button" aria-pressed={!cutMode} onClick={() => setRough(false)}>
            原片
          </button>
          <button
            type="button"
            data-testid="chatcut-preview-cut"
            aria-pressed={cutMode}
            disabled={!hasCuts}
            onClick={() => {
              setRough(true);
              if (kept < 0) jump((next ?? cuts[0])?.startMs ?? 0);
            }}
          >
            粗剪试播
          </button>
        </div>
        <span className="cc-clock">
          {formatClock(cutMode ? position : playhead)}{' '}
          <small>/ {formatClock(cutMode ? outTotal : srcTotal)}</small>
        </span>
      </div>
      <div className={'cc-stage' + (asset.kind === 'audio' ? ' cc-audio' : '')}>
        {asset.kind === 'audio' && <span className="cc-audio-label">音频素材</span>}
        <video
          ref={ref}
          preload="metadata"
          playsInline
          controls
          aria-label={'预览：' + asset.filename}
          src={mediaFileUrl(timeline.projectId, asset.relPath)}
          onLoadedMetadata={(event) => {
            setDuration(Math.round(event.currentTarget.duration * 1000));
            setBroken(false);
          }}
          onPlay={(event) => {
            if (
              cutMode &&
              event.currentTarget.currentTime * 1000 >= (cuts.at(-1)?.endMs ?? srcTotal) - 1
            )
              jump(cuts[0]?.startMs ?? 0);
            setPlaying(true);
          }}
          onPause={() => setPlaying(false)}
          onSeeked={(event) => {
            const ms = event.currentTarget.currentTime * 1000;
            setPlayhead(ms);
            onTime(ms);
          }}
          onTimeUpdate={(event) => {
            if (event.currentTarget.paused) {
              const ms = event.currentTarget.currentTime * 1000;
              setPlayhead(ms);
              onTime(ms);
            }
          }}
          onError={() => setBroken(true)}
        />
        {broken ? (
          <div className="cc-video-error" role="status">
            当前格式无法预览。请检查源文件，或改用 H.264 / AAC 格式。
          </div>
        ) : text ? (
          <div
            className={'cc-caption pos-' + style.position}
            style={
              {
                fontSize: 'clamp(12px,' + style.fontSize / 10.8 + 'cqh,42px)',
                fontFamily: style.fontFamily || undefined,
                fontWeight: style.bold ? 700 : 500,
                color: style.primaryColor,
                WebkitTextStroke: style.outlineWidth / 10.8 + 'cqh ' + style.outlineColor,
                textShadow: style.shadow ? '0 1px ' + style.shadow + 'px rgba(0,0,0,.8)' : 'none',
                '--cc-margin': Math.min(40, style.marginV / 10.8) + '%',
              } as React.CSSProperties
            }
          >
            {text}
          </div>
        ) : null}
      </div>
      <div className="cc-transport">
        <button
          type="button"
          aria-label="上一个保留区间"
          disabled={!previous}
          onClick={() => jump(previous?.startMs ?? 0)}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
            <path d="M2 2h2v12H2zM14 2 5 8l9 6z" />
          </svg>
        </button>
        <button
          type="button"
          className="cc-play"
          onClick={toggle}
          disabled={broken}
          aria-label={playing ? '暂停' : '播放'}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
            <path d={playing ? 'M3 2h4v12H3zM9 2h4v12H9z' : 'M4 1v14l11-7z'} />
          </svg>
        </button>
        <button
          type="button"
          aria-label="下一个保留区间"
          disabled={!next}
          onClick={() => jump(next?.startMs ?? 0)}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
            <path d="M12 2h2v12h-2zM2 2l9 6-9 6z" />
          </svg>
        </button>
        <select
          aria-label="预览倍速"
          value={speed}
          onChange={(event) => {
            const rate = Number(event.target.value);
            setSpeed(rate);
            if (ref.current) ref.current.playbackRate = rate;
          }}
        >
          {[0.5, 0.75, 1, 1.25, 1.5, 2].map((x) => (
            <option key={x} value={x}>
              {x}×
            </option>
          ))}
        </select>
        <span title="聚焦监看区：空格播放或暂停 · 方向键移动 0.1 秒 · Shift + 方向键移动 1 秒">
          {cutMode ? '自动跳过剪除段' : '按原片时间定位'}
        </span>
      </div>
      <div className="cc-ruler">
        <div className="cc-scale">
          <span>00:00</span>
          <span>{formatClock(srcTotal / 2).split('.')[0]}</span>
          <span>{formatClock(srcTotal)}</span>
        </div>
        <div className="cc-track">
          {cuts.map((range, index) => (
            <i
              key={index}
              className={index === kept ? 'hl' : ''}
              style={{
                left: (range.startMs / Math.max(srcTotal, 1)) * 100 + '%',
                width: ((range.endMs - range.startMs) / Math.max(srcTotal, 1)) * 100 + '%',
              }}
            />
          ))}
          <b
            style={{
              left: Math.min(100, Math.max(0, (playhead / Math.max(srcTotal, 1)) * 100)) + '%',
            }}
          />
          <input
            type="range"
            data-testid="chatcut-seek"
            aria-label="定位原片时间"
            aria-valuetext={formatClock(playhead)}
            disabled={!srcTotal}
            min={0}
            step={1}
            max={srcTotal || 1}
            value={Math.round(playhead)}
            onChange={(e) => jump(Number(e.target.value))}
            onKeyDown={(e) => {
              if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
              e.preventDefault();
              jump(
                playhead +
                  (e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 1) *
                    (e.shiftKey ? 1000 : 100),
              );
            }}
          />
        </div>
        <div className="cc-legend">
          <span>保留 {cuts.length} 段</span>
          <span>剪掉 {(timeline.stats.removedMs / 1000).toFixed(2)} 秒</span>
          <strong>成片 {formatClock(outTotal)}</strong>
        </div>
      </div>
    </section>
  );
}
