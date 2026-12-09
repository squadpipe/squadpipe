import React from 'react';
import ReactDOM from 'react-dom/client';
import { MotionConfig } from 'framer-motion';
import '@fontsource-variable/inter';
import App from './App';
import { ErrorBoundary } from './components/shared/ErrorBoundary';
import { registerVitePreloadRecovery } from './utils/lazyRetry';
import './styles/index.css';

registerVitePreloadRecovery();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MotionConfig reducedMotion="user">
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </MotionConfig>
  </React.StrictMode>
);

