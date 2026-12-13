import type { ReactNode } from 'react';
import type { FrameworkSlotDto } from '../shared/types';
import { Icon } from './Icons';

export const ROLE_LABELS: Record<FrameworkSlotDto['roleTag'], string> = {
  hook: '钩子',
  pain: '痛点',
  proof: '证据',
  method: '方法',
  turn: '转折',
  cta: '行动收口',
};

export function ScriptRhythm({ slots }: { slots: FrameworkSlotDto[] }): ReactNode {
  return (
    <details className="script-rhythm">
      <summary>
        <span>{slots.length} 段结构</span>
        <span className="framework-structure" aria-hidden="true">
          {slots.map((slot) => (
            <span
              key={slot.stepNo}
              className="framework-structure-seg"
              data-role={slot.roleTag}
              style={{ flexGrow: slot.pct }}
              title={`${slot.name} · ${slot.pct}%`}
            />
          ))}
        </span>
        <Icon name="chevron-down" size={15} />
      </summary>
      <ol className="framework-slot-list">
        {slots.map((slot) => (
          <li key={slot.stepNo}>
            <span data-role={slot.roleTag} aria-hidden="true" />
            <span>
              {slot.stepNo}. {slot.name}
            </span>
            <span>{ROLE_LABELS[slot.roleTag]}</span>
            <span className="tabular-nums">{slot.pct}%</span>
          </li>
        ))}
      </ol>
    </details>
  );
}
