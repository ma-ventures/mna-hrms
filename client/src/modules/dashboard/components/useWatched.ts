import { useEffect, useRef, useState } from 'react';

/**
 * True while the element is being looked at but not used: at least half on screen, in the open tab,
 * and with no pointer on it. For things that move on by themselves.
 */
export function useWatched<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [onScreen, setOnScreen] = useState(false);
  const [inUse, setInUse] = useState(false);
  const [tabOpen, setTabOpen] = useState(() => !document.hidden);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting), { threshold: 0.5 });
    io.observe(el);
    const enter = () => setInUse(true);
    const leave = () => setInUse(false);
    const onTab = () => setTabOpen(!document.hidden);
    el.addEventListener('pointerenter', enter);
    el.addEventListener('pointerleave', leave);
    document.addEventListener('visibilitychange', onTab);
    return () => {
      io.disconnect();
      el.removeEventListener('pointerenter', enter);
      el.removeEventListener('pointerleave', leave);
      document.removeEventListener('visibilitychange', onTab);
    };
  }, []);
  return { ref, watched: onScreen && tabOpen && !inUse };
}
