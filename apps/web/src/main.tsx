import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles/theme.css';
import { App } from './App';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root container #root not found');
}

createRoot(rootEl).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  const isElectronDesktop = Boolean(window.learningOSDesktop?.isDesktop);
  if (isElectronDesktop) {
    // Ensure Electron desktop mode is never hijacked by any previously registered service worker
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .catch(() => undefined);
  } else if (import.meta.env.PROD) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // Non-HTTPS LAN origins or private browsing may disallow SW registration
      });
    });
  }
}
