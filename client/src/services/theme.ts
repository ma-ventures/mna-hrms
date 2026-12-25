import { useState, useEffect } from 'react';
import { flushSync } from 'react-dom';

export type Theme = 'light' | 'dark';

export function getInitialTheme(): Theme {
  const saved = localStorage.getItem('mna_theme') as Theme | null;
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** Same colours as the top bar (bg-white / dark:bg-[#0f172a]), so the phone's status bar runs into it. */
const STATUS_BAR = { light: '#ffffff', dark: '#0f172a' } as const;
/** The launch screen's navy (#app-splash in index.html). */
const SPLASH_NAVY = '#072b53';

/**
 * Colours the phone's status bar (the strip with the clock and signal) to match the app:
 * navy while the launch screen is up, then the top bar's white, or dark in dark mode.
 */
export function syncStatusBar() {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) return;
  const splash = document.getElementById('app-splash');
  const splashUp = !!splash && !splash.classList.contains('is-hidden') && getComputedStyle(splash).display !== 'none';
  const dark = document.documentElement.classList.contains('dark');
  // A page with a navy top (the login) asks for a navy bar with data-status-bar="navy".
  const navyPage = document.documentElement.dataset.statusBar === 'navy';
  meta.content = splashUp || navyPage ? SPLASH_NAVY : STATUS_BAR[dark ? 'dark' : 'light'];
}

export function applyTheme(theme: Theme) {
  if (theme === 'dark') {
    document.documentElement.classList.add('dark');
  } else {
    document.documentElement.classList.remove('dark');
  }
  localStorage.setItem('mna_theme', theme);
  syncStatusBar();
}

let switches = 0;

/**
 * Changes the theme for the whole page at once. Elements have colour transitions of different
 * lengths (the sidebar 0.3s, most of the page none), so on their own they would change one after
 * another. `theme-switching` turns those off, and the browser fades the finished page in instead.
 */
function switchTheme(theme: Theme, render: () => void) {
  const root = document.documentElement;
  const id = ++switches;
  const done = () => {
    // A second click during the fade keeps the class until its own fade ends.
    if (id === switches) root.classList.remove('theme-switching');
  };
  const swap = () => {
    applyTheme(theme);
    flushSync(render);
  };

  root.classList.add('theme-switching');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (typeof document.startViewTransition === 'function' && !reducedMotion) {
    const transition = document.startViewTransition(swap);
    transition.ready.catch(() => {}); // rejects when a second click skips this fade
    transition.finished.then(done, done);
  } else {
    swap();
    // Two frames: the new colours are on screen before transitions come back.
    requestAnimationFrame(() => requestAnimationFrame(done));
  }
}

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(getInitialTheme);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const toggleTheme = () => {
    const next = theme === 'light' ? 'dark' : 'light';
    switchTheme(next, () => setTheme(next));
  };

  return { theme, isDark: theme === 'dark', toggleTheme };
}
