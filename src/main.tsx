import { Component, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

function applyInitialTheme(): void {
  try {
    const saved = JSON.parse(localStorage.getItem('p2pmesh2') || '{}') as { dark?: unknown };
    const dark =
      typeof saved.dark === 'boolean'
        ? saved.dark
        : window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.classList.toggle('dark', dark);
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
      <div className="min-h-dvh w-full flex items-center justify-center p-6 bg-[#F6F7F8] text-zinc-950 dark:bg-[#090A0C] dark:text-[#F4F5F7]">
        <div className="w-full max-w-md rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111216] p-6 shadow-sm">
          <h1 className="font-display text-lg font-semibold tracking-tight">
            Something went wrong
          </h1>
          <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
            The app hit an unexpected error while loading. Reloading usually fixes it.
          </p>
          <p className="mt-3 rounded-lg bg-zinc-100 dark:bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-700 dark:text-zinc-300 break-words">
            {this.state.error.message || String(this.state.error)}
          </p>
          <div className="mt-5 flex items-center gap-2">
            <button
              type="button"
              onClick={this.handleReload}
              className="h-9 px-4 rounded-xl bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white text-xs font-medium cursor-pointer"
            >
              Reload
            </button>
            <button
              type="button"
              onClick={this.handleResetAndReload}
              className="h-9 px-4 rounded-xl border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900 text-xs font-medium cursor-pointer"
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
