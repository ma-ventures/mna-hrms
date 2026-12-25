import { useState, useEffect } from 'react';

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

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(getInitialTheme);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  };

  return { theme, isDark: theme === 'dark', toggleTheme };
}
