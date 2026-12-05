import type { AgentInfoDto } from '../../../shared/ipc';

export function AgentPanel({ info }: { info: AgentInfoDto | null }) {
  if (info === null) {
    return <section className="agent-panel" data-testid="agent-loading" aria-label="Agent 面板"><p>Agent 状态加载中</p></section>;
  }
  if (info.status === 'unconfigured') {
    return (
      <section className="agent-panel" data-testid="agent-placeholder" aria-label="Agent 面板">
        <h3>Agent（Sprint 2）</h3>
        <p>Agent 未接入（Sprint 2）</p>
        <p className="muted">配置 providers.json 后可查看模型/通道/预算；不会伪造回复。</p>
        <textarea disabled aria-label="Agent 输入（未接入）" placeholder="Agent 未接入，Sprint 2 接入" />
        <button type="button" className="secondary-button" disabled>Sprint 2 接入</button>
      </section>
    );
  }
  return (
    <section className="agent-panel" data-testid="agent-panel" aria-label="Agent 面板">
      <div className="panel-heading"><h3>Agent</h3><span className="panel-hint">{info.session === 'idle' ? '空闲' : '运行中'}</span></div>
      {info.status === 'error' && info.error !== null && (
        <p className="form-error" data-testid="agent-error">{info.error.code}：{info.error.message}</p>
      )}
      <dl className="agent-meta">
        <div><dt>模型</dt><dd data-testid="agent-model">{info.model ?? '未映射'}</dd></div>
        <div><dt>通道</dt><dd data-testid="agent-channel">{info.channel ?? '未配置'}</dd></div>
        <div><dt>预算</dt><dd data-testid="agent-budget">{info.budget.limitCny === null ? '未配置' : `${info.budget.spentCny ?? 0} / ${info.budget.limitCny} CNY`}</dd></div>
      </dl>
      <div className="agent-tools" data-testid="agent-tools">
        {info.tools.length === 0 ? <span className="muted">暂无工具调用</span> : info.tools.map((tool) => (
          <span className="tool-chip" key={tool.name}>{tool.name} · {tool.calls}</span>
        ))}
      </div>
      <p className="muted">只显示真实配置与任务摘要，不伪造模型回复。</p>
    </section>
  );
}
