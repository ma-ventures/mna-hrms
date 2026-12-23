import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { requestAnimatedRefresh } from '../../hooks/usePullToRefresh';
import { invalidateHttpCache } from '../../services/httpClient';
import { checkForAppUpdate } from '../pwa/appUpdate';

/** One turn of Tailwind's `animate-spin` (1s linear infinite). */
const SPIN_MS = 1000;
/** Phones run the Refresh button with the pull-to-refresh animation. */
const PHONE_QUERY = '(max-width: 639px)';

/**
 * Wraps a page's reload function for its Refresh button.
 *
 * - `refreshing` stays true until the reload settles AND the icon has finished
 *   a whole turn, so a fast API never makes the spin flash or stop mid-rotation.
 * - Clicks while a refresh is running are ignored.
 * - Always fetches fresh data (clears the short GET cache) and checks for a new app version.
 * - Errors are swallowed here: the page's own loader already reports them.
 * - On phones it plays the pull-to-refresh animation (page slides down, "Refreshing…",
 *   blur and glow, then "Updated") around the same reload.
 */
export function useRefresh(reload: () => unknown) {
  const [refreshing, setRefreshing] = useState(false);
  const reloadRef = useRef(reload);
  const busy = useRef(false);
  const mounted = useRef(true);

  // Keep the latest loader (it closes over the page's current filters/page).
  useLayoutEffect(() => {
    reloadRef.current = reload;
  });

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setRefreshing(true);
    // A refresh always fetches fresh data (not the short-lived GET cache) and checks
    // whether a new version of the app has been deployed.
    invalidateHttpCache();
    checkForAppUpdate();
    const started = Date.now();
    try {
      const animated = window.matchMedia(PHONE_QUERY).matches
        ? requestAnimatedRefresh(() => reloadRef.current())
        : null;
      // false = a pull-to-refresh is already running: don't reload a second time.
      if (animated) await animated;
      else await reloadRef.current();
    } catch {
      // reported by the page's loader
    } finally {
      const elapsed = Date.now() - started;
      const turns = Math.max(1, Math.ceil(elapsed / SPIN_MS));
      const wait = turns * SPIN_MS - elapsed;
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      busy.current = false;
      if (mounted.current) setRefreshing(false);
    }
  }, []);

  return { refreshing, refresh };
}
