import type { ReactNode } from 'react';

interface SparklineProps {
  values: Array<number | null>;
  width?: number;
  height?: number;
  title?: string;
}

export function Sparkline({ values, width = 76, height = 24, title }: SparklineProps): ReactNode {
  const nums = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (nums.length < 2) return null;
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const span = max - min || 1;
  const stepX = (width - 4) / (nums.length - 1);
  const pts = nums.map((v, i) => {
    const x = 2 + i * stepX;
    const y = height - 3 - ((v - min) / span) * (height - 6);
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10] as const;
  });
  const last = pts[pts.length - 1];
  return (
    <svg
      className="sparkline"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={title ?? '趋势'}
    >
      <polyline
        points={pts.map(([x, y]) => `${x},${y}`).join(' ')}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={last[0]} cy={last[1]} r="2" fill="currentColor" />
    </svg>
  );
}
