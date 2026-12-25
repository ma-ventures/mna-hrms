import { useEffect, useState } from 'react';
import { syncStatusBar } from '../../services/theme';

/** Longest the launch screen may stay, even if something keeps the app loading. */
const MAX_SPLASH_MS = 8000;
/**
 * Shortest time (from app start) the launch screen stays, so a fast sign-in check doesn't
 * make it flash for a split second after the phone's own launch screen.
 */
const MIN_SPLASH_MS = 1400; // the welcome has just finished appearing (~1.1 s)

let hidden = false;
const waiting: Array<() => void> = [];

/** Whether the launch screen is on screen (installed app, or ?splash-preview in development). */
export function isAppSplashVisible(): boolean {
  if (hidden && !preview) return false;
  const el = document.getElementById('app-splash');
  return !!el && getComputedStyle(el).display !== 'none';
}

/**
 * Runs `fn` now, or once the launch screen has gone (e.g. notification pop-ups, so they
 * slide in over the app instead of over, or under, the launch screen).
 */
export function afterAppSplash(fn: () => void) {
  if (isAppSplashVisible()) waiting.push(fn);
  else fn();
}

/**
 * Development only: open the app with ?splash-preview to see the launch screen in a normal
 * browser tab (it's otherwise shown only in the installed app). It behaves as in the app,
 * but stays at least PREVIEW_MIN_MS so it can be seen; ?splash-preview=hold keeps it up
 * (tap to replay).
 */
const previewParam = import.meta.env.DEV ? new URLSearchParams(window.location.search).get('splash-preview') : null;
const preview = previewParam === 'hold';
const PREVIEW_MIN_MS = 1400;
const previewUntil = previewParam !== null ? performance.now() + PREVIEW_MIN_MS : 0;
if (previewParam !== null) {
  const el = document.getElementById('app-splash');
  if (el) {
    el.style.display = 'flex';
    if (preview) {
      el.title = 'Splash preview: tap to replay';
      el.addEventListener('click', () => window.location.reload());
    }
  }
}

/**
 * Fades out and removes the installed app's launch screen (#app-splash in index.html).
 * Called once the sign-in has been checked; safe to call more than once.
 */
export function hideAppSplash() {
  if (hidden || preview) return;
  const wait = Math.max(previewUntil, MIN_SPLASH_MS) - performance.now();
  if (wait > 0) {
    window.setTimeout(hideAppSplash, wait);
    return;
  }
  hidden = true;
  const el = document.getElementById('app-splash');
  if (!el) {
    waiting.splice(0).forEach((fn) => fn());
    return;
  }
  el.classList.add('is-hidden');
  syncStatusBar();
  // Waiting work (pop-ups, the login's typing) starts part-way through the fade, so it
  // plays as the app comes into view rather than behind the launch screen.
  window.setTimeout(() => waiting.splice(0).forEach((fn) => fn()), 300);
  window.setTimeout(() => el.remove(), 650); // after the fade-out (#app-splash.is-hidden)
}

// Never leave it up for good.
if (!preview) window.setTimeout(hideAppSplash, MAX_SPLASH_MS);

/** False while the launch screen is up; true once it starts going (or if there is none). */
export function useAppSplashGone(): boolean {
  const [gone, setGone] = useState(() => !isAppSplashVisible());
  useEffect(() => {
    if (gone) return;
    let live = true;
    afterAppSplash(() => live && setGone(true));
    return () => {
      live = false;
    };
  }, [gone]);
  return gone;
}
