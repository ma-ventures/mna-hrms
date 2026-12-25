import { useState, useEffect } from 'react';
import { flushSync } from 'react-dom';

export type Theme = 'light' | 'dark';

export function getInitialTheme(): Theme {
  const saved = localStorage.getItem('mna_theme') as Theme | null;
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyTheme(theme: Theme) {
  if (theme === 'dark') {
    document.documentElement.classList.add('dark');
  } else {
    document.documentElement.classList.remove('dark');
  }
  localStorage.setItem('mna_theme', theme);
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
