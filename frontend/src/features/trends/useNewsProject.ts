import { useToast } from '../../components/ui/Toast';
import { unwrap } from '../../lib/api';
import { useApp } from '../../state/AppContext';
import type { TrendItem } from '../../shared/types';

export function useNewsProject() {
  const toast = useToast();
  const api = window.mediadesk;
  const {
    setPage,
    recordProjectMutation,
    setActiveProjectId,
    updateWorkspaceView,
    setHandoff,
    activeAccountId,
  } = useApp();
  return async (item: Pick<TrendItem, 'id' | 'title' | 'platform'>, create = true) => {
    const { referenceId } = await unwrap(api.news.sendToTopic(item.id));
    if (!create) {
      toast.notify('已加入选题素材库。', 'success');
      return;
    }
    const project = await unwrap(
      api.projects.create({
        title: Array.from(item.title).slice(0, 60).join(''),
        goal: Array.from(item.title).slice(0, 280).join(''),
        platform: item.platform,
        accountId: activeAccountId === 'all' ? null : activeAccountId,
      }),
    );
    recordProjectMutation(project);
    try {
      const b = await unwrap(api.director.board(project.id));
      await unwrap(
        api.director.board(project.id, {
          action: 'add_source',
          sourceId: 'ref:' + referenceId,
          revision: b.revision,
        }),
      );
    } catch {
      toast.notify('项目已建，关联失败，可从素材库重新选择该热点。', 'error');
    }
    setActiveProjectId(project.id);
    updateWorkspaceView({ query: '', movedId: null });
    setHandoff({ projectId: project.id, route: 'materials' });
    setPage('workspace');
  };
}
