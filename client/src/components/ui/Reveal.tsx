import type { CSSProperties, ReactNode } from 'react';
import { useInView } from './useInView';

/** A div that fades up when it scrolls into view (styles: .kpi-reveal in index.css). */
export function Reveal({
  className = '',
  delayMs = 0,
  children,
}: {
  className?: string;
  delayMs?: number;
  children: ReactNode;
}) {
  const { ref, inView } = useInView<HTMLDivElement>(0.15);
  return (
    <div
      ref={ref}
      style={{ '--reveal-delay': `${delayMs}ms` } as CSSProperties}
      className={`kpi-reveal ${inView ? 'kpi-reveal--in' : ''} ${className}`}
    >
      {children}
    </div>
  );
}
