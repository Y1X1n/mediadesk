import './api/bridge';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import './styles/tokens.css';
import './styles/app.css';
import './styles/shell.css';
import './styles/overview.css';
import './styles/frameworks.css';
import './styles/writer.css';
import './styles/studio.css';
import './styles/editorial.css';
import './styles/foundation/layout-system.css';

const container = document.getElementById('root');
if (container === null) {
  throw new Error('渲染入口缺失 #root');
}

createRoot(container).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
