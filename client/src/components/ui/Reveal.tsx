import { useRef, type CSSProperties, type ReactNode } from 'react';
import { useInView } from './useInView';

/** A div that fades up when it scrolls into view (styles: .kpi-reveal in index.css). */
export function Reveal({
  className = '',
  delayMs = 0,
  notBefore,
  children,
}: {
  className?: string;
  delayMs?: number;
  /**
   * A moment (performance.now() time) to wait for before fading in, e.g. until the cards above
   * have finished animating on load. Seen after that moment, it fades in after just `delayMs`,
   * so someone who has already scrolled down isn't kept waiting.
   */
  notBefore?: number;
  children: ReactNode;
}) {
  const { ref, inView } = useInView<HTMLDivElement>(0.15);
  const seenAt = useRef<number | null>(null);
  if (inView && seenAt.current === null) seenAt.current = performance.now();
  const wait = notBefore !== undefined && seenAt.current !== null ? Math.max(0, Math.round(notBefore - seenAt.current)) : 0;
  return (
    <div
      ref={ref}
      style={{ '--reveal-delay': `${wait + delayMs}ms` } as CSSProperties}
      className={`kpi-reveal ${inView ? 'kpi-reveal--in' : ''} ${className}`}
    >
      {children}
    </div>
  );
}
