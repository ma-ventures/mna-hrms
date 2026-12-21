import { useRegisterSW } from 'virtual:pwa-register/react';
import { RefreshCw, X } from 'lucide-react';
import { checkForAppUpdate, setAppRegistration } from './appUpdate';

/** Re-check for a new version every hour while the app stays open. */
const UPDATE_CHECK_MS = 60 * 60 * 1000;

/**
 * Registers the service worker and, when a new version has been deployed,
 * shows a small card asking the user to reload (never reloads on its own).
 */
export function PwaUpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      setAppRegistration(registration);
      window.setInterval(checkForAppUpdate, UPDATE_CHECK_MS);
    },
  });

  if (!needRefresh) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="pwa-update fixed bottom-4 right-4 left-4 sm:left-auto sm:w-80 z-[200] flex items-start gap-3 p-4 rounded-lg bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 shadow-2xl"
    >
      <div className="w-9 h-9 rounded-lg bg-[#072b53]/10 dark:bg-sky-400/10 text-[#072b53] dark:text-sky-300 flex items-center justify-center shrink-0">
        <RefreshCw className="w-4 h-4" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-bold text-slate-900 dark:text-white">Update available</p>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
          A new version of the HRMS portal is ready. Save your work, then reload.
        </p>
        <div className="flex gap-2 mt-3">
          <button
            type="button"
            onClick={() => updateServiceWorker(true)}
            className="px-3 py-1.5 rounded-lg bg-[#072b53] hover:bg-[#0a3a6e] text-white text-xs font-semibold cursor-pointer"
          >
            Reload now
          </button>
          <button
            type="button"
            onClick={() => setNeedRefresh(false)}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            Later
          </button>
        </div>
      </div>
      <button
        type="button"
        onClick={() => setNeedRefresh(false)}
        aria-label="Dismiss"
        className="p-1 -m-1 rounded-md text-slate-400 hover:text-slate-600 cursor-pointer"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
