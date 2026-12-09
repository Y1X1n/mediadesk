import type { ReactNode } from 'react';
import { AppProvider, useApp } from './state/AppContext';
import { ToastProvider } from './components/ui/Toast';
import { Layout } from './components/Layout';
import { CopilotDrawer } from './components/CopilotDrawer';
import { WorkspacePage } from './pages/WorkspacePage';
import { StudioPage } from './pages/StudioPage';
import { RadarPage } from './pages/RadarPage';
import { MediaEditPage } from './pages/MediaEditPage';
import { PublishPage } from './pages/PublishPage';
import { AccountsPage } from './pages/AccountsPage';
import { SettingsPage } from './pages/SettingsPage';

function Shell(): ReactNode {
  const { page, copilotOpen } = useApp();
  const mainColumn = (
    <main className="main-column">
      {page === 'workspace' ? <WorkspacePage /> : null}
      {page === 'studio' ? <StudioPage /> : null}
      {page === 'radar' ? <RadarPage /> : null}
      {page === 'media' ? <MediaEditPage /> : null}
      {page === 'publish' ? <PublishPage /> : null}
      {page === 'accounts' ? <AccountsPage /> : null}
      {page === 'settings' ? <SettingsPage /> : null}
    </main>
  );
  return (
    <Layout>
      {mainColumn}
      {copilotOpen ? <CopilotDrawer /> : null}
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
