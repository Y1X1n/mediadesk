import { routeDescription, routeEyebrow, routeTitle, type ShellRoute } from './routes';

interface PageHeaderProps {
  route: ShellRoute;
  /** 可选账号上下文（例如当前选中账号名）。 */
  context?: string;
}

function todayLabel(): string {
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'long',
  }).format(new Date());
}

/** 页头：日期 + 眉标 + 标题 + 描述（自有文案）。 */
export function PageHeader({ route, context }: PageHeaderProps) {
  return (
    <div className="shell-page-header" data-testid="page-header">
      <div className="shell-page-meta">
        <span className="shell-page-date" data-testid="page-date">
          {todayLabel()}
        </span>
        <span className="shell-page-eyebrow" data-testid="page-eyebrow">
          {routeEyebrow(route)}
        </span>
        {context !== undefined && (
          <span className="shell-page-context" data-testid="page-context">
            {context}
          </span>
        )}
      </div>
      <h1 className="shell-page-title" data-testid="page-title">
        {routeTitle(route)}
      </h1>
      <p className="shell-page-description">{routeDescription(route)}</p>
    </div>
  );
}
