import { useEffect, useRef, useState, type ReactNode } from 'react';

/** Width of an A4 page at 96 dpi, the width LetterDocument is designed for. */
export const A4_WIDTH = 794;

interface ScaledA4Props {
  children: ReactNode;
  /** 'fit' shrinks the page to the available width; 'actual' shows it at 100% and scrolls sideways. */
  zoom?: 'fit' | 'actual';
  className?: string;
}

/**
 * Lays a letter out at its true A4 width and scales it down to fit narrow screens,
 * so the letterhead keeps its print layout on a phone instead of being squeezed and clipped.
 * On screens wide enough for the full page the scale is 1 and nothing changes.
 */
export function ScaledA4({ children, zoom = 'fit', className = '' }: ScaledA4Props) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [pageHeight, setPageHeight] = useState(0);

  useEffect(() => {
    const viewport = viewportRef.current;
    const page = pageRef.current;
    if (!viewport || !page) return;
    const ro = new ResizeObserver(() => {
      setViewportWidth(viewport.clientWidth);
      setPageHeight(page.offsetHeight);
    });
    ro.observe(viewport);
    ro.observe(page);
    return () => ro.disconnect();
  }, []);

  const scale =
    zoom === 'actual' || !viewportWidth ? 1 : Math.min(1, viewportWidth / A4_WIDTH);

  return (
    <div ref={viewportRef} className={`w-full overflow-x-auto ${className}`}>
      <div
        className={zoom === 'actual' ? '' : 'mx-auto'}
        style={{
          width: A4_WIDTH * scale,
          height: pageHeight ? pageHeight * scale : undefined,
        }}
      >
        <div
          ref={pageRef}
          className="origin-top-left"
          style={{ width: A4_WIDTH, transform: scale === 1 ? undefined : `scale(${scale})` }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
