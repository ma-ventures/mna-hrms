import { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { Download, EllipsisVertical, Share, Smartphone, SquarePlus, X } from 'lucide-react';
import { notificationsApi } from '../../services/notifications.api';
import {
  canPromptInstall,
  isInstalledHere,
  isIos,
  isIosSafari,
  isPhoneOrTablet,
  onInstallChange,
  promptInstall,
} from './pwaInstall';

/** Re-renders when the browser's install offer appears or the app gets installed. */
function useInstallState() {
  const canPrompt = useSyncExternalStore(onInstallChange, canPromptInstall, () => false);
  const installed = useSyncExternalStore(onInstallChange, isInstalledHere, () => false);
  // Phones always get the button (iPhone has no install API, so it shows the steps);
  // desktops only when the browser can actually install.
  const show = !installed && (canPrompt || isPhoneOrTablet());
  return { canPrompt, installed, show };
}

/** Bottom sheet: one-tap install where the browser allows it, otherwise the steps. */
function InstallSheet({ onClose }: { onClose: () => void }) {
  const { canPrompt } = useInstallState();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const install = async () => {
    setBusy(true);
    try {
      await promptInstall();
    } finally {
      setBusy(false);
      onClose();
    }
  };

  const step = (n: number, children: React.ReactNode) => (
    <p className="flex items-center gap-2.5 text-[13px] text-slate-700 dark:text-slate-300">
      <span className="w-5 h-5 rounded-full bg-[#072b53] text-white text-[10px] font-bold flex items-center justify-center shrink-0">
        {n}
      </span>
      <span className="flex items-center gap-1.5 flex-wrap">{children}</span>
    </p>
  );

  return createPortal(
    <div
      className="fixed inset-0 z-[260] flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-sm p-3"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Install the HRMS app"
        onClick={(e) => e.stopPropagation()}
        className="pwa-install w-full max-w-sm rounded-lg bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 shadow-2xl p-5 mb-[env(safe-area-inset-bottom)]"
      >
        <div className="flex items-start gap-3">
          <img src="/pwa/icon-192.png" alt="" className="w-12 h-12 rounded-lg shrink-0 shadow-sm" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold text-slate-900 dark:text-white">Install MA HRMS</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
              Opens from your home screen in one tap, full screen, with notifications.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1 -m-1 rounded-md text-slate-400 hover:text-slate-600 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {canPrompt ? (
          <button
            type="button"
            onClick={install}
            disabled={busy}
            className="mt-4 w-full py-2.5 rounded-lg bg-[#072b53] hover:bg-[#0a3a6e] text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-70"
          >
            <Download className="w-4 h-4" /> Install
          </button>
        ) : (
          <div className="mt-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700 p-3 space-y-2.5">
            {isIos() ? (
              isIosSafari() ? (
                <>
                  {step(1, <>Tap <Share className="w-4 h-4 text-sky-600" aria-label="Share" /> <b>Share</b> in the browser bar</>)}
                  {step(2, <>Choose <SquarePlus className="w-4 h-4" aria-hidden /> <b>Add to Home Screen</b></>)}
                </>
              ) : (
                <p className="text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed">
                  Open this page in <b>Safari</b>, then tap <b>Share</b> → <b>Add to Home Screen</b>.
                </p>
              )
            ) : (
              <>
                {step(1, <>Tap the <EllipsisVertical className="w-4 h-4" aria-label="menu" /> <b>menu</b> in the browser</>)}
                {step(2, <>Choose <b>Install app</b> (or <b>Add to Home screen</b>)</>)}
              </>
            )}
            {!window.isSecureContext && (
              <p className="text-[11px] text-amber-700 dark:text-amber-400 leading-relaxed pt-1">
                This address isn't secure (https), so the browser may only add a shortcut. Use the
                company's https link for the full app.
              </p>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

/**
 * Small "Install app" button. Hidden when HRMS is already running as the app
 * or the app is installed on this device.
 *
 * - `login`: a quiet pill under the sign-in form.
 * - `sidebar`: a row in the sidebar footer; also opens itself when a reminder
 *   notification links to `?install=app` (on phones too, where the sidebar itself is hidden).
 * - `menu`: a full-width button in the phone menu sheet.
 */
export function InstallAppButton({
  variant,
  collapsed = false,
}: {
  variant: 'login' | 'sidebar' | 'menu';
  collapsed?: boolean;
}) {
  const { canPrompt, show } = useInstallState();
  const [sheetOpen, setSheetOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  // Reminder notification → /dashboard?install=app → open the sheet here.
  useEffect(() => {
    if (variant !== 'sidebar') return;
    const params = new URLSearchParams(location.search);
    if (params.get('install') !== 'app') return;
    params.delete('install');
    const search = params.toString();
    navigate({ pathname: location.pathname, search: search ? `?${search}` : '' }, { replace: true });
    if (show) setSheetOpen(true);
  }, [variant, location.pathname, location.search, navigate, show]);

  if (!show) return null;

  const open = async () => {
    // Where the browser offers it, go straight to its install dialog.
    if (canPrompt) {
      await promptInstall();
      return;
    }
    setSheetOpen(true);
  };

  const sheet = sheetOpen && <InstallSheet onClose={() => setSheetOpen(false)} />;

  if (variant === 'login') {
    return (
      <>
        <button
          type="button"
          onClick={open}
          className="mx-auto mt-5 flex items-center gap-2 px-4 py-2 rounded-full border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer transition-colors"
        >
          <Smartphone className="w-3.5 h-3.5 text-[#072b53] dark:text-amber-400" />
          Install the HRMS app
        </button>
        {sheet}
      </>
    );
  }

  if (variant === 'menu') {
    return (
      <>
        <button
          type="button"
          onClick={open}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-[#072b53]/30 dark:border-slate-600 py-3 text-sm font-bold text-[#072b53] dark:text-slate-200 transition-colors cursor-pointer"
        >
          <Smartphone className="w-[18px] h-[18px]" aria-hidden />
          Install app
        </button>
        {sheet}
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={open}
        title={collapsed ? undefined : 'Install the HRMS app'}
        data-tip={collapsed ? 'Install app' : undefined}
        aria-label={collapsed ? 'Install app' : undefined}
        className={`w-full flex items-center ${
          collapsed ? 'justify-center px-2' : 'gap-2 px-3'
        } py-2 rounded-lg text-[11.5px] font-bold border border-dashed border-[#072b53]/25 dark:border-slate-600 text-[#072b53] dark:text-slate-200 hover:bg-[#072b53]/5 dark:hover:bg-slate-800 transition-colors cursor-pointer`}
      >
        <Smartphone className="w-3.5 h-3.5 shrink-0" />
        {!collapsed && <span className="truncate">Install app</span>}
      </button>
      {sheet}
    </>
  );
}

const REMINDER_CHECK_KEY = 'hrms-install-reminder-checked';

/**
 * On a phone browser (app not installed), asks the server once a day whether an
 * "install the app" reminder is due; the server sends one every
 * APP_INSTALL_REMINDER_DAYS, and it arrives like any other notification.
 */
export function useInstallReminder(userId: string | undefined) {
  useEffect(() => {
    if (!userId || !isPhoneOrTablet() || isInstalledHere()) return;
    const key = `${REMINDER_CHECK_KEY}:${userId}`;
    const today = new Date().toDateString();
    if (localStorage.getItem(key) === today) return;
    // Let the greeting and the first notification fetch go first.
    const t = window.setTimeout(() => {
      if (isInstalledHere()) return;
      localStorage.setItem(key, today);
      void notificationsApi.appInstallReminder().catch(() => localStorage.removeItem(key));
    }, 15000);
    return () => window.clearTimeout(t);
  }, [userId]);
}
