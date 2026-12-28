import { Component, type ErrorInfo, type ReactNode } from 'react';
import { House, RefreshCw, TriangleAlert, WifiOff } from 'lucide-react';
import { hideAppSplash } from '../pwa/appSplash';
import { PageLoading } from '../ui/PageLoading';

/** When the page last reloaded itself over a missing page file, so it can't keep reloading. */
const AUTO_RELOAD_KEY = 'mna_auto_reload_at';
const AUTO_RELOAD_GAP_MS = 60_000;

/** Pages for people without an account: no way to the dashboard is offered there. */
const PUBLIC_PATHS = ['/login', '/walk-in', '/verify-id'];

/** A page's own file did not download: no connection, or a new version has replaced it (each browser words it differently). */
const isMissingFile = (error: Error) =>
  /dynamically imported module|importing a module script failed|unable to preload css|not a valid javascript mime type/i.test(
    error.message,
  );

/** True once per minute at most. Never when storage is blocked, as the last reload can't be remembered then. */
function mayAutoReload(): boolean {
  try {
    const last = Number(sessionStorage.getItem(AUTO_RELOAD_KEY) ?? 0);
    if (Date.now() - last < AUTO_RELOAD_GAP_MS) return false;
    sessionStorage.setItem(AUTO_RELOAD_KEY, String(Date.now()));
    return true;
  } catch {
    return false;
  }
}

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Covers the whole screen: for errors outside the page's content area. */
  fullScreen?: boolean;
}

interface ErrorBoundaryState {
  error: Error | null;
  reloading: boolean;
}

/**
 * Shows a "Something went wrong" message instead of a blank screen when a page fails.
 * After a new version is deployed, an open tab can ask for a page file that is gone:
 * the app then reloads by itself, once. (React only offers this as a class component.)
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null, reloading: false };

  static getDerivedStateFromError(thrown: unknown): Partial<ErrorBoundaryState> {
    return { error: thrown instanceof Error ? thrown : new Error(String(thrown)) };
  }

  componentDidCatch(thrown: unknown, info: ErrorInfo) {
    console.error('Page error:', thrown, info.componentStack);
    // The installed app's launch screen would otherwise cover the message.
    hideAppSplash();
    if (thrown instanceof Error && isMissingFile(thrown) && navigator.onLine && mayAutoReload()) {
      this.setState({ reloading: true });
      window.location.reload();
    }
  }

  render() {
    const { error, reloading } = this.state;
    const { children, fullScreen } = this.props;
    if (!error) return children;
    if (reloading) return <PageLoading />;

    const missingFile = isMissingFile(error);
    const Icon = missingFile ? WifiOff : TriangleAlert;
    const path = window.location.pathname;
    const showHome = path !== '/dashboard' && !PUBLIC_PATHS.some((p) => path.startsWith(p));

    return (
      <div
        role="alert"
        className={`flex items-center justify-center p-5 ${
          fullScreen ? 'min-h-dvh bg-slate-50 dark:bg-[#0b1120]' : 'min-h-[60dvh]'
        }`}
      >
        <div className="w-full max-w-md rounded-lg bg-white dark:bg-[#0f172a] border border-slate-200/80 dark:border-slate-800 shadow-xs p-6 sm:p-8 text-center">
          <span className="mx-auto w-14 h-14 rounded-full bg-amber-500/10 text-amber-500 flex items-center justify-center">
            <Icon className="w-7 h-7" aria-hidden />
          </span>
          <h2 className="mt-4 text-lg font-bold text-slate-900 dark:text-white">
            {missingFile ? 'This page could not load' : 'Something went wrong'}
          </h2>
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
            {missingFile
              ? 'Check your internet connection, then reload the page.'
              : 'This page ran into a problem. Reload it to try again. If it keeps happening, please tell your HR or admin.'}
          </p>
          {import.meta.env.DEV && (
            <pre className="mt-4 max-h-32 overflow-auto rounded-lg bg-slate-100 dark:bg-slate-900 p-3 text-left text-xs text-rose-600 dark:text-rose-400 whitespace-pre-wrap">
              {error.message}
            </pre>
          )}
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#072b53] hover:bg-[#0a3a6e] text-white text-sm font-semibold cursor-pointer transition-colors"
            >
              <RefreshCw className="w-4 h-4" aria-hidden /> Reload page
            </button>
            {/* A full page load, not a router link: it also clears whatever state caused the error. */}
            {showHome && (
              <a
                href="/dashboard"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <House className="w-4 h-4" aria-hidden /> Go to dashboard
              </a>
            )}
          </div>
        </div>
      </div>
    );
  }
}
