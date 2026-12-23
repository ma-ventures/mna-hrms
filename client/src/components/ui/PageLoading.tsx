import { useEffect, useState } from 'react';

/**
 * Shown in the content area while a page's code is downloading (pages load on demand,
 * see App.tsx). Waits a moment before appearing, so a quick load shows nothing at all.
 */
export function PageLoading() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setShow(true), 200);
    return () => window.clearTimeout(t);
  }, []);
  if (!show) return null;
  return (
    <div role="status" aria-live="polite" className="flex h-full min-h-[60dvh] items-center justify-center">
      <span className="h-8 w-8 rounded-full border-[3px] border-amber-500/15 border-t-amber-500 animate-spin motion-reduce:animate-none" />
      <span className="sr-only">Loading</span>
    </div>
  );
}
