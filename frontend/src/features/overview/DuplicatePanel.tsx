import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '../../components/Icons';
import { Button } from '../../components/ui/Button';
import { errorMessage, unwrap } from '../../lib/api';
import type { DuplicatesResultDto } from '../../shared/types';
import { CHANNEL_PLATFORM_LABELS } from '../../shared/types';
import { useApp } from '../../state/AppContext';

const REASON_TEXT: Record<string, string> = {
  title: '同标题',
  content: '同正文',
  both: '同标题 + 正文',
};

export function DuplicatePanel(): ReactNode {
  const { setPage } = useApp();
  const [data, setData] = useState<DuplicatesResultDto | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const token = ++seq.current;
    setLoading(true);
    setError('');
    try {
      const result = await unwrap(window.mediadesk.discover.duplicates({ scope: 'all' }));
      if (token === seq.current) setData(result);
    } catch (e) {
      if (token === seq.current) {
        setError(errorMessage(e));
        setData(null);
      }
    } finally {
      if (token === seq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  return (
    <section className="research-panel duplicate-panel" data-testid="duplicate-panel">
      <div className="research-panel-head">
        <div className="research-panel-title">
          <span className="stat-tile-icon" aria-hidden="true">
            <Icon name="copy" size={14} />
          </span>
          疑似重复
          {data ? (
            <span className="research-panel-note">
              {data.duplicateRowCount} 条 · {data.duplicateGroups.length} 组
            </span>
          ) : null}
        </div>
        <Button variant="ghost" size="sm" onClick={() => void load()}>
          重新检查
        </Button>
      </div>
      {error ? (
        <div className="research-empty" role="alert">
          疑似重复检查失败：{error}
        </div>
      ) : loading && !data ? (
        <div className="research-empty" role="status">
          正在检查疑似重复…
        </div>
      ) : !data || data.duplicateGroups.length === 0 ? (
        <div className="research-empty">没有发现疑似重复：同归一化标题或同 ≥10 字正文才算。</div>
      ) : (
        <>
          <div className="duplicate-groups">
            {data.duplicateGroups.slice(0, 6).map((group) => (
              <div key={group.group} className="duplicate-group">
                <div className="duplicate-group-head">
                  <span className="badge is-warning">疑似重复 ×{group.count}</span>
                  <span className="text-xs muted">{REASON_TEXT[group.reason] ?? group.reason}</span>
                </div>
                {group.items.slice(0, 4).map((item) => (
                  <div key={item.id} className="duplicate-item">
                    <span className="duplicate-item-title" title={item.title}>
                      {item.title}
                    </span>
                    <span className="text-xs muted">
                      {item.author ? item.author + ' · ' : ''}
                      {CHANNEL_PLATFORM_LABELS[item.platform] ?? item.platform}
                    </span>
                  </div>
                ))}
                {group.items.length > 4 ? (
                  <div className="text-xs muted">…另有 {group.items.length - 4} 条</div>
                ) : null}
              </div>
            ))}
          </div>
          {data.duplicateGroups.length > 6 ? (
            <div className="research-footnote">
              仅显示前 6 组，共 {data.duplicateGroups.length} 组。
            </div>
          ) : null}
          <div className="research-footnote">{data.rule}</div>
          <Button size="sm" variant="ghost" onClick={() => setPage('radar')}>
            查看旧素材归档
          </Button>
        </>
      )}
    </section>
  );
}
