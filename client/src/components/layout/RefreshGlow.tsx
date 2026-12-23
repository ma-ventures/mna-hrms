import { useEffect, useState } from 'react';

/** Matches the fade-out in index.css (.refresh-glow transition). */
const FADE_OUT_MS = 600;

/**
 * While the page refreshes (pull to refresh), a soft band of blue light flows across the whole
 * screen, then fades away once the refresh is done. Always mounted so it can fade in and out;
 * the flow keeps moving during the fade-out and stops once hidden (no work while idle).
 * Styles: .refresh-glow in index.css.
 */
export function RefreshGlow({ active }: { active: boolean }) {
  const [flowing, setFlowing] = useState(false);
  useEffect(() => {
    if (active) {
      setFlowing(true);
      return;
    }
    const t = window.setTimeout(() => setFlowing(false), FADE_OUT_MS);
    return () => window.clearTimeout(t);
  }, [active]);

  return (
    <div
      aria-hidden
      className={`refresh-glow ${active ? 'refresh-glow--on' : ''} ${flowing ? 'refresh-glow--flowing' : ''}`}
    />
  );
}
