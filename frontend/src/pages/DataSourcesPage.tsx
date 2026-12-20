import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import { CaptureDesk } from '../features/collection/CaptureDesk';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';
import type { SourceCapabilitiesDto, SourceViewDto } from '../shared/types';
import { CHANNEL_PLATFORM_LABELS, formatDateTime } from '../shared/types';
import '../styles/tasks.css';
import '../styles/workflows.css';

const AUTH_TEXT: Record<string, string> = {
  active: '已就绪',
  unauthorized: '未授权',
  none: '未配置',
};

const CAPABILITY_TEXT: Array<[keyof SourceCapabilitiesDto, string]> = [
  ['getCreator', '博主资料'],
  ['listWorks', '作品列表'],
  ['getWork', '作品详情'],
  ['search', '搜索'],
  ['pagination', '翻页'],
  ['comments', '评论'],
  ['metrics', '指标'],
];

const PROVIDER_HINT: Record<string, string> = {
  'chrome-extension': '在已登录的浏览器页面里手动触发捕获，遇验证码/风控立即停止，不绕过。',
  import: '本地 CSV / JSON 导入兜底，重复导入自动去重，缺失字段保持未知。',
  official: '官方开放平台授权；字段与配额需经隔离核验后才会宣告可用。',
};

export function DataSourcesPage(): ReactNode {
  const toast = useToast();
  const [sources, setSources] = useState<SourceViewDto[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [testing, setTesting] = useState<string | null>(null);

  const loadSources = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setSources(await unwrap(window.mediadesk.sources.list()));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSources();
  }, [loadSources]);

  const testSource = async (id: string): Promise<void> => {
    if (testing) return;
    setTesting(id);
    try {
      const view = await unwrap(window.mediadesk.sources.test({ id }));
      setSources((list) => list.map((s) => (s.id === id ? view : s)));
      toast.notify(
        view.health.ok ? '数据源检测通过。' : '数据源检测未通过：' + (view.health.detail || '尚未授权'),
        view.health.ok ? 'success' : 'error',
      );
    } catch (e) {
      toast.notify(errorMessage(e), 'error');
    } finally {
      setTesting(null);
    }
  };

  return (
    <CaptureDesk refresh={loadSources}>
        <section className="bento-card">
          <div className="section-title">已注册数据源</div>
          {error ? (
            <div className="workflow-note is-warning" role="alert">
              {error}
              <Button size="sm" onClick={() => void loadSources()}>
                重试
              </Button>
            </div>
          ) : loading && sources.length === 0 ? (
            <div className="workflow-note" role="status">
              正在读取数据源…
            </div>
          ) : sources.length === 0 ? (
            <EmptyState icon="radar" title="暂无数据源" description="数据源注册后会在这里展示健康状态。" />
          ) : (
            <div className="tasks-sources">
              {sources.map((source) => (
                <div className="task-source" key={source.id}>
                  <div className="task-source-head">
                    <span className="task-source-name">
                      {source.platform === 'any'
                        ? '通用'
                        : CHANNEL_PLATFORM_LABELS[source.platform] ?? source.platform}{' '}
                      · {{'chrome-extension':'浏览器扩展',import:'文件导入',official:'开放平台'}[source.provider] || source.provider}
                    </span>
                    <span className={'badge' + (source.health.ok ? ' is-success' : ' is-warning')}>
                      {source.health.ok ? '可用' : '待就绪'}
                    </span>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={testing !== null}
                      onClick={() => void testSource(source.id)}
                    >
                      {testing === source.id ? '检测中…' : '检测'}
                    </Button>
                  </div>
                  <div className="text-xs muted">
                    {PROVIDER_HINT[source.provider] ??
                      '按该来源的授权范围采集；缺失字段保持未知，不做估算。'}
                  </div>
                  <div className="text-xs muted">
                    {source.health.detail || '尚未检测，点击「检测」获取最新状态。'}
                  </div>
                  <div className="text-xs muted">
                    {AUTH_TEXT[source.authStatus] ?? source.authStatus} · 上次检测　
                    {source.health.checkedAt ? formatDateTime(source.health.checkedAt) : '—'}
                  </div>
                  <div className="task-source-caps">
                    {CAPABILITY_TEXT.filter(([key]) => source.capabilities[key]).map(([key, label]) => (
                      <span className="badge" key={key}>
                        {label}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
    </CaptureDesk>
  );
}
