import type { ReactNode } from 'react';
import { Suspense, lazy } from 'react';
import { AppProvider, useApp } from './state/AppContext';
import { ToastProvider } from './components/ui/Toast';
import { Layout } from './components/Layout';
const CopilotDrawer = lazy(() =>
  import('./components/CopilotDrawer').then((m) => ({ default: m.CopilotDrawer })),
);
const HomeOverviewPage = lazy(() => import('./pages/HomeOverviewPage').then((m) => ({ default: m.HomeOverviewPage })));
const SelfMediaDataPage = lazy(() => import('./pages/SelfMediaDataPage').then((m) => ({ default: m.SelfMediaDataPage })));
const DiscoverMaterialsPage = lazy(() => import('./pages/DiscoverMaterialsPage').then((m) => ({ default: m.DiscoverMaterialsPage })));
const HotNewsPage = lazy(() => import('./pages/HotNewsPage').then((m) => ({ default: m.HotNewsPage })));
const TrackedCreatorsPage = lazy(() => import('./pages/TrackedCreatorsPage').then((m) => ({ default: m.TrackedCreatorsPage })));
const VideoBreakdownPage = lazy(() => import('./pages/VideoBreakdownPage').then((m) => ({ default: m.VideoBreakdownPage })));
const MyTopicsPage = lazy(() => import('./pages/MyTopicsPage').then((m) => ({ default: m.MyTopicsPage })));
const ShortVideoCopyPage = lazy(() => import('./pages/ShortVideoCopyPage').then((m) => ({ default: m.ShortVideoCopyPage })));
const FrameworksPage = lazy(() => import('./pages/FrameworksPage').then((m) => ({ default: m.FrameworksPage })));
const ResearchPage = lazy(() => import('./pages/ResearchPage').then((m) => ({ default: m.ResearchPage })));
const CardsStudioPage = lazy(() => import('./pages/CardsStudioPage').then((m) => ({ default: m.CardsStudioPage })));
const WorkspacePage = lazy(() => import('./pages/WorkspacePage').then((m) => ({ default: m.WorkspacePage })));
const StudioPage = lazy(() => import('./pages/StudioPage').then((m) => ({ default: m.StudioPage })));
const RadarPage = lazy(() => import('./pages/RadarPage').then((m) => ({ default: m.RadarPage })));
const MediaEditPage = lazy(() => import('./pages/MediaEditPage').then((m) => ({ default: m.MediaEditPage })));
const PublishPage = lazy(() => import('./pages/PublishPage').then((m) => ({ default: m.PublishPage })));
const AccountsPage = lazy(() => import('./pages/AccountsPage').then((m) => ({ default: m.AccountsPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));

function Shell(): ReactNode {
  const { page, copilotOpen } = useApp();
  const main = (
    <>
      {page === 'home' ? <HomeOverviewPage /> : null}
      {page === 'selfmedia' ? <SelfMediaDataPage /> : null}
      {page === 'discover' ? <DiscoverMaterialsPage /> : null}
      {page === 'news' ? <HotNewsPage /> : null}
      {page === 'creators' ? <TrackedCreatorsPage /> : null}
      {page === 'breakdown' ? <VideoBreakdownPage /> : null}
      {page === 'topics' ? <MyTopicsPage /> : null}
      {page === 'shortcopy' ? <ShortVideoCopyPage /> : null}
      {page === 'frameworks' ? <FrameworksPage /> : null}
      {page === 'research' ? <ResearchPage /> : null}
      {page === 'cards' ? <CardsStudioPage /> : null}
      {page === 'workspace' ? <WorkspacePage /> : null}
      {page === 'studio' ? <StudioPage /> : null}
      {page === 'radar' ? <RadarPage /> : null}
      {page === 'media' ? <MediaEditPage /> : null}
      {page === 'publish' ? <PublishPage /> : null}
      {page === 'wechat' ? <PublishPage mode="wechat" /> : null}
      {page === 'accounts' ? <AccountsPage /> : null}
      {page === 'settings' ? <SettingsPage /> : null}
    </>
  );
  return (
    <Layout
      copilot={
        copilotOpen ? (
          <Suspense fallback={null}>
            <CopilotDrawer />
          </Suspense>
        ) : null
      }
    >
      <Suspense
        fallback={
          <div className="text-sm muted" style={{ padding: 24 }}>
            页面加载中…
          </div>
        }
      >
        {main}
      </Suspense>
    </Layout>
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
