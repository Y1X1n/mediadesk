/**
 * 1:1 复刻 mdldm-maitian/src/metrics.mjs:8-13 的统一数字解析。
 * "1.2万" "578.3 萬" "6,017" "5.3K" "1.2M" → 整数
 */
export function parseMaitianNum(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  if (raw === null || raw === undefined) return null;
  const s = String(raw).replace(/,/g, '').trim();
  const m = /^(-?[\d.]+)\s*(万|萬|亿|k|m|w)?/i.exec(s);
  if (m === null || m[1] === undefined) return null;
  const n = Number.parseFloat(m[1]);
  if (!Number.isFinite(n)) return null;
  const unit = (m[2] ?? '').toLowerCase();
  const mult =
    unit === '万' || unit === '萬' || unit === 'w'
      ? 1e4
      : unit === '亿'
        ? 1e8
        : unit === 'k'
          ? 1e3
          : unit === 'm'
            ? 1e6
            : 1;
  return Math.round(n * mult);
}
