import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { Loader2, RefreshCw, X } from 'lucide-react';
import { LoadingScreen } from '../ui/LoadingScreen';
import { checkForAppUpdate, checkForAppUpdateSoon, setAppRegistration } from './appUpdate';
import { notifySuccess } from '../../services/toast';

/** Re-check for a new version every 10 minutes while the app stays open (and on coming back to it). */
const UPDATE_CHECK_MS = 10 * 60 * 1000;
/** Set just before the update reload, read once on the next load to confirm it worked. */
const UPDATED_FLAG = 'pwa-update-done';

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
      // A tab left open over a deploy: switching back to it (or to the installed app) checks again.
      const onBack = () => {
        if (document.visibilityState === 'visible') checkForAppUpdateSoon();
      };
      document.addEventListener('visibilitychange', onBack);
      window.addEventListener('focus', onBack);
      window.addEventListener('online', onBack);
    },
  });

  const [reloading, setReloading] = useState(false);

  // After the update reload, confirm it with a small success pill (set just before reloading).
  useEffect(() => {
    if (sessionStorage.getItem(UPDATED_FLAG)) {
      sessionStorage.removeItem(UPDATED_FLAG);
      notifySuccess('Update completed successfully');
    }
  }, []);

  // "Reload now": the button shows it is working, the page fades to the loading screen, then
  // the new version takes over (the app opens on that same loading screen, so no hard flash).
  const reloadNow = () => {
    if (reloading) return;
    setReloading(true);
    sessionStorage.setItem(UPDATED_FLAG, '1');
    const fade = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 450;
    window.setTimeout(() => {
      void updateServiceWorker(true);
      // If the new version doesn't take over on its own, reload anyway.
      window.setTimeout(() => window.location.reload(), 6000);
    }, fade);
  };

  if (!needRefresh) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="pwa-update fixed bottom-[calc(1rem+var(--mobile-nav-h,0px)+env(safe-area-inset-bottom))] right-4 left-4 sm:left-auto sm:w-80 z-[200] flex items-start gap-3 p-4 rounded-lg bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 shadow-2xl"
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
            onClick={reloadNow}
            disabled={reloading}
            aria-busy={reloading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#072b53] hover:bg-[#0a3a6e] text-white text-xs font-semibold cursor-pointer disabled:cursor-wait disabled:opacity-90"
          >
            {reloading && <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" aria-hidden />}
            {reloading ? 'Reloading…' : 'Reload now'}
          </button>
          <button
            type="button"
            disabled={reloading}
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
        disabled={reloading}
        aria-label="Dismiss"
        className="p-1 -m-1 rounded-md text-slate-400 hover:text-slate-600 cursor-pointer"
      >
        <X className="w-4 h-4" />
      </button>
      {reloading &&
        createPortal(
          <div className="app-reload-fade fixed inset-0 z-[300]">
            <LoadingScreen label="Updating HRMS" />
          </div>,
          document.body,
        )}
    </div>
  );
}
