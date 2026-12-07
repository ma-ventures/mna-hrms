import { useEffect, useState } from 'react';

/** How long to wait after the last keystroke before a search runs. */
export const SEARCH_DEBOUNCE_MS = 300;

/**
 * Returns `value`, but only after it has stopped changing for `delayMs`.
 * Bind the input to the live value and send this one to the server, so typing
 * "rahul" makes one request instead of five.
 */
export function useDebouncedValue<T>(value: T, delayMs: number = SEARCH_DEBOUNCE_MS): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}
