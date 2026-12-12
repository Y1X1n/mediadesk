import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { TrendPointDto } from '../shared/types';

interface TrendChartProps {
  points: TrendPointDto[];
  height?: number;
  showAxis?: boolean;
}

const DAY = 86_400_000;
const count = new Intl.NumberFormat('zh-CN');

function valueTicks(min: number, max: number): number[] {
  // Followers and new followers are counts. Avoid inventing fractional people on flat series.
  if (min === max) return min === 0 ? [0, 1, 2] : [min - 1, min, min + 1];
  const raw = Math.max(1, (max - min) / 4);
  const scale = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 5, 10].find((n) => n * scale >= raw) ?? 10) * scale;
  const start = Math.floor(min / step);
  const end = Math.ceil(max / step);
  return Array.from({ length: end - start + 1 }, (_, i) => (start + i) * step);
}

export function TrendChart({ points, height = 170, showAxis = true }: TrendChartProps): ReactNode {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<string | null>(null);
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Both time windows and "latest N records" use calendar spacing, including unreported days.
  const days = points
    .map((p) => ({ ...p, day: Date.parse(p.date + 'T00:00:00Z') / DAY }))
    .filter((p) => Number.isFinite(p.day))
    .sort((a, b) => a.day - b.day);
  const valid = days.filter((p): p is typeof p & { value: number } =>
    p.value !== null && Number.isFinite(p.value));
  if (valid.length === 0 || !width) {
    return (
      <div ref={frame} className="trend-empty" style={{ height }}>
        {valid.length === 0 ? '暂无快照数据，导入或补录后显示趋势。缺失值不会按 0 计算。' : null}
      </div>
    );
  }

  const min = Math.min(...valid.map((p) => p.value));
  const max = Math.max(...valid.map((p) => p.value));
  const ticks = valueTicks(min, max);
  const first = days[0]!.day;
  const last = days[days.length - 1]!.day;
  const span = last - first;
  const longRange = span >= 365;
  const edge = longRange ? 40 : 23;
  const left = showAxis ? Math.max(edge, ...ticks.map((v) => count.format(v).length * 8 + 12)) : 6;
  const plotWidth = Math.max(1, width - left - (showAxis ? edge : 6));
  const plotHeight = height - (showAxis ? 46 : 28);
  const x = (day: number) => left + plotWidth * (span ? (day - first) / span : 0.5);
  const y = (value: number) =>
    16 + plotHeight * (ticks.at(-1)! - value) / (ticks.at(-1)! - ticks[0]!);
  const intervals = Math.min(span, 7, Math.max(1, Math.floor(plotWidth / (longRange ? 125 : 86))));
  const dates = Array.from({ length: intervals + 1 }, (_, i) =>
    first + Math.round(i * span / (intervals || 1)));

  const segments: string[][] = [];
  valid.forEach((point, i) => {
    if (!i || point.day - valid[i - 1]!.day !== 1) segments.push([]);
    segments.at(-1)!.push(`${x(point.day)},${y(point.value)}`);
  });
  const index = valid.findIndex((p) => p.date === active);
  const highlighted = valid[index];
  const start = valid[0]!;
  const end = valid.at(-1)!;
  const emptyWidth = x(start.day) - left;

  return (
    <div ref={frame} style={{ position: 'relative', minWidth: 0 }}>
      {/* Physical CSS pixels keep text and point markers undistorted in resizable panels. */}
      <svg
        className="trend-svg"
        width="100%"
        style={{ height }}
        role="img"
        tabIndex={0}
        aria-label={`趋势图：${start.date} 为 ${start.value}，${end.date} 为 ${end.value}，最低 ${min}，最高 ${max}。左右方向键逐条查看。`}
        onPointerMove={(event) => {
          const pos = event.clientX - event.currentTarget.getBoundingClientRect().left;
          const nearest = valid.reduce((a, b) =>
            Math.abs(pos - x(a.day)) <= Math.abs(pos - x(b.day)) ? a : b);
          setActive(Math.abs(pos - x(nearest.day)) <= 30 ? nearest.date : null);
        }}
        onPointerLeave={() => setActive(null)}
        onFocus={() => setActive(end.date)}
        onBlur={() => setActive(null)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') { setActive(null); return; }
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          const current = index < 0 ? valid.length - 1 : index;
          const next = current + (event.key === 'ArrowLeft' ? -1 : 1);
          setActive(valid[Math.max(0, Math.min(valid.length - 1, next))]!.date);
        }}
      >
        {ticks.map((value) => (
          <g key={value}>
            <line x1={left} x2={left + plotWidth} y1={y(value)} y2={y(value)}
              stroke="var(--md-line)" strokeDasharray={value === ticks[0] ? undefined : '4 4'} />
            {showAxis && <text x={left - 10} y={y(value) + 4} textAnchor="end"
              fontSize="12" fill="var(--md-sub)">{count.format(value)}</text>}
          </g>
        ))}
        {showAxis && emptyWidth > 100 && (
          <text x={left + emptyWidth / 2} y={16 + plotHeight * 0.4} textAnchor="middle"
            fontSize="12" fill="var(--md-muted)">暂无记录</text>
        )}
        {segments.map((segment, i) => segment.length > 1 && (
          <polyline key={i} points={segment.join(' ')} fill="none" stroke="var(--md-spark)"
            strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        ))}
        {highlighted && <line x1={x(highlighted.day)} x2={x(highlighted.day)} y1={16}
          y2={16 + plotHeight} stroke="var(--md-spark)" strokeDasharray="3 3" />}
        {valid.map((point) => (
          <circle key={point.date} cx={x(point.day)} cy={y(point.value)}
            r={point === highlighted ? 4.5 : 3}
            fill={point === highlighted ? 'var(--md-spark)' : 'var(--md-surface)'}
            stroke="var(--md-spark)" strokeWidth="1.7">
            <title>{point.date}：{point.value}</title>
          </circle>
        ))}
        {showAxis && dates.map((day) => (
          <text key={day} x={x(day)} y={height - 6} textAnchor="middle"
            fontSize="12" fill="var(--md-sub)">
            {new Date(day * DAY).toISOString().slice(longRange ? 0 : 5, 10)}
          </text>
        ))}
      </svg>
      {highlighted && (
        <span role="status" style={{
          position: 'absolute', pointerEvents: 'none', width: 'max-content', maxWidth: '100%',
          left: `clamp(0px, calc(${x(highlighted.day)}px - 85px), max(0px, 100% - 180px))`,
          top: y(highlighted.value) > 48 ? y(highlighted.value) - 40 : y(highlighted.value) + 12,
          fontSize: 13, color: 'var(--md-ink)', background: 'var(--md-surface)',
          border: '1px solid var(--md-line)', borderRadius: 8, padding: '5px 10px',
        }}>
          {highlighted.date} · <strong>{count.format(highlighted.value)}</strong>
        </span>
      )}
    </div>
  );
}
