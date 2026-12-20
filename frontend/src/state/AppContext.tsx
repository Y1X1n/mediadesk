import type { ReactNode } from 'react';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type {
  AccountDto,
  AppInfoDto,
  ModelCatalogDto,
  ProjectDto,
  ProjectStage,
} from '../shared/types';
import { bindScriptDrafts } from '../lib/scriptDraft';
import { errorMessage, unwrap } from '../lib/api';
import { useToast } from '../components/ui/Toast';
import type { ProjectRoute } from '../shared/composition';

export type PageKey =
  | 'desk'
  | 'inbox'
  | 'assets'
  | 'home'
  | 'playbook'
  | 'sourcing'
  | 'scripts'
  | 'review'
  | 'performance'
  | 'workspace'
  | 'studio'
  | 'radar'
  | 'media'
  | 'publish'
  | 'selfmedia'
  | 'accounts'
  | 'settings'
  | 'discover'
  | 'news'
  | 'creators'
  | 'breakdown'
  | 'topics'
  | 'shortcopy'
  | 'wechat'
  | 'frameworks'
  | 'research'
  | 'cards'
  | 'tasks'
  | 'sources'
  | 'system'
  | 'works';

export interface ScriptDraft {
  manual?: boolean;
  assisted?: boolean;
  content: string | null;
  updatedAt: string | null;
  base: string;
  previous: string[];
}

interface WorkspaceView {
  query: string;
  order: 'recent' | 'title' | 'length';
  view: 'board' | 'list';
  moving: string | null;
  movedId: string | null;
}

type ProjectHandoff = { projectId: string; route: ProjectRoute; recordId?: string } | null;
type ScriptSeed = { productId: string; referenceId?: string; ideaId?: string; scriptId?: string } | null;

interface AppContextValue {
  handoff: ProjectHandoff;
  setHandoff: (value: ProjectHandoff) => void;
  scriptSeed: ScriptSeed;
  setScriptSeed: (value: ScriptSeed) => void;
  newProjectOpen: boolean;
  setNewProjectOpen: (open: boolean) => void;
  scriptDrafts: React.RefObject<Map<string, ScriptDraft>>;
  page: PageKey;
  setPage: (page: PageKey) => void;
  accounts: AccountDto[];
  projects: ProjectDto[];
  visibleProjects: ProjectDto[];
  workspaceView: WorkspaceView;
  updateWorkspaceView: (change: Partial<WorkspaceView>) => void;
  projectLoadError: string | null;
  recordProjectMutation: (change: ProjectDto | { deletedId: string }) => void;
  catalog: ModelCatalogDto | null;
  info: AppInfoDto | null;
  loading: boolean;
  activeAccountId: string | 'all';
  setActiveAccountId: (id: string | 'all') => void;
  activeProjectId: string | null;
  activeProject: ProjectDto | null;
  setActiveProjectId: (id: string | null) => void;
  scriptRevision: number;
  markScriptChanged: () => void;
  refreshAll: () => Promise<void>;
  refreshAccounts: () => Promise<void>;
  refreshProjects: () => Promise<void>;
  refreshCatalog: () => Promise<void>;
  refreshInfo: () => Promise<void>;
  openStudio: (projectId: string) => void;
  openShortCopy: (projectId: string) => void;
  setProjectStage: (projectId: string, stage: ProjectStage) => Promise<void>;
  pendingBreakdownRefId: string | null;
  setPendingBreakdownRefId: (referenceId: string | null) => void;
  worksChannel: { id: string; name: string } | null;
  setWorksChannel: (channel: { id: string; name: string } | null) => void;
  openRadarReference: (referenceId: string) => void;
  radarReferenceId: string | null;
  clearRadarReference: () => void;
  navigateToBreakdown: (referenceId: string | null) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }): ReactNode {
  const toast = useToast();
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  // Manual drafts can also survive a refresh in the same window.
  const scriptDrafts = useRef(new Map<string, ScriptDraft>());
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent): void => {
      if (scriptDrafts.current.size) event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  const [page, setPage] = useState<PageKey>('desk');
  const [radarReferenceId, setRadarReferenceId] = useState<string | null>(null);
  const clearRadarReference = useCallback(() => setRadarReferenceId(null), []);
  const openRadarReference = useCallback((referenceId: string) => {
    setRadarReferenceId(referenceId);
    setPage('radar');
  }, []);
  const [accounts, setAccounts] = useState<AccountDto[]>([]);
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [catalog, setCatalog] = useState<ModelCatalogDto | null>(null);
  const [info, setInfo] = useState<AppInfoDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeAccountId, setActiveAccountId] = useState<string | 'all'>('all');
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [handoff, setHandoff] = useState<ProjectHandoff>(null);
  const [scriptSeed, setScriptSeed] = useState<ScriptSeed>(null);
  const [scriptRevision, setScriptRevision] = useState(0);
  const [pendingBreakdownRefId, setPendingBreakdownRefId] = useState<string | null>(null);
  const [worksChannel, setWorksChannel] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    const workspace = info?.engine.workspaceRoot;
    if (workspace && !loading) bindScriptDrafts(scriptDrafts.current, workspace, projects);
  }, [info, loading, projects]);

  const accountsSeq = useRef(0);
  const projectsSeq = useRef(0);
  // Keep search/view state in this window only, never copy a query to disk.
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>({
    query: '',
    order: 'recent',
    view: 'board',
    moving: null,
    movedId: null,
  });
  const updateWorkspaceView = (change: Partial<WorkspaceView>): void => {
    setWorkspaceView((current) => ({ ...current, ...change }));
  };
  const [projectLoadError, setProjectLoadError] = useState<string | null>(null);
  const catalogSeq = useRef(0);
  const infoSeq = useRef(0);

  const refreshAccounts = useCallback(async () => {
    const seq = ++accountsSeq.current;
    const list = await unwrap(window.mediadesk.accounts.list());
    if (seq === accountsSeq.current) {
      setAccounts(list);
    }
  }, []);

  const refreshProjects = useCallback(async () => {
    const seq = ++projectsSeq.current;
    try {
      const list = await unwrap(window.mediadesk.projects.list());
      if (seq === projectsSeq.current) {
        setProjects(list);
        setProjectLoadError(null);
      }
    } catch (error) {
      if (seq !== projectsSeq.current) return;
      setProjectLoadError(errorMessage(error));
      throw error;
    }
  }, []);

  // The write receipt is authoritative, even if the following list request
  // fails. An older, slower list must not undo a committed change.
  const recordProjectMutation = useCallback((change: ProjectDto | { deletedId: string }) => {
    ++projectsSeq.current;
    setProjects((current) =>
      'deletedId' in change
        ? current.filter((project) => project.id !== change.deletedId)
        : [change, ...current.filter((project) => project.id !== change.id)],
    );
  }, []);

  const refreshCatalog = useCallback(async () => {
    const seq = ++catalogSeq.current;
    const next = await unwrap(window.mediadesk.settings.catalog());
    if (seq === catalogSeq.current) {
      setCatalog(next);
    }
  }, []);

  const refreshInfo = useCallback(async () => {
    const seq = ++infoSeq.current;
    const next = await unwrap(window.mediadesk.settings.info());
    if (seq === infoSeq.current) {
      setInfo(next);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      await Promise.all([refreshAccounts(), refreshProjects(), refreshCatalog(), refreshInfo()]);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  }, [refreshAccounts, refreshProjects, refreshCatalog, refreshInfo, toast]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        await Promise.all([refreshAccounts(), refreshProjects(), refreshCatalog(), refreshInfo()]);
      } catch (error) {
        if (alive) {
          toast.notify(errorMessage(error), 'error');
        }
      } finally {
        if (alive) {
          setLoading(false);
        }
      }
    })();
    return () => {
      alive = false;
    };
    // 初始化只执行一次；refresh 函数本身稳定。
  }, []);

  const visibleProjects =
    activeAccountId === 'all'
      ? projects
      : projects.filter((project) => project.accountId === activeAccountId);

  const activeProject = projects.find((project) => project.id === activeProjectId) ?? null;

  const openStudio = useCallback((projectId: string) => {
    setHandoff(null);
    setActiveProjectId(projectId);
    setPage('studio');
  }, []);

  const openShortCopy = useCallback((projectId: string) => {
    setActiveProjectId(projectId);
    setPage('shortcopy');
  }, []);

  const setProjectStage = useCallback(async (projectId: string, stage: ProjectStage) => {
    const updated = await unwrap(window.mediadesk.projects.updateStage(projectId, stage));
    ++projectsSeq.current;
    setProjects((current) =>
      current.map((project) => (project.id === projectId ? updated : project)),
    );
  }, []);

  const navigateToBreakdown = useCallback((referenceId: string | null) => {
    setPendingBreakdownRefId(referenceId);
    setPage('breakdown');
  }, []);

  const markScriptChanged = useCallback(() => {
    setScriptRevision((value) => value + 1);
  }, []);

  return (
    <AppContext.Provider
      value={{
        handoff,
        setHandoff,
        scriptSeed,
        setScriptSeed,
        page,
        setPage,
        accounts,
        projects,
        visibleProjects,
        workspaceView,
        updateWorkspaceView,
        projectLoadError,
        recordProjectMutation,
        newProjectOpen,
        setNewProjectOpen,
        scriptDrafts,
        catalog,
        info,
        loading,
        activeAccountId,
        setActiveAccountId,
        activeProjectId,
        activeProject,
        setActiveProjectId,
        scriptRevision,
        markScriptChanged,
        refreshAll,
        refreshAccounts,
        refreshProjects,
        refreshCatalog,
        refreshInfo,
        openStudio,
        openShortCopy,
        setProjectStage,
        pendingBreakdownRefId,
        setPendingBreakdownRefId,
        worksChannel,
        setWorksChannel,
        openRadarReference,
        radarReferenceId,
        clearRadarReference,
        navigateToBreakdown,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (value === null) {
    throw new Error('useApp 必须在 AppProvider 内使用');
  }
  return value;
}
