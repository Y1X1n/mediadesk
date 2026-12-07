/**
 * 看板空态：账号列表为空时直接引导创建首个账号（不再依赖终端命令）。
 * 渲染层测试用（renderToStaticMarkup），App.tsx 复用同一按钮。
 */
export function CreateFirstAccountButton({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      className="primary-button"
      data-testid="create-first-account"
      onClick={onOpen}
    >
      立即创建账号
    </button>
  );
}

export function EmptyAccountsState({ onOpen }: { onOpen: () => void }) {
  return (
    <div className="empty-state" data-testid="empty-accounts">
      <h2>尚未初始化账号</h2>
      <p>可直接在桌面创建首个账号，或在终端运行以下命令后刷新：</p>
      <CreateFirstAccountButton onOpen={onOpen} />
      <code className="command-hint">mdesk account init --id &lt;id&gt; --mode 1 --root &lt;当前根&gt;</code>
    </div>
  );
}
