import type { ReactNode } from 'react';
import { AppProvider, useApp } from './state/AppContext';
import { ToastProvider } from './components/ui/Toast';
import { Layout } from './components/Layout';
import { CopilotDrawer } from './components/CopilotDrawer';
import { HomeOverviewPage } from './pages/HomeOverviewPage';
import { SelfMediaDataPage } from './pages/SelfMediaDataPage';
import { DiscoverMaterialsPage } from './pages/DiscoverMaterialsPage';
import { HotNewsPage } from './pages/HotNewsPage';
import { TrackedCreatorsPage } from './pages/TrackedCreatorsPage';
import { VideoBreakdownPage } from './pages/VideoBreakdownPage';
import { MyTopicsPage } from './pages/MyTopicsPage';
import { ShortVideoCopyPage } from './pages/ShortVideoCopyPage';
import { FrameworksPage } from './pages/FrameworksPage';
import { ResearchPage } from './pages/ResearchPage';
import { CardsStudioPage } from './pages/CardsStudioPage';
import { WorkspacePage } from './pages/WorkspacePage';
import { StudioPage } from './pages/StudioPage';
import { RadarPage } from './pages/RadarPage';
import { MediaEditPage } from './pages/MediaEditPage';
import { PublishPage } from './pages/PublishPage';
import { AccountsPage } from './pages/AccountsPage';
import { SettingsPage } from './pages/SettingsPage';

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
  return <Layout copilot={copilotOpen ? <CopilotDrawer /> : null}>{main}</Layout>;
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
