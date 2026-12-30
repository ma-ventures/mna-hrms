import { useLayoutEffect, useRef, useState } from 'react';
import type { HandbookSection } from '../../types/training.types';

interface ChapterSectionListProps {
  chapterNumber: number;
  sections: HandbookSection[];
  title?: string;
}

/** Height of one titled row, and of the card around the rows (heading, padding, border). */
const ROW_HEIGHT = 30;
const CARD_HEIGHT = 56;

/**
 * Jump list beside the chapter on wide screens; hidden where there is no side column.
 * It never scrolls: it uses one column of titles, then two, then numbers only,
 * whichever fits the height its parent leaves for it.
 */
export function ChapterSectionList({
  chapterNumber,
  sections,
  title = 'In this chapter',
}: ChapterSectionListProps) {
  const spaceRef = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState<1 | 2 | 'numbers'>(1);
  const count = sections.length;

  useLayoutEffect(() => {
    const space = spaceRef.current;
    if (!space) return;
    const fit = () => {
      const rows = Math.floor((space.clientHeight - CARD_HEIGHT) / ROW_HEIGHT);
      setColumns(count <= rows ? 1 : Math.ceil(count / 2) <= rows ? 2 : 'numbers');
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(space);
    return () => observer.disconnect();
  }, [count]);

  const numbersOnly = columns === 'numbers';

  return (
    <div ref={spaceRef} className="hidden min-h-0 flex-1 xl:block">
      <nav
        aria-label={title}
        className="rounded-lg border border-slate-200 bg-white px-4 py-3 shadow-sm dark:border-slate-800 dark:bg-[#0f172a]"
      >
        <p className="mb-2 text-[11px] font-bold leading-4 text-slate-400 dark:text-slate-500">
          {title}
        </p>
        <ol
          className={
            numbersOnly ? 'flex flex-wrap gap-1.5' : columns === 2 ? 'grid grid-cols-2 gap-x-2' : ''
          }
        >
          {sections.map((section, index) => (
            <li key={`${section.heading}-${index}`} className="min-w-0">
              <button
                type="button"
                title={section.heading}
                aria-label={section.heading}
                onClick={() =>
                  document
                    .getElementById(`chapter-${chapterNumber}-section-${index}`)
                    ?.scrollIntoView({ block: 'start' })
                }
                className={`flex items-center gap-2 rounded-md text-left text-xs font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white ${
                  numbersOnly ? '' : 'h-[30px] w-full px-1.5'
                }`}
              >
                <span
                  className={`flex shrink-0 items-center justify-center rounded bg-[#072b53]/5 text-[11px] font-extrabold text-[#072b53] dark:bg-blue-950/60 dark:text-blue-300 ${
                    numbersOnly ? 'h-7 w-7' : 'h-5 w-5'
                  }`}
                >
                  {index + 1}
                </span>
                {!numbersOnly && <span className="truncate">{section.heading}</span>}
              </button>
            </li>
          ))}
        </ol>
      </nav>
    </div>
  );
}
