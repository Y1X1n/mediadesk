import { PageHeader } from '../../components/PageHeader';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import type {
  ProjectDto
} from '../../shared/types';
import { STAGE_LABELS } from '../../shared/types';

interface MediaProjectPickerModel {
  headerActions: React.JSX.Element;
  setNewProjectOpen: (open: boolean) => void;
  projects: ProjectDto[];
  setActiveProjectId: (id: string | null) => void;
}

export function MediaProjectPicker({ model }: { model: MediaProjectPickerModel }) {
  const { headerActions, setNewProjectOpen, projects, setActiveProjectId } = model;
  return (
    <div data-testid="page-media" className="cc-page cc-project-picker">
        <PageHeader title="剪辑与素材" subtitle="选择一个项目开始" actions={headerActions} />
        <div className="page-canvas">
          <EmptyState
            icon="film"
            title="尚未选择项目"
            description="选择已有项目或新建项目，导入素材后就能在 ChatCut 按字幕剪辑。"
            action={
              <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'center' }}>
                <Button variant="primary" onClick={() => setNewProjectOpen(true)}>
                  新建项目
                </Button>
                {projects.slice(0, 6).map((project: ProjectDto) => (
                  <Button
                    key={project.id}
                    variant="secondary"
                    size="sm"
                    onClick={() => setActiveProjectId(project.id)}
                  >
                    {project.title} · {STAGE_LABELS[project.stage]}
                  </Button>
                ))}
              </div>
            }
          />
        </div>
      </div>
  );
}
