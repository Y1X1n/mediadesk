import { PageHeader } from '../../components/PageHeader';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import type { ProjectDto } from '../../shared/types';
import { STAGE_LABELS } from '../../shared/types';
import type { PageKey } from '../../state/AppContext';

interface ManuscriptProjectPickerModel {
  headerActions: React.JSX.Element;
  projects: ProjectDto[];
  openStudio: (projectId: string) => void;
  setPage: (page: PageKey) => void;
}

export function ManuscriptProjectPicker({ model }: { model: ManuscriptProjectPickerModel }) {
  const { headerActions, projects, openStudio, setPage } = model;
  return (
    <div
        data-testid="page-studio"
        style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
      >
        <PageHeader title="创作室" subtitle="选择一个项目开始写稿" actions={headerActions} />
        <div className="page-canvas">
          <EmptyState
            icon="pen"
            title="尚未选择项目"
            description="从工作台进入项目，或在下方直接选择。"
            action={
              <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'center' }}>
                {projects.slice(0, 6).map((project) => (
                  <Button
                    key={project.id}
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      openStudio(project.id);
                    }}
                  >
                    {project.title} · {STAGE_LABELS[project.stage]}
                  </Button>
                ))}
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    setPage('workspace');
                  }}
                >
                  去工作台选择
                </Button>
              </div>
            }
          />
        </div>
      </div>
  );
}
