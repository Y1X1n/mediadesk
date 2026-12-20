import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import type { PageKey } from '../state/AppContext';
import type { WorkflowDefinitionDto, WorkflowNodeDto } from '../shared/types';
import { useApp } from '../state/AppContext';
import { unwrap } from '../lib/api';
import '../styles/workflow-rail.css';

const KIND_LABEL: Record<WorkflowNodeDto['kind'], string> = {
  action: '操作',
  ai: 'AI',
  gate: '门禁',
};

// WorkflowRail presents the content pipeline as a functional step rail read
// from the same machine-readable definition AI consumers use (workflow.get).
// Each node is a control that jumps to its page; explanation lives in the
// node's data (note/gates), surfaced on demand, never as a prose wall.
export function WorkflowRail(): ReactNode {
  const { setPage } = useApp();
  const [def, setDef] = useState<WorkflowDefinitionDto | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void unwrap(window.mediadesk.workflow.get())
      .then((d) => {
        if (live) setDef(d);
      })
      .catch(() => {
        if (live) setDef(null);
      });
    return () => {
      live = false;
    };
  }, []);

  if (def === null || def.nodes.length === 0) return null;
  const active = def.nodes.find((n) => n.id === open) ?? null;

  return (
    <section className="workflow-rail" data-testid="workflow-rail" aria-label={def.title}>
      <div className="workflow-rail-track">
        {def.nodes.map((node, i) => (
          <button
            key={node.id}
            type="button"
            className={`workflow-rail-node kind-${node.kind}${open === node.id ? ' is-open' : ''}`}
            data-testid={`workflow-node-${node.id}`}
            onClick={() => setOpen(open === node.id ? null : node.id)}
            title={node.note}
          >
            <span className="workflow-rail-index" aria-hidden>{i + 1}</span>
            <span className="workflow-rail-label">{node.label}</span>
            <span className={`workflow-rail-kind kind-${node.kind}`}>{KIND_LABEL[node.kind]}</span>
          </button>
        ))}
      </div>
      {active && (
        <div className="workflow-rail-detail" data-testid="workflow-rail-detail">
          <strong>{active.label}</strong>
          <code className="workflow-rail-rpc">{active.rpc}</code>
          <button
            type="button"
            className="workflow-rail-go"
            data-testid="workflow-rail-go"
            onClick={() => setPage(active.page as PageKey)}
          >
            前往该步 →
          </button>
          {active.gates.length > 0 && (
            <ul className="workflow-rail-gates">
              {active.gates.map((g) => (
                <li key={g}>{g}</li>
              ))}
            </ul>
          )}
          <span className="workflow-rail-note">{active.note}</span>
        </div>
      )}
    </section>
  );
}