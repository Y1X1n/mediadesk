import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[MediaDesk] 渲染层异常', error, info.componentStack);
    // Stale chunk after an app restart/rebuild: the in-memory index points
    // at lazy chunks that no longer exist. Auto-reload once per 30s window
    // so a long-lived window recovers without manual refresh.
    if (/Failed to fetch dynamically imported module|Importing a module script failed/i.test(error.message)) {
      const key = 'mediadesk.chunk-reload-at';
      const last = Number(window.sessionStorage.getItem(key) ?? '0');
      if (Date.now() - last > 30000) {
        window.sessionStorage.setItem(key, String(Date.now()));
        window.location.reload();
      }
    }
  }

  override render(): ReactNode {
    if (this.state.error !== null) {
      return (
        <div className="empty-state" style={{ height: '100vh' }}>
          <div className="empty-state-icon">!</div>
          <div className="empty-state-title">界面出现异常</div>
          <div className="empty-state-desc">{this.state.error.message}</div>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              this.setState({ error: null });
              window.location.reload();
            }}
          >
            重新加载
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
