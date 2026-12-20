import type { ReactNode } from 'react';
import { Suspense, lazy } from 'react';
import { AppProvider, useApp } from './state/AppContext';
import { ToastProvider } from './components/ui/Toast';
const EditorialDesk = lazy(() => import('./features/editorial/Desk'));
const HomeOverviewPage = lazy(() => import('./pages/HomeOverviewPage').then((m) => ({ default: m.HomeOverviewPage })));
const SelfMediaDataPage = lazy(() => import('./pages/SelfMediaDataPage').then((m) => ({ default: m.SelfMediaDataPage })));
const WorksDetailPage = lazy(() => import('./pages/WorksDetailPage').then((m) => ({ default: m.WorksDetailPage })));
const DiscoverMaterialsPage = lazy(() => import('./pages/DiscoverMaterialsPage').then((m) => ({ default: m.DiscoverMaterialsPage })));
const HotNewsPage = lazy(() => import('./pages/HotNewsPage').then((m) => ({ default: m.HotNewsPage })));
const TrackedCreatorsPage = lazy(() => import('./pages/TrackedCreatorsPage').then((m) => ({ default: m.TrackedCreatorsPage })));
const VideoBreakdownPage = lazy(() => import('./pages/VideoBreakdownPage').then((m) => ({ default: m.VideoBreakdownPage })));
const MyTopicsPage = lazy(() => import('./pages/MyTopicsPage').then((m) => ({ default: m.MyTopicsPage })));
const FrameworksPage = lazy(() => import('./pages/FrameworksPage').then((m) => ({ default: m.FrameworksPage })));
const ResearchPage = lazy(() => import('./pages/ResearchPage').then((m) => ({ default: m.ResearchPage })));
const CardsStudioPage = lazy(() => import('./pages/CardsStudioPage').then((m) => ({ default: m.CardsStudioPage })));
const WorkspacePage = lazy(() => import('./pages/WorkspacePage').then((m) => ({ default: m.WorkspacePage })));
const InboxPage = lazy(() => import('./pages/InboxPage').then((m) => ({ default: m.InboxPage })));
const AssetsLibraryPage = lazy(() => import('./pages/AssetsLibraryPage').then((m) => ({ default: m.AssetsLibraryPage })));
const PlaybookPage = lazy(() => import('./pages/PlaybookPage').then((m) => ({ default: m.PlaybookPage })));
const SourcingPage = lazy(() => import('./pages/SourcingPage').then((m) => ({ default: m.SourcingPage })));
const ShotScriptsPage = lazy(() => import('./pages/ShotScriptsPage').then((m) => ({ default: m.ShotScriptsPage })));
const VideoReviewPage = lazy(() => import('./pages/VideoReviewPage').then((m) => ({ default: m.VideoReviewPage })));
const PerformancePage = lazy(() => import('./pages/PerformancePage').then((m) => ({ default: m.PerformancePage })));
const StudioPage = lazy(() => import('./pages/StudioPage').then((m) => ({ default: m.StudioPage })));
const RadarPage = lazy(() => import('./pages/RadarPage').then((m) => ({ default: m.RadarPage })));
const MediaEditPage = lazy(() => import('./pages/MediaEditPage').then((m) => ({ default: m.MediaEditPage })));
const PublishPage = lazy(() => import('./pages/PublishPage').then((m) => ({ default: m.PublishPage })));
const AccountsPage = lazy(() => import('./pages/AccountsPage').then((m) => ({ default: m.AccountsPage })));
const TaskCenterPage = lazy(() => import('./pages/TaskCenterPage').then((m) => ({ default: m.TaskCenterPage })));
const DataSourcesPage = lazy(() => import('./pages/DataSourcesPage').then((m) => ({ default: m.DataSourcesPage })));
const SystemPage = lazy(() => import('./pages/SystemPage').then((m) => ({ default: m.SystemPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));

function Shell(): ReactNode {
  const { page } = useApp();
  const main = (
    <>
      {page === 'inbox' ? <InboxPage /> : null}
      {page === 'assets' ? <AssetsLibraryPage /> : null}
      {page === 'home' ? <HomeOverviewPage /> : null}
      {page === 'selfmedia' ? <SelfMediaDataPage /> : null}
      {page === 'works' ? <WorksDetailPage /> : null}
      {page === 'tasks' ? <TaskCenterPage /> : null}
      {page === 'sources' ? <DataSourcesPage /> : null}
      {page === 'system' ? <SystemPage /> : null}
      {page === 'discover' ? <DiscoverMaterialsPage /> : null}
      {page === 'news' ? <HotNewsPage /> : null}
      {page === 'creators' ? <TrackedCreatorsPage /> : null}
      {page === 'breakdown' ? <VideoBreakdownPage /> : null}
      {page === 'topics' ? <MyTopicsPage /> : null}
      {page === 'frameworks' ? <FrameworksPage /> : null}
      {page === 'research' ? <ResearchPage /> : null}
      {page === 'cards' ? <CardsStudioPage /> : null}
      {page === 'playbook' ? <PlaybookPage /> : null}
      {page === 'sourcing' ? <SourcingPage /> : null}
      {page === 'scripts' ? <ShotScriptsPage /> : null}
      {page === 'review' ? <VideoReviewPage /> : null}
      {page === 'performance' ? <PerformancePage /> : null}
      {page === 'workspace' ? <WorkspacePage /> : null}
      {page === 'studio' || page === 'shortcopy' ? <StudioPage /> : null}
      {page === 'radar' ? <RadarPage /> : null}
      {page === 'media' ? <MediaEditPage /> : null}
      {page === 'publish' ? <PublishPage /> : null}
      {page === 'wechat' ? <PublishPage mode="wechat" /> : null}
      {page === 'accounts' ? <AccountsPage /> : null}
      {page === 'settings' ? <SettingsPage /> : null}
    </>
  );
  return (
    <Suspense fallback={null}>
      <EditorialDesk>
      <Suspense
        fallback={
          <div className="text-sm muted" style={{ padding: 24 }}>
            页面加载中…
          </div>
        }
      >
        {main}
      </Suspense>
      </EditorialDesk>
    </Suspense>
  );
}

export function App(): ReactNode {
  return (
    <ToastProvider>
      <AppProvider>
        <Shell />
      </AppProvider>
    </ToastProvider>
  );
}
