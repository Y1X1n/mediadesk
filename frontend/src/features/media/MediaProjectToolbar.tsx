import { Icon } from '../../components/Icons';
import { Button } from '../../components/ui/Button';
import type { ToastApi } from '../../components/ui/Toast';
import { errorMessage, unwrap } from '../../lib/api';
import type { MediaToolsStatusDto, ProjectDto } from '../../shared/types';
import type { ProjectWrite } from './mediaLocalDrafts';


interface MediaProjectToolbarModel {
  projects: ProjectDto[];
  activeProjectId: string | null;
  preoccupied: boolean;
  setActiveProjectId: (id: string | null) => void;
  previousWrite: ProjectWrite | undefined;
  setImportOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setStatus: React.Dispatch<React.SetStateAction<MediaToolsStatusDto | null>>;
  toast: ToastApi;
}

export function MediaProjectToolbar({ model }: { model: MediaProjectToolbarModel }) {
  const { projects, activeProjectId, preoccupied, setActiveProjectId, previousWrite, setImportOpen, setStatus, toast } = model;
  return (
    <>
      {projects.length > 0 && (
        <select
          className="select cc-project"
          aria-label="剪辑项目"
          value={activeProjectId ?? ''}
          disabled={preoccupied}
          onChange={(e) => setActiveProjectId(e.target.value || null)}
        >
          <option value="">选择项目</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
      )}
      <Button
        variant="primary"
        size="sm"
        data-testid="media-import"
        disabled={activeProjectId === null || preoccupied || !!previousWrite}
        onClick={() => setImportOpen(true)}
      >
        <Icon name="plus" size={13} />
        导入媒体
      </Button>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          void (async () => {
            try {
              const next = await unwrap(window.mediadesk.media.refreshTools());
              setStatus(next);
              toast.notify('已重新检测本地工具。', 'success');
            } catch (error) {
              toast.notify(errorMessage(error), 'error');
            }
          })();
        }}
      >
        <Icon name="refresh" size={13} />
        重新检测工具
      </Button>
    </>
  );
}
