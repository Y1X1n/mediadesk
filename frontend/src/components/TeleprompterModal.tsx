import type { KeyboardEvent, ReactNode } from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from './ui/Button';

const speeds = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];
const atEnd = (node: HTMLDivElement) => node.scrollTop + node.clientHeight >= node.scrollHeight - 1;

function renderText(text: string): ReactNode {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, index) =>
    index % 2 ? <strong key={index}>{part.slice(2, -2)}</strong> : part,
  );
}

// Both entry points mount a new, paused rehearsal at the top of the text.
export function TeleprompterModal({
  text,
  studio = false,
  onClose,
}: {
  text: string;
  studio?: boolean;
  onClose: () => void;
}): ReactNode {
  const [fontSize, setFontSize] = useState(36);
  const [speed, setSpeed] = useState(1);
  const [mirror, setMirror] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [canExpand, setCanExpand] = useState(document.fullscreenEnabled && !document.fullscreenElement);
  const bodyRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const ownsFullscreen = useRef(false);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const trigger = document.activeElement;
    dialog.showModal();
    bodyRef.current?.focus({ preventScroll: true });
    const update = () => {
      if (!document.fullscreenElement) ownsFullscreen.current = false;
      setFullscreen(ownsFullscreen.current);
    };
    const pauseHidden = () => {
      if (document.hidden) setPlaying(false);
    };
    document.addEventListener('fullscreenchange', update);
    document.addEventListener('visibilitychange', pauseHidden);
    return () => {
      document.removeEventListener('fullscreenchange', update);
      document.removeEventListener('visibilitychange', pauseHidden);
      if (ownsFullscreen.current && document.fullscreenElement === document.documentElement)
        void document.exitFullscreen().catch(() => {});
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    if (!playing) return;
    let frame: number;
    let previous = performance.now();
    let fractions = 0;
    const tick = (time: number): void => {
      const node = bodyRef.current;
      if (!node) return;
      fractions += Math.min(64, Math.max(0, time - previous)) * speed * 0.048;
      previous = time;
      const whole = Math.floor(fractions);
      if (whole > 0) {
        node.scrollTop += whole;
        fractions -= whole;
      }
      if (atEnd(node)) {
        setEnded(true);
        setPlaying(false);
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, speed]);

  const rewind = () => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    setPlaying(false);
    setEnded(false);
  };
  const toggle = () => {
    const node = bodyRef.current;
    if (!node) return;
    if (!playing && atEnd(node)) rewind();
    setPlaying(!playing);
  };
  const toggleScreen = async () => {
    try {
      if (ownsFullscreen.current && document.fullscreenElement === document.documentElement) {
        await document.exitFullscreen();
      } else if (!document.fullscreenElement) {
        ownsFullscreen.current = true;
        await document.documentElement.requestFullscreen();
      }
    } catch {
      ownsFullscreen.current = false;
      setCanExpand(false); // Some webviews expose but deny the fullscreen API.
    }
  };
  const keyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.nativeEvent.isComposing || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.target instanceof HTMLSelectElement || event.target instanceof HTMLInputElement) return;
    if (event.code === 'Space' && !(event.target instanceof HTMLButtonElement)) {
      event.preventDefault();
      if (!event.repeat) toggle();
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const delta = event.key === 'ArrowUp' ? 1 : -1;
      setSpeed((rate) => speeds[speeds.indexOf(rate) + delta] ?? rate);
    } else if (event.key.toLowerCase() === 'r') {
      event.preventDefault();
      rewind();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-label={studio ? '提词器预览' : '全屏提词器'}
      className="prompter-overlay"
      data-testid={studio ? 'prompter-overlay' : 'teleprompter'}
      onKeyDown={keyDown}
      onCancel={(event) => {
        event.preventDefault();
        if (fullscreen) void toggleScreen();
        else onClose();
      }}
    >
      <div className="prompter-toolbar">
        <Button variant="primary" size="sm" onClick={toggle} data-testid="prompt-play">
          {playing ? '暂停' : ended ? '重播' : '播放'}
        </Button>
        <Button variant="ghost" size="sm" aria-label="回到开头" onClick={rewind}>从头</Button>
        <label className="row text-xs">
          速度
          <select
            aria-label="滚动速度"
            className="select"
            style={{ width: 82 }}
            value={speed}
            onChange={(event) => setSpeed(Number(event.target.value))}
          >
            {speeds.map((rate) => <option key={rate} value={rate}>{rate}×</option>)}
          </select>
        </label>
        <Button
          size="sm"
          aria-pressed={mirror}
          variant={mirror ? 'primary' : 'secondary'}
          onClick={() => setMirror((value) => !value)}
        >
          镜像
        </Button>
        <label className="row text-xs">
          字号 {fontSize}
          <input
            aria-label="字号"
            type="range"
            min={20}
            max={72}
            step={2}
            value={fontSize}
            style={{ width: 80 }}
            onChange={(event) => setFontSize(Number(event.target.value))}
          />
        </label>
        {canExpand && (
          <Button variant="ghost" size="sm" onClick={() => void toggleScreen()}>
            {fullscreen ? '退出全屏' : '进入全屏'}
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={onClose}>退出提词器</Button>
        <span className="text-xs" style={{ color: 'var(--md-muted)' }}>
          空格 播放/暂停 · ↑↓ 调速 · R 重头 · Esc 退出
        </span>
      </div>
      <div style={{ flex: 1, minHeight: 0, position: 'relative', display: 'flex' }}>
        <div
          className="prompter-crosshair"
          aria-hidden="true"
          style={{
            position: 'absolute',
            top: '40%',
            background: 'linear-gradient(90deg, var(--md-spark) 5%, transparent 5% 95%, var(--md-spark) 95%)',
          }}
        />
        <div
          ref={bodyRef}
          tabIndex={0}
          role="region"
          aria-label="提词正文"
          className="prompter-body"
          data-testid="teleprompter-body"
          onScroll={(event) => {
            if (ended && !atEnd(event.currentTarget)) setEnded(false);
          }}
          style={{ fontSize, minWidth: 0, paddingBlock: 0, transform: mirror ? 'scaleX(-1)' : undefined }}
        >
          {/* The first and last lines must cross the guide even in a one-line take. */}
          <div aria-hidden="true" style={{ height: '40%' }} />
          {text.trim().split(/(?:\r?\n){2,}/).map((paragraph, index) => (
            <p key={index}>{renderText(paragraph)}</p>
          ))}
          <div aria-hidden="true" style={{ height: '60%' }} />
        </div>
      </div>
    </dialog>
  );
}
