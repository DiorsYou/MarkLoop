import './lib/polyfills';
import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles/theme.css';
import { App } from './App';
import { setStoredServerBaseUrl } from './lib/api';
import { isCapacitorNativeApp, isDesktopApp } from './lib/desktop';
import { getStoredLocale, tOs } from './lib/i18nCore';

interface ErrorBoundaryState {
  error: Error | null;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error): void {
    // Keep error captured cleanly for recovery UI without blanking #root
    void error;
  }

  private handleResetServerUrl = () => {
    setStoredServerBaseUrl(null);
    window.location.reload();
  };

  private handleReload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.error) {
      const locale = getStoredLocale();
      const message = this.state.error.message || String(this.state.error);
      return (
        <div className="sketch-paper min-h-dvh w-full flex items-center justify-center p-4">
          <div className="ink-box max-w-md w-full p-5 space-y-3 bg-[var(--bg-surface)]">
            <h1 className="text-base font-black tracking-tight">
              {tOs(locale, 'errorBoundary.title')}
            </h1>
            <p className="text-xs font-bold leading-relaxed text-[var(--ink-soft)]">
              {tOs(locale, 'errorBoundary.desc')}
            </p>
            <pre className="rounded-lg border-[1.5px] border-[var(--ink)] fill-coral p-2.5 text-[11px] font-mono whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
              {message}
            </pre>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={this.handleResetServerUrl}
                className="ink-btn fill-cream px-3 py-1.5 text-xs"
              >
                {tOs(locale, 'errorBoundary.resetServerBtn')}
              </button>
              <button
                type="button"
                onClick={this.handleReload}
                className="ink-btn fill-mint px-3 py-1.5 text-xs"
              >
                {tOs(locale, 'errorBoundary.reloadBtn')}
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root container #root not found');
}

createRoot(rootEl).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </React.StrictMode>,
);

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  const isNativeContainer = isDesktopApp() || isCapacitorNativeApp();
  if (isNativeContainer) {
    // Never hijack Electron desktop or Capacitor native WebViewLocalServer with a service worker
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
