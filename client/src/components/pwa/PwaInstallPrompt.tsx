import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Download, Share, SquarePlus, X } from 'lucide-react';

/**
 * Asks phone users to install the HRMS app.
 *
 * - Android (Chrome / Edge / Samsung Internet): the browser fires
 *   `beforeinstallprompt`; we hold on to it and show our own card with an
 *   Install button that opens the native install dialog.
 * - iPhone / iPad (Safari): there is no install API, so the card shows the
 *   two steps (Share → Add to Home Screen).
 *
 * Never shown on desktop, on the sign-in pages (it would cover the form; it
 * appears right after signing in instead), when already installed, or for
 * 7 days after "Not now". Browsers only allow installing over HTTPS (or localhost).
 */

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'hrms-install-dismissed-at';
const DISMISS_DAYS = 7;
const SHOW_DELAY_MS = 2500;

// The event can fire before React mounts, so catch it at module load.
let deferredPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // stop Chrome's own mini-infobar; we show our card instead
    deferredPrompt = e as BeforeInstallPromptEvent;
    listeners.forEach((fn) => fn());
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    listeners.forEach((fn) => fn());
  });
}

const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

const isPhoneOrTablet = () =>
  /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
  // iPadOS reports itself as a Mac; tell it apart by touch support.
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const isIos = () =>
  /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// Only Safari can add to the home screen on iOS < 16.4; other iOS browsers
// (CriOS, FxiOS, EdgiOS) get the Safari hint.
const isIosSafari = () => isIos() && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(navigator.userAgent);

const recentlyDismissed = () => {
  const at = Number(localStorage.getItem(DISMISS_KEY) || 0);
  return at > 0 && Date.now() - at < DISMISS_DAYS * 24 * 60 * 60 * 1000;
};

/** Routes where the card would get in the way of signing in. */
const HIDDEN_ON = /^\/(login|reset|forgot|auth)(\/|$)/i;

export function PwaInstallPrompt() {
  const { pathname } = useLocation();
  const [mode, setMode] = useState<'android' | 'ios' | null>(null);
  const [closing, setClosing] = useState(false);
  // Step aside while the notifications panel, a greeting card or the tour is on screen.
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const BUSY = '.notif-panel, .notif-popup, [aria-label="Portal tour"]';
    const check = () => setBusy(Boolean(document.querySelector(BUSY)));
    check();
    const obs = new MutationObserver(check);
    obs.observe(document.body, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!isPhoneOrTablet() || isStandalone() || recentlyDismissed()) return;

    let timer: number | undefined;
    const evaluate = () => {
      window.clearTimeout(timer);
      if (isStandalone()) return setMode(null);
      const next = deferredPrompt ? 'android' : isIos() ? 'ios' : null;
      if (!next) return setMode(null);
      // Small delay so the card doesn't fight the page's own entrance animations.
      timer = window.setTimeout(() => setMode(next), SHOW_DELAY_MS);
    };

    evaluate();
    listeners.add(evaluate);
    return () => {
      listeners.delete(evaluate);
      window.clearTimeout(timer);
    };
  }, []);

  const close = (remember: boolean) => {
    if (remember) localStorage.setItem(DISMISS_KEY, String(Date.now()));
    setClosing(true);
    window.setTimeout(() => {
      setMode(null);
      setClosing(false);
    }, 200);
  };

  const install = async () => {
    if (!deferredPrompt) return close(false);
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    deferredPrompt = null; // a prompt can only be used once
    close(outcome === 'dismissed');
  };

  if (!mode || busy || HIDDEN_ON.test(pathname)) return null;

  return (
    <div
      role="dialog"
      aria-label="Install the HRMS app"
      className={`pwa-install fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-[190] mx-auto max-w-md rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 shadow-[0_18px_50px_-12px_rgba(2,12,27,0.45)] p-4 ${closing ? 'pwa-install-out' : ''}`}
    >
      <div className="flex items-start gap-3">
        <img src="/pwa/icon-192.png" alt="" className="w-12 h-12 rounded-xl shrink-0 shadow-sm" />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-bold text-slate-900 dark:text-white">Install MA HRMS</p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
            Open the portal from your home screen in one tap, full screen and faster.
          </p>
        </div>
        <button
          type="button"
          onClick={() => close(true)}
          aria-label="Close"
          className="p-1 -m-1 rounded-md text-slate-400 hover:text-slate-600 cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {mode === 'android' ? (
        <div className="flex gap-2 mt-4">
          <button
            type="button"
            onClick={() => close(true)}
            className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
          >
            Not now
          </button>
          <button
            type="button"
            onClick={install}
            className="flex-1 py-2.5 rounded-xl bg-[#072b53] hover:bg-[#0a3a6e] text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
          >
            <Download className="w-4 h-4" /> Install
          </button>
        </div>
      ) : (
        <div className="mt-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700 p-3 space-y-2.5">
          {isIosSafari() ? (
            <>
              <p className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300">
                <span className="w-5 h-5 rounded-full bg-[#072b53] text-white text-[10px] font-bold flex items-center justify-center shrink-0">1</span>
                Tap <Share className="w-4 h-4 text-sky-600 shrink-0" aria-label="Share" /> <b>Share</b> in the browser bar
              </p>
              <p className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300">
                <span className="w-5 h-5 rounded-full bg-[#072b53] text-white text-[10px] font-bold flex items-center justify-center shrink-0">2</span>
                Choose <SquarePlus className="w-4 h-4 text-slate-600 dark:text-slate-300 shrink-0" aria-hidden /> <b>Add to Home Screen</b>
              </p>
            </>
          ) : (
            <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              Open this page in <b>Safari</b>, then tap <b>Share</b> → <b>Add to Home Screen</b>.
            </p>
          )}
          <button
            type="button"
            onClick={() => close(true)}
            className="w-full pt-1 text-xs font-semibold text-slate-500 hover:text-slate-700 cursor-pointer"
          >
            Not now
          </button>
        </div>
      )}
    </div>
  );
}
