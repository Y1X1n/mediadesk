import type { ReactNode } from 'react';
import type { CopywritingHandbookDto } from '../../shared/types';

export function CopywritingHandbook({ handbook }: { handbook: CopywritingHandbookDto }): ReactNode {
  return (
    <div className="handbook" data-testid="framework-handbook">
      {handbook.sections.map((section) => (
        <section key={section.id} className="handbook-section" data-testid={'handbook-' + section.id}>
          <h3 className="handbook-title">{section.title}</h3>
          {section.summary ? <p className="handbook-summary">{section.summary}</p> : null}
          <div className="handbook-items">
            {section.items.map((item, index) => (
              <div className="handbook-item" key={item.name + index}>
                <strong>{item.name}</strong>
                <span>{item.text}</span>
              </div>
            ))}
          </div>
          {section.rules && section.rules.length > 0 ? (
            <ul className="handbook-rules">
              {section.rules.map((rule) => (
                <li key={rule}>{rule}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ))}
    </div>
  );
}
