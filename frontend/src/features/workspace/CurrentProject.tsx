import { useEffect, useState } from 'react';
import { Icon, type IconName } from '../../components/Icons';
import { Button } from '../../components/ui/Button';
import { errorMessage, unwrap } from '../../lib/api';
import type { ProjectDto } from '../../shared/types';
import type { ProjectAction, DirectorTarget } from '../../shared/composition';
import { useApp } from '../../state/AppContext';
import './currentProject.css';

export function CurrentProject({
  project,
  openDirector,
  paused,
}: {
  project: ProjectDto;
  openDirector: (tab: DirectorTarget) => void;
  paused: boolean;
}) {
  const { setPage, setActiveProjectId, setHandoff, scriptDrafts, openStudio, scriptRevision } = useApp();
  const [step, setStep] = useState<ProjectAction>();
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const id = project.id;
  useEffect(() => {
    if (paused) return;
    let ctrl: AbortController | undefined;
    const refresh = () => {
      ctrl?.abort();
      ctrl = new AbortController();
      const { signal } = ctrl;
      void unwrap(window.mediadesk.director.next(id, signal))
        .then((next) => {
          if (!signal.aborted) {
            setStep(next);
            setError('');
          }
        })
        .catch((err) => {
          if (!signal.aborted) setError(errorMessage(err));
        });
    };
    const stop = window.mediadesk.director.onBoardChanged(refresh);
    window.addEventListener('focus', refresh);
    refresh();
    return () => {
      ctrl?.abort();
      stop();
      window.removeEventListener('focus', refresh);
    };
  }, [id, paused, project.stage, project.updatedAt, reload, scriptRevision]);
  const pending = scriptDrafts.current.get(id);
  const unsaved = pending?.content != null && pending.content !== pending.base;
  const destinations: Array<{ label: string; icon: IconName; run: () => void }> = [
    { label: '项目素材', icon: 'folder', run: () => openDirector('materials') },
    { label: '结构与依据', icon: 'grid', run: () => openDirector('structure') },
    { label: '主稿', icon: 'pen', run: () => openStudio(id) },
    {
      label: '拍摄单',
      icon: 'file',
      run: () => {
        if (unsaved) {
          openStudio(id);
          return;
        }
        setHandoff({ projectId: id, route: 'prep' });
        setPage('studio');
      },
    },
    { label: '发布记录', icon: 'share', run: () => setPage('publish') },
  ];
  const proceed = () => {
    if (unsaved) {
      openStudio(id);
      return;
    }
    if (!step) return;
    setActiveProjectId(id);
    const { route, recordId } = step;
    if (route === 'structure' || route === 'materials' || route === 'goal') {
      openDirector(route);
      return;
    }
    if (route === 'media') {
      setPage('media');
      return;
    }
    setHandoff({ projectId: id, route, recordId });
    setPage(route === 'review' ? 'publish' : 'studio');
  };
  return (
    <section className="current-project" aria-label="当前项目" data-testid="current-project">
      <div className="current-project-body">
        <div className="current-project-label">
          当前项目 <span>{unsaved ? '未保存' : step?.stage}</span>
        </div>
        <strong title={project.title}>{project.title}</strong>
        <p>{error || (unsaved ? '有尚未保存的修改，先回到主稿核对。' : step?.note || '正在核对项目进度…')}</p>
      </div>
      <nav className="project-actions" aria-label="项目流程">
        {destinations.map((d) => (
          <button
            type="button"
            key={d.label}
            onClick={() => {
              setActiveProjectId(id);
              d.run();
            }}
          >
            <Icon name={d.icon} size={16} />
            {d.label}
          </button>
        ))}
      </nav>
      {error ? (
        <Button size="sm" onClick={() => setReload((n) => n + 1)}>
          重新读取
        </Button>
      ) : (
        <Button variant="primary" disabled={!step && !unsaved} onClick={proceed} data-testid="project-next">
          {unsaved ? '继续编辑' : step?.label || '读取中…'}
        </Button>
      )}
    </section>
  );
}
