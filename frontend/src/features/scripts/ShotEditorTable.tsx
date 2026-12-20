import type { ReactNode } from 'react';
import type { PlaybookScriptAuditDto, PlaybookShotDto, ShotStage } from '../../shared/types';
import { Button } from '../../components/ui/Button';

const STAGES: ReadonlyArray<{ id: ShotStage; label: string }> = [
  { id: 'hook', label: '钩子 (Hook)' },
  { id: 'problem', label: '问题 / 期待' },
  { id: 'demo', label: '产品展示' },
  { id: 'proof', label: '价值证明' },
  { id: 'scene', label: '场景联想' },
  { id: 'cta', label: '行动引导' },
];

interface Props {
  shots: PlaybookShotDto[];
  audit: PlaybookScriptAuditDto;
  language: 'zh' | 'en' | 'es';
  onChange: (next: PlaybookShotDto[]) => void;
}

export function ShotEditorTable({ shots, audit, language, onChange }: Props): ReactNode {
  const updateShot = <K extends keyof PlaybookShotDto>(idx: number, key: K, val: PlaybookShotDto[K]): void => {
    onChange(shots.map((sh, i) => (i === idx ? { ...sh, [key]: val } : sh)));
  };

  const addShot = (): void => {
    onChange([
      ...shots,
      {
        index: shots.length + 1,
        stage: shots.length === 0 ? 'hook' : 'demo',
        durationSec: shots.length === 0 ? 3 : 4,
        visual: '',
        spoken: '',
        subtitle: '',
        audio: '',
        proofNote: '',
        actionSec: 0.6,
        factKeys: [],
      },
    ]);
  };

  const removeShot = (idx: number): void => {
    onChange(shots.filter((_, i) => i !== idx).map((sh, i) => ({ ...sh, index: i + 1 })));
  };

  return (
    <div className="sc-editor-stack">
      <div className="sc-shots-head">
        <h3 className="pb-sub-title" style={{ margin: 0 }}>
          逐镜分镜与口播编辑（共 {shots.length} 镜）
        </h3>
        <Button size="sm" variant="secondary" data-testid="script-add-shot" onClick={addShot}>
          ＋ 新增镜头
        </Button>
      </div>

      <div className="sc-shot-list">
        {shots.map((sh, idx) => {
          const row = audit.rows[idx];
          const hasInfo = (row?.warnings?.length ?? 0) > 0;
          return (
            <div key={idx} className="sc-shot-card" data-testid={`shot-card-${idx + 1}`}>
              <div className="sc-shot-bar">
                <span className="pb-code tabular-nums">
                  #{idx + 1}
                  {row ? ` · ${row.startSec}s–${row.endSec}s` : ''}
                </span>
                <select
                  aria-label={`第${idx + 1}镜阶段`}
                  value={sh.stage}
                  onChange={(e) => updateShot(idx, 'stage', e.target.value as ShotStage)}
                >
                  {STAGES.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.label}
                    </option>
                  ))}
                </select>
                <label className="sc-inline-num">
                  <span>时长(s)</span>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    max="60"
                    value={sh.durationSec}
                    onChange={(e) => updateShot(idx, 'durationSec', Number(e.target.value) || 0)}
                  />
                </label>
                <label className="sc-inline-num">
                  <span>动作预留(s)</span>
                  <input
                    type="number"
                    step="0.2"
                    min="0"
                    max="30"
                    value={sh.actionSec}
                    onChange={(e) => updateShot(idx, 'actionSec', Number(e.target.value) || 0)}
                  />
                </label>
                {row && (
                  <span className="pb-badge tabular-nums tone-muted">
                    参考朗读约 {row.estimatedSpokenSec}s · 余 {row.remainingVisualSec}s（仅提示）
                  </span>
                )}
                <button
                  type="button"
                  className="pb-link-btn"
                  style={{ marginLeft: 'auto' }}
                  onClick={() => removeShot(idx)}
                >
                  删镜
                </button>
              </div>

              <div className="sc-shot-grid">
                <label>
                  <span>景别与画面动作</span>
                  <textarea
                    rows={2}
                    value={sh.visual}
                    placeholder="亲眼看到什么动作、商品细节或对比"
                    onChange={(e) => updateShot(idx, 'visual', e.target.value)}
                  />
                </label>
                <label>
                  <span>自然口播（{language === 'zh' ? '中文口语' : language.toUpperCase()}）</span>
                  <textarea
                    rows={2}
                    value={sh.spoken}
                    placeholder="自然口播台词（留空则必须在视觉证明写明纯画面任务）"
                    onChange={(e) => updateShot(idx, 'spoken', e.target.value)}
                  />
                </label>
                <label>
                  <span>屏幕花字 / 事实提示</span>
                  <input
                    value={sh.subtitle}
                    placeholder="如：直径 40cm｜气泵不包含"
                    onChange={(e) => updateShot(idx, 'subtitle', e.target.value)}
                  />
                </label>
                <label>
                  <span>视觉价值证明 / 剩余时间任务</span>
                  <input
                    value={sh.proofNote}
                    placeholder="该镜头凭什么让人信服（实测/特写/松手静止）"
                    onChange={(e) => updateShot(idx, 'proofNote', e.target.value)}
                  />
                </label>
              </div>
              {hasInfo && (
                <div className="v21-info-text">
                  {row.warnings.map((w) => (
                    <span key={w} style={{ marginRight: 10 }}>· {w}</span>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <section className="sc-budget-box" data-testid="script-duration-audit">
        <div className="pb-section-head" style={{ marginBottom: 10 }}>
          <div>
            <h3 className="pb-sub-title" style={{ margin: 0 }}>
              逐镜参考朗读秒数（仅提示，不限字数、不阻断保存）
            </h3>
            <p className="pb-hint">
              总时长 {audit.totalDurationSec}s · 参考朗读约 {audit.totalSpokenSec}s · 剩余动作/观察空间{' '}
              {audit.totalRemainingSec}s（按 {audit.targetPace} {language === 'zh' ? '字/分' : '词/分'} 估算，仅作温和提示）
            </p>
          </div>
          <span className={`pb-badge tone-${audit.passed ? 'ok' : 'err'}`}>
            {audit.passed ? '通过时长与密度校验 · 五道底线门禁通过' : `${audit.issues.length} 项底线待修订`}
          </span>
        </div>

        <div className="pb-table-wrap">
          <table className="pb-table">
            <thead>
              <tr>
                <th>镜头</th>
                <th>时段</th>
                <th>镜头时长</th>
                <th>口播量</th>
                <th>参考朗读（仅提示）</th>
                <th>剩余画面（参考）</th>
                <th>剩余时间视觉任务</th>
              </tr>
            </thead>
            <tbody>
              {audit.rows.map((r) => (
                <tr key={r.index}>
                  <td className="pb-td-code tabular-nums">
                    #{r.index} · {r.stage}
                  </td>
                  <td className="tabular-nums">
                    {r.startSec}–{r.endSec}s
                  </td>
                  <td className="tabular-nums">{r.durationSec}s</td>
                  <td className="tabular-nums">
                    {r.spokenUnits}
                    {r.unitLabel}
                  </td>
                  <td className="tabular-nums v21-info-text">约 {r.estimatedSpokenSec}s</td>
                  <td className="tabular-nums v21-info-text">
                    {r.remainingVisualSec}s
                  </td>
                  <td>{r.remainingTask}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
