import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { Button } from './ui/Button';

export function TeleprompterModal({
  text,
  onClose,
}: {
  text: string;
  onClose: () => void;
}): ReactNode {
  const [fontSize, setFontSize] = useState(36);
  const [speed, setSpeed] = useState(5);
  const [mirror, setMirror] = useState(false);
  const [playing, setPlaying] = useState(true);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    const tick = (): void => {
      const node = bodyRef.current;
      if (node !== null && playing) {
        node.scrollTop += speed * 0.16;
      }
      frameRef.current = requestAnimationFrame(tick);
    };
    frameRef.current = requestAnimationFrame(tick);
    return () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    };
  }, [playing, speed]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.code === 'Space') {
        event.preventDefault();
        setPlaying((value) => !value);
      } else if (event.key === 'Escape') {
        onClose();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setSpeed((value) => Math.min(10, value + 1));
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        setSpeed((value) => Math.max(1, value - 1));
      } else if (event.key.toLowerCase() === 'r') {
        if (bodyRef.current !== null) bodyRef.current.scrollTop = 0;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="prompter-overlay" data-testid="teleprompter">
      <div className="prompter-toolbar">
        <span className="text-xs" style={{ color: 'var(--md-muted)' }}>
          Space 播放/暂停 · ↑↓ 速度 · R 重头 · Esc 退出
        </span>
        <div className="spacer" />
        <label className="row text-xs" style={{ color: 'var(--md-sub)' }}>
          字号
          <input
            type="range"
            min={28}
            max={72}
            value={fontSize}
            onChange={(event) => setFontSize(Number(event.target.value))}
          />
        </label>
        <label className="row text-xs" style={{ color: 'var(--md-sub)' }}>
          速度
          <input
            type="range"
            min={1}
            max={10}
            value={speed}
            onChange={(event) => setSpeed(Number(event.target.value))}
          />
        </label>
        <label className="row text-xs" style={{ color: 'var(--md-sub)' }}>
          <input
            type="checkbox"
            checked={mirror}
            onChange={(event) => setMirror(event.target.checked)}
          />
          水平镜像
        </label>
        <Button variant="secondary" size="sm" onClick={() => setPlaying((value) => !value)}>
          {playing ? '暂停' : '播放'}
        </Button>
        <Button variant="ghost" size="sm" onClick={onClose}>
          退出
        </Button>
      </div>
      <div className="prompter-crosshair" />
      <div
        ref={bodyRef}
        className={`prompter-body${mirror ? ' is-mirrored' : ''}`}
        data-testid="teleprompter-body"
        style={{ fontSize, transform: mirror ? 'scaleX(-1)' : undefined }}
      >
        {text.split(/\n{2,}/).map((paragraph, index) => (
          <p key={index}>{paragraph}</p>
        ))}
      </div>
    </div>
  );
}
