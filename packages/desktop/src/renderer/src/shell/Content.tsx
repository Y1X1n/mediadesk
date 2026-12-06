import type { ReactNode } from 'react';

interface ContentProps {
  children: ReactNode;
  /** 内容区 testId，便于 E2E 断言。 */
  testId?: string;
  /** fill：内容区自身不滚动，由子内容（如六列看板）内部滚动。 */
  fill?: boolean;
}

/** 内容区容器：统一留白与滚动边界，保证 1440×900 无横向滚动。 */
export function Content({ children, testId = 'shell-content', fill = false }: ContentProps) {
  return (
    <main className={`shell-content${fill ? ' fill' : ''}`} data-testid={testId}>
      <div className="shell-content-inner">{children}</div>
    </main>
  );
}
