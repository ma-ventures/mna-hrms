import { Check } from 'lucide-react';
import type { ChapterPart } from '../../data/chapterContent';

interface ChapterPartPickerProps {
  parts: ChapterPart[];
  activeIndex: number;
  /** Topics read to the end: these parts get a tick. */
  readTopics: number[];
  onChange: (index: number) => void;
}

/** Chooses which part of the chapter is shown: its text, video and section list. */
export function ChapterPartPicker({
  parts,
  activeIndex,
  readTopics,
  onChange,
}: ChapterPartPickerProps) {
  return (
    <div
      role="group"
      aria-label="Parts of this chapter"
      className="flex shrink-0 gap-1 rounded-lg border border-slate-200 bg-white p-1 shadow-sm dark:border-slate-800 dark:bg-[#0f172a]"
    >
      {parts.map((part, index) => {
        const active = index === activeIndex;
        const read = readTopics.includes(part.topic);
        return (
          <button
            key={part.topic}
            type="button"
            title={part.title}
            aria-pressed={active}
            aria-label={`Part ${index + 1}: ${part.title}${read ? ' (read)' : ''}`}
            onClick={() => onChange(index)}
            className={`inline-flex h-8 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-semibold transition ${
              active
                ? 'bg-[#072b53] text-white dark:bg-[#1e3a8a]'
                : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            Part {index + 1}
            {read && (
              <Check
                className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-amber-300' : 'text-emerald-600 dark:text-emerald-400'}`}
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
