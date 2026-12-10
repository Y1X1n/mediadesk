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
import { errorMessage, unwrap } from '../lib/api';
import { useToast } from '../components/ui/Toast';

export type PageKey =
  | 'home'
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
  | 'cards';

interface AppContextValue {
  page: PageKey;
  setPage: (page: PageKey) => void;
  accounts: AccountDto[];
  projects: ProjectDto[];
  visibleProjects: ProjectDto[];
  catalog: ModelCatalogDto | null;
  info: AppInfoDto | null;
  loading: boolean;
  activeAccountId: string | 'all';
  setActiveAccountId: (id: string | 'all') => void;
  activeProjectId: string | null;
  activeProject: ProjectDto | null;
  setActiveProjectId: (id: string | null) => void;
  copilotOpen: boolean;
  setCopilotOpen: Dispatch<SetStateAction<boolean>>;
  toggleCopilot: () => void;
  copilotPreset: string | null;
  setCopilotPreset: (text: string | null) => void;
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
  navigateToBreakdown: (referenceId: string | null) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }): ReactNode {
  const toast = useToast();
  const [page, setPage] = useState<PageKey>('home');
  const [accounts, setAccounts] = useState<AccountDto[]>([]);
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [catalog, setCatalog] = useState<ModelCatalogDto | null>(null);
  const [info, setInfo] = useState<AppInfoDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeAccountId, setActiveAccountId] = useState<string | 'all'>('all');
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotPreset, setCopilotPreset] = useState<string | null>(null);
  const [scriptRevision, setScriptRevision] = useState(0);
  const [pendingBreakdownRefId, setPendingBreakdownRefId] = useState<string | null>(null);

  const accountsSeq = useRef(0);
  const projectsSeq = useRef(0);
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
    const list = await unwrap(window.mediadesk.projects.list());
    if (seq === projectsSeq.current) {
      setProjects(list);
    }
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

  useEffect(() => {
    const handler = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'l') {
        event.preventDefault();
        setCopilotOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', handler);
    return () => {
      window.removeEventListener('keydown', handler);
    };
  }, []);

  const visibleProjects =
    activeAccountId === 'all'
      ? projects
      : projects.filter((project) => project.accountId === activeAccountId);

  const activeProject = projects.find((project) => project.id === activeProjectId) ?? null;

  const openStudio = useCallback((projectId: string) => {
    setActiveProjectId(projectId);
    setPage('studio');
  }, []);

  const openShortCopy = useCallback((projectId: string) => {
    setActiveProjectId(projectId);
    setPage('shortcopy');
  }, []);

  const setProjectStage = useCallback(async (projectId: string, stage: ProjectStage) => {
    const updated = await unwrap(window.mediadesk.projects.updateStage(projectId, stage));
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

  const toggleCopilot = useCallback(() => {
    setCopilotOpen((open) => !open);
  }, []);

  return (
    <AppContext.Provider
      value={{
        page,
        setPage,
        accounts,
        projects,
        visibleProjects,
        catalog,
        info,
        loading,
        activeAccountId,
        setActiveAccountId,
        activeProjectId,
        activeProject,
        setActiveProjectId,
        copilotOpen,
        setCopilotOpen,
        toggleCopilot,
        copilotPreset,
        setCopilotPreset,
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
