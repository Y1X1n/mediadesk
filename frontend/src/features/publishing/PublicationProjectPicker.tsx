import { PageHeader } from '../../components/PageHeader';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import type { ProjectDto } from '../../shared/types';
import type { PageKey } from '../../state/AppContext';

interface PublicationProjectPickerModel {
  headerActions: React.JSX.Element;
  projects: ProjectDto[];
  setPage: (page: PageKey) => void;
  setActiveProjectId: (id: string | null) => void;
}

export function PublicationProjectPicker({ model }: { model: PublicationProjectPickerModel }) {
  const { headerActions, projects, setPage, setActiveProjectId } = model;
  return (
    <div
        data-testid="page-publish"
        style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
      >
        <PageHeader title="发布与复盘" subtitle="选择一个项目开始" actions={headerActions} />
        <div className="page-canvas">
          <EmptyState
            icon="share"
            title="尚未选择项目"
            description={projects.length ? '下方显示最近项目，也可在右上角选择任何项目。' : '新建项目并准备好稿件后，就能预览、导出和复盘。'}
            action={
              <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'center' }}>
                {projects.length === 0 ? (
                  <Button variant="primary" size="sm" onClick={() => setPage('workspace')}>
                    去新建第一个项目
                  </Button>
                ) : null}
                {projects.slice(0, 6).map((project) => (
                  <Button
                    key={project.id}
                    variant="secondary"
                    size="sm"
                    onClick={() => setActiveProjectId(project.id)}
                  >
                    {project.title}
                  </Button>
                ))}
              </div>
            }
          />
        </div>
      </div>
  );
}
