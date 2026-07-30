import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { installTestBridge } from './state/test-bridge';

const container = document.getElementById('root');
if (!container) throw new Error('Root element missing from index.html');

// The end-to-end suite runs against the production bundle, so the bridge ships
// with it. See `test-bridge.ts` for why that is a deliberate choice.
installTestBridge();

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
