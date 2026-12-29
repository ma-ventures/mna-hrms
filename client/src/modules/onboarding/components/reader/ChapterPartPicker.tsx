import type { ChapterPart } from '../../data/chapterContent';

interface ChapterPartPickerProps {
  parts: ChapterPart[];
  activeIndex: number;
  onChange: (index: number) => void;
}

/** Chooses which part's video, and on wide screens its section list, is shown. */
export function ChapterPartPicker({ parts, activeIndex, onChange }: ChapterPartPickerProps) {
  return (
    <div
      role="group"
      aria-label="Parts of this chapter"
      className="flex shrink-0 gap-1 rounded-lg border border-slate-200 bg-white p-1 shadow-sm dark:border-slate-800 dark:bg-[#0f172a]"
    >
      {parts.map((part, index) => {
        const active = index === activeIndex;
        return (
          <button
            key={part.topic}
            type="button"
            title={part.title}
            aria-pressed={active}
            onClick={() => onChange(index)}
            className={`h-8 min-w-0 flex-1 truncate rounded-md px-2 text-xs font-semibold transition ${
              active
                ? 'bg-[#072b53] text-white dark:bg-[#1e3a8a]'
                : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            Part {index + 1}
          </button>
        );
      })}
    </div>
  );
}
