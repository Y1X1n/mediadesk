import type { ReactNode } from 'react';
import { AppProvider, useApp } from './state/AppContext';
import { ToastProvider } from './components/ui/Toast';
import { Layout } from './components/Layout';
import { CopilotDrawer } from './components/CopilotDrawer';
import { HumanActionBanner } from './components/HumanActionBanner';
import { FrameworksPage } from './pages/FrameworksPage';
import { HomeOverviewPage } from './pages/HomeOverviewPage';
import { DiscoverMaterialsPage } from './pages/DiscoverMaterialsPage';
import { HotNewsPage } from './pages/HotNewsPage';
import { TrackedCreatorsPage } from './pages/TrackedCreatorsPage';
import { VideoBreakdownPage } from './pages/VideoBreakdownPage';
import { ShortVideoCopyPage } from './pages/ShortVideoCopyPage';
import { MediaEditPage } from './pages/MediaEditPage';
import { PublishPage } from './pages/PublishPage';
import { AccountsPage } from './pages/AccountsPage';
import { SettingsPage } from './pages/SettingsPage';

function Shell(): ReactNode {
  const { page, copilotOpen } = useApp();
  const main = (
    <>
      <HumanActionBanner />
      {page === 'frameworks' ? <FrameworksPage /> : null}
      {page === 'channels' ? <HomeOverviewPage /> : null}
      {page === 'research' ? <DiscoverMaterialsPage /> : null}
      {page === 'hotspots' ? <HotNewsPage /> : null}
      {page === 'benchmark' ? <TrackedCreatorsPage /> : null}
      {page === 'breakdown' ? <VideoBreakdownPage /> : null}
      {page === 'shortcopy' ? <ShortVideoCopyPage /> : null}
      {page === 'wechat' ? <PublishPage mode="wechat" /> : null}
      {page === 'media' ? <MediaEditPage /> : null}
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
