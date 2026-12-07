/**
 * 估算时间轴徽标：DeepSeek ASR 无时间戳时按字符权重估算，UI 必须显式标注，
 * 不得把估算时间当精确时间展示/剪片。
 */
export function TimingModeBadge({
  mode,
  scope = '字幕/逐字稿',
}: {
  mode: 'exact' | 'estimated' | null | undefined;
  scope?: string;
}) {
  if (mode !== 'estimated') {
    return null;
  }
  return (
    <p className="waiting-badge" data-testid="timing-mode-badge">
      估算时间，非精确（{scope}时间轴为字符权重估算，剪片请以原片为准）
    </p>
  );
}

/** 单个镜头建议的估算标记（估算时间轴下每条结构节点）。 */
export function EstimatedNodeBadge() {
  return (
    <span className="waiting-badge" data-testid="deconstruct-node-estimated">
      估算
    </span>
  );
}
