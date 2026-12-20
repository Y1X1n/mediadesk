import type { ReactNode } from 'react';
import { useApp, type PageKey } from '../state/AppContext';
import { pageMeta } from '../navigation';
import { Icon } from './Icons';

const linkedPanels: Partial<Record<PageKey, PageKey[]>> = {
  selfmedia: ['accounts','creators'], creators: ['discover','sources'], accounts: ['selfmedia','workspace'],
  discover: ['assets','news'], news: ['research','sources'], research: ['news','discover'],
  tasks: ['system'], settings: ['system','accounts'], system: ['sources','settings'],
  assets: ['workspace','sourcing'], topics: ['inbox','radar'], sourcing: ['playbook','assets'],
  scripts: ['sourcing','review'], review: ['scripts','publish'], publish: ['performance','accounts'],
  performance: ['publish','playbook'], playbook: ['inbox','sourcing'], inbox: ['playbook','topics'],
  radar: ['breakdown','assets'], breakdown: ['radar','frameworks'], frameworks: ['assets','workspace'],
  media: ['cards','workspace'], cards: ['media','assets'], wechat: ['publish','assets'],
};

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  count?: number;
  kicker?: string;
}

export function PageHeader({ title, subtitle, actions, count }: PageHeaderProps): ReactNode {
  const {page, setPage} = useApp();
  const links = linkedPanels[page] || [];
  return (
    <header className="md-page-head">
      <div className="md-page-titles">
        <div className="md-headline">
          <h1 className="md-title">{title}</h1>
          {links.length > 0 && <div className="related-panels">
            {links.map(key => <button key={key} aria-label={'前往' + pageMeta(key).label}
              onClick={() => setPage(key)}>{pageMeta(key).label}<Icon name="arrow-right" size={13}/></button>)}
          </div>}
          {count !== undefined && (
            <span className="md-result-count tabular-nums" aria-live="polite">
              {count}
            </span>
          )}
        </div>
        {subtitle !== undefined && <p className="md-subtitle">{subtitle}</p>}
      </div>
      {actions !== undefined && <div className="md-page-actions">{actions}</div>}
    </header>
  );
}
