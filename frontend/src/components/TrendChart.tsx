import type { ReactNode } from 'react';
import type { TrendPointDto } from '../shared/types';

interface TrendChartProps {
  points: TrendPointDto[];
  height?: number;
  showAxis?: boolean;
}

const WIDTH = 640;
const PADDING_TOP = 14;
const PADDING_BOTTOM = 22;
const PADDING_LEFT = 6;
const PADDING_RIGHT = 6;

export function TrendChart({ points, height = 170, showAxis = true }: TrendChartProps): ReactNode {
  const values = points
    .map((point) => point.value)
    .filter((value): value is number => value !== null && Number.isFinite(value));
  const plotHeight = height - PADDING_TOP - PADDING_BOTTOM;
  const stepX =
    points.length <= 1 ? 0 : (WIDTH - PADDING_LEFT - PADDING_RIGHT) / (points.length - 1);
  const x = (index: number): number => PADDING_LEFT + index * stepX;

  if (values.length === 0) {
    return (
      <div className="trend-empty" style={{ height }}>
        暂无快照数据 —— 导入 CSV/Excel 或快录真实数据后显示趋势（缺失值不补 0）。
      </div>
    );
  }

  const validPoints = points.filter((p) => p.value !== null && Number.isFinite(p.value));
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const y = (value: number): number => PADDING_TOP + ((max - value) / span) * plotHeight;

  const segments: Array<Array<{ x: number; y: number }>> = [];
  let current: Array<{ x: number; y: number }> = [];
  points.forEach((point, index) => {
    if (point.value === null || !Number.isFinite(point.value)) {
      if (current.length > 0) {
        segments.push(current);
        current = [];
      }
      return;
    }
    current.push({ x: x(index), y: y(point.value) });
  });
  if (current.length > 0) {
    segments.push(current);
  }

  const labelIndexes = [0, Math.floor((points.length - 1) / 2), points.length - 1].filter(
    (value, index, list) => value >= 0 && list.indexOf(value) === index,
  );

  return (
    <svg
      className="trend-svg"
      viewBox={`0 0 ${WIDTH} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={`趋势图：${validPoints[0]?.date} 为 ${values[0]}，${validPoints.at(-1)?.date} 为 ${values.at(-1)}，最低 ${min}，最高 ${max}`}
    >
      {[0, 0.5, 1].map((ratio) => (
        <line
          key={ratio}
          x1={PADDING_LEFT}
          x2={WIDTH - PADDING_RIGHT}
          y1={PADDING_TOP + plotHeight * ratio}
          y2={PADDING_TOP + plotHeight * ratio}
          stroke="rgba(15,23,42,0.06)"
          strokeWidth="1"
        />
      ))}
      {segments.map((segment, segmentIndex) => (
        <polyline
          key={segmentIndex}
          points={segment.map((point) => `${point.x},${point.y}`).join(' ')}
          fill="none"
          stroke="var(--md-spark)"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {points.map((point, index) =>
        point.value === null ? null : (
          <circle
            key={point.date}
            cx={x(index)}
            cy={y(point.value)}
            r="2.6"
            fill="#fff"
            stroke="var(--md-spark)"
            strokeWidth="1.6"
          >
            <title>
              {point.date}：{point.value}
            </title>
          </circle>
        ),
      )}
      {showAxis
        ? labelIndexes.map((index) => {
            const point = points[index];
            return point === undefined ? null : (
              <text
                key={point.date}
                x={x(index)}
                y={height - 6}
                textAnchor={index === 0 ? 'start' : index === points.length - 1 ? 'end' : 'middle'}
                fontSize="10"
                fill="var(--md-muted)"
              >
                {point.date.slice(5)}
              </text>
            );
          })
        : null}
    </svg>
  );
}
