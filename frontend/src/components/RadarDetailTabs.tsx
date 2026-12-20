import { useState, type ReactNode } from 'react';

export function RadarDetailTabs({
  original, breakdown, angles, tools, anglesCount,
}: {
  original: ReactNode;
  breakdown: ReactNode;
  angles: ReactNode;
  tools: ReactNode;
  anglesCount: number;
}): ReactNode {
  const [active, setActive] = useState('breakdown');
  const views = [
    ['breakdown', '拆解', breakdown],
    ['original', '正文', original],
    ['angles', anglesCount ? '可用角度 · ' + anglesCount : '可用角度', angles],
    ['tools', '诊断与写稿', tools],
  ] as const;
  return <>
    <div className="radar-detail-tabs" role="group" aria-label="参考详情视图">
      {views.map(([key, label]) => (
        <button key={key} type="button" aria-pressed={active === key}
          aria-controls={'radar-view-' + key} onClick={() => setActive(key)}>{label}</button>
      ))}
    </div>
    <div className="radar-drawer-body">
      {views.map(([key, , node]) => (
        <div className="radar-view" key={key} id={'radar-view-' + key} hidden={active !== key}>{node}</div>
      ))}
    </div>
  </>;
}
