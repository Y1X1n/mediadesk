import { Icon } from '../../components/Icons';
import { Button } from '../../components/ui/Button';
import type { ProjectDto } from '../../shared/types';
import type { PageKey } from '../../state/AppContext';
import type { WritingKind } from '../../shared/composition';

interface ManuscriptToolbarModel {
  activeProjectId: string | null;
  openStudio: (projectId: string) => void;
  projects: ProjectDto[];
  goNewProject: () => void;
  setPage: (page: PageKey) => void;
  ready: boolean;
  saving: boolean;
  openReview: () => Promise<void>;
  startWriting: (kind?: WritingKind) => Promise<void>;
  hasText: boolean;
  openDeai: () => Promise<void>;
  openPrep: (rehearse?: boolean) => Promise<void>;
}

export function ManuscriptToolbar({ model }: { model: ManuscriptToolbarModel }) {
  const { activeProjectId, openStudio, projects, goNewProject, setPage, ready, saving, openReview, startWriting, hasText, openDeai, openPrep } = model;
  return (
    <>
      <select className="select studio-project-switch" aria-label="关联项目" value={activeProjectId ?? ''} onChange={(event) => {
        if (event.target.value) openStudio(event.target.value);
      }}>
        {!activeProjectId && <option value="">选择项目</option>}
        {projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
      </select>
      <Button size="sm" variant="secondary" data-testid="shortcopy-new-project" onClick={goNewProject}>新建项目</Button>
      <Button size="sm" variant="secondary" data-testid="shortcopy-framework" onClick={() => setPage('frameworks')}>文案框架库</Button>
      <Button size="sm" variant="secondary" data-testid="studio-review" disabled={!ready || saving} onClick={() => void openReview()}>
        合规 / 评分 / 定稿
      </Button>
      <Button
        variant="primary"
        size="sm"
        data-testid="studio-generate-variants"
        disabled={!ready || saving}
        onClick={() => void startWriting()}
      >
        <Icon name="spark" size={13} />
        {hasText ? '改写 3 版' : '按结构起稿'}
      </Button>
      {hasText && <Button size="sm" disabled={!ready || saving} data-testid="studio-audit"
        onClick={() => void startWriting('audit')}>逐段审稿</Button>}
      <Button
        variant="secondary"
        size="sm"
        data-testid="studio-deai"
        disabled={!ready || saving}
        onClick={() => void openDeai()}
      >
        <Icon name="alert" size={13} />去 AI 味
      </Button>
      <Button
        variant="secondary"
        size="sm"
        data-testid="studio-prep"
        disabled={!ready || saving}
        onClick={() => void openPrep()}
      >
        <Icon name="file" size={13} />
        提词 / 清单
      </Button>
    </>
  );
}
