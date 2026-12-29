import { Component, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { applyPaletteToDocument, DEFAULT_CUSTOM_COLOR, normalizeHexColor } from './theme';
import type { MaterialPalette } from './types';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  if (
    import.meta.env.PROD &&
    (window.location.protocol === 'https:' ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1')
  ) {
    registerSW({ immediate: true });
  } else if (!import.meta.env.PROD) {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => {
        for (const reg of regs) {
          void reg.unregister();
        }
      })
      .catch(() => {});
  }
}

function applyInitialTheme(): void {
  try {
    const saved = JSON.parse(localStorage.getItem('p2pmesh2') || '{}') as {
      dark?: unknown;
      palette?: unknown;
      customColor?: unknown;
    };
    const dark =
      typeof saved.dark === 'boolean'
        ? saved.dark
        : window.matchMedia('(prefers-color-scheme: dark)').matches;
    const validPalettes: MaterialPalette[] = ['indigo', 'teal', 'sage', 'coral', 'plum', 'custom'];
    const palette: MaterialPalette =
      typeof saved.palette === 'string' && validPalettes.includes(saved.palette as MaterialPalette)
        ? (saved.palette as MaterialPalette)
        : 'indigo';
    const customColor = normalizeHexColor(saved.customColor) || DEFAULT_CUSTOM_COLOR;
    applyPaletteToDocument(palette, dark, customColor);
  } catch {
    // Ignore storage or matchMedia errors
  }
}

interface ErrorBoundaryState {
  error: Error | null;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('P2P Room failed to render:', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleResetAndReload = () => {
    try {
      localStorage.removeItem('p2pmesh2');
      sessionStorage.clear();
    } catch {
      // Ignore storage errors
    }
    window.location.reload();
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="min-h-dvh w-full flex items-center justify-center p-6 bg-[var(--m3-surface)] text-[var(--m3-on-surface)]">
        <div className="w-full max-w-md rounded-[28px] border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-card)] p-6 m3-elevated">
          <h1 className="font-display text-lg font-semibold tracking-tight">
            Something went wrong
          </h1>
          <p className="mt-2 text-sm text-[var(--m3-on-surface-variant)]">
            The app hit an unexpected error while loading. Reloading usually fixes it.
          </p>
          <p className="mt-3 rounded-xl bg-[var(--m3-surface-low)] border border-[var(--m3-outline-variant)] px-3 py-2 font-mono text-xs text-[var(--m3-on-surface)] break-words">
            {this.state.error.message || String(this.state.error)}
          </p>
          <div className="mt-5 flex items-center gap-2">
            <button
              type="button"
              onClick={this.handleReload}
              className="h-9 px-4 rounded-xl m3-fab text-xs font-medium cursor-pointer"
            >
              Reload
            </button>
            <button
              type="button"
              onClick={this.handleResetAndReload}
              className="h-9 px-4 rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] text-[var(--m3-on-surface)] m3-state text-xs font-medium cursor-pointer"
            >
              Reset settings &amp; reload
            </button>
          </div>
        </div>
      </div>
    );
  }
}

applyInitialTheme();

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>,
);
