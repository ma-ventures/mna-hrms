/**
 * App-vs-browser detection and the browser's install prompt, shared by the
 * "Install app" buttons and the install reminder.
 *
 * Imported from main.tsx so `beforeinstallprompt` is caught even if it fires
 * before React mounts. Browsers only allow installing over HTTPS (or localhost).
 */

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** Set once this device has the app (installed here, or opened as the app). */
const INSTALLED_KEY = 'hrms-app-installed';

let deferredPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

/** True when HRMS is running as the installed app (home-screen icon), not in a browser tab. */
export const isStandalone = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true);

export const isPhoneOrTablet = () =>
  /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
  // iPadOS reports itself as a Mac; tell it apart by touch support.
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export const isIos = () =>
  /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** Only Safari can add to the home screen on older iOS; other iOS browsers get the Safari hint. */
export const isIosSafari = () => isIos() && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(navigator.userAgent);

/** The app is on this device (it may still be opened in a browser tab now and then). */
export const isInstalledHere = () => isStandalone() || localStorage.getItem(INSTALLED_KEY) === '1';

export const canPromptInstall = () => deferredPrompt !== null;

export function onInstallChange(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Opens the browser's own install dialog. Resolves to true if the user installed. */
export async function promptInstall(): Promise<boolean> {
  const evt = deferredPrompt;
  if (!evt) return false;
  deferredPrompt = null; // a prompt can only be used once
  emit();
  await evt.prompt();
  const { outcome } = await evt.userChoice;
  if (outcome === 'accepted') localStorage.setItem(INSTALLED_KEY, '1');
  emit();
  return outcome === 'accepted';
}

if (typeof window !== 'undefined') {
  // Lets CSS tell the two apart too: html[data-display="app"].
  document.documentElement.dataset.display = isStandalone() ? 'app' : 'browser';
  if (isStandalone()) localStorage.setItem(INSTALLED_KEY, '1');

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // no mini-infobar; our "Install app" buttons use it instead
    deferredPrompt = e as BeforeInstallPromptEvent;
    // The browser only offers this when the app is NOT installed, so clear a stale flag
    // (e.g. the user uninstalled it).
    localStorage.removeItem(INSTALLED_KEY);
    emit();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    localStorage.setItem(INSTALLED_KEY, '1');
    emit();
  });
}
