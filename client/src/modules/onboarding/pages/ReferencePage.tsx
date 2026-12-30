import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, FileText, Info, Printer } from 'lucide-react';
import { useChapterLearning } from '../hooks/useInductionLearning';
import { ChapterContent } from '../components/reader/ChapterContent';
import { ChapterSectionList } from '../components/reader/ChapterSectionList';
import { EmptyState } from '../components/common/States';
import { buttonStyles } from '../components/ui/Button';

export function ReferencePage() {
  const { parts, chapter } = useChapterLearning(20);
  const document = parts[0]?.document;
  const endRef = useRef<HTMLDivElement>(null);

  if (!document || !chapter) {
    return (
      <EmptyState
        icon={FileText}
        title="Reference content is being prepared"
        description="The reference notes have not been imported yet. Please contact the learning team if you need them urgently."
        action={
          <Link to="/induction" className={buttonStyles('primary', 'md')}>
            Back to induction
          </Link>
        }
      />
    );
  }

  return (
    <div className="space-y-5">
      <header>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[#072b53]/15 bg-[#072b53]/5 px-2.5 py-1 text-[11px] font-bold text-[#072b53] dark:border-blue-900/70 dark:bg-blue-950/50 dark:text-blue-300">
            <BookOpen className="h-3 w-3" />
            Reference notes
          </span>
          <span className="text-[11px] font-semibold text-slate-400">Chapter 20</span>
          <button
            type="button"
            onClick={() => window.print()}
            className={buttonStyles('secondary', 'sm', 'ml-auto print:hidden')}
          >
            <Printer className="h-3.5 w-3.5" />
            Print / save as PDF
          </button>
        </div>
        <h1 className="mt-3 text-lg font-bold tracking-tight text-slate-900 dark:text-white">
          {chapter.title}
        </h1>
        <p className="mt-2 max-w-4xl text-[13px] leading-6 text-slate-500 dark:text-slate-400">
          {document.summary}
        </p>
        <div className="mt-4 flex items-start gap-2 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-[#0f172a]">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
          <p className="text-[11px] leading-5 text-slate-500 dark:text-slate-400">
            This is a reference resource. It does not count toward your learning chapters or
            affect your induction completion.
          </p>
        </div>
      </header>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_30%] print:block">
        <aside className="hidden min-w-0 flex-col xl:sticky xl:top-6 xl:col-start-2 xl:flex xl:h-[calc(100dvh-19rem)] xl:self-start print:hidden">
          <ChapterSectionList chapterNumber={20} sections={document.sections} />
        </aside>
        <div className="min-w-0 xl:col-start-1 xl:row-start-1">
          <ChapterContent
            chapterNumber={20}
            sections={document.sections}
            takeaways={document.takeaways}
            endRef={endRef}
          />
        </div>
      </div>
    </div>
  );
}
