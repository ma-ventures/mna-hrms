import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowLeftRight,
  BookOpen,
  Menu,
  Moon,
  Sun,
} from 'lucide-react';
import { useTheme } from '../../../../services/theme';
import { useAuth, ROLES } from '../../../auth';
import { INDUCTION_CONFIG } from '../../config/induction.config';
import type { ChapterView, InductionSummary } from '../../types/learning.types';

interface InductionTopbarProps {
  chapters: ChapterView[];
  summary: InductionSummary;
  welcomeComplete: boolean;
  onOpenMobileSidebar: () => void;
}

function getHeading(pathname: string, chapters: ChapterView[], welcomeComplete: boolean) {
  if (
    pathname === '/induction/welcome' ||
    (pathname === '/induction' && !welcomeComplete)
  ) {
    return { title: 'Welcome to MA Ventures', caption: 'Mandatory welcome session' };
  }

  if (pathname === '/induction' || pathname === '/induction/overview') {
    return { title: 'Employee Induction', caption: 'Read. Reflect. Pass the quiz.' };
  }

  const chapterMatch = pathname.match(/\/induction\/chapters\/(\d+)(\/assessment|\/result)?/);
  if (chapterMatch) {
    const chapterNumber = Number(chapterMatch[1]);
    const chapter = chapters.find((item) => item.chapterNumber === chapterNumber);
    const suffix =
      chapterMatch[2] === '/assessment'
        ? 'Assessment'
        : chapterMatch[2] === '/result'
          ? 'Result'
          : null;

    return {
      title: chapter ? `Chapter ${chapter.chapterNumber} · ${chapter.title}` : `Chapter ${chapterNumber}`,
      caption: suffix ?? (chapter ? chapter.moduleLabel : 'Learning chapter'),
    };
  }

  if (pathname.startsWith('/induction/final-assessment')) {
    return { title: 'The Grand Final Quiz', caption: 'Final assessment' };
  }

  return { title: 'Employee Induction', caption: 'MA Ventures' };
}

/** Where the back link leads on pages opened from another induction page. */
function getBackLink(pathname: string): { to: string; label: string } | null {
  if (pathname.startsWith('/induction/final-assessment')) {
    return { to: '/induction/chapters/18', label: 'Back to Chapter 18' };
  }
  if (pathname.startsWith('/induction/reference')) {
    return { to: '/induction', label: 'Back to induction' };
  }
  const chapterNumber = pathname.match(/^\/induction\/chapters\/(\d+)\/(?:assessment|result)/)?.[1];
  if (!chapterNumber) return null;
  return Number(chapterNumber) === INDUCTION_CONFIG.finalAssessmentChapter
    ? { to: '/induction/final-assessment', label: 'Back to final assessment' }
    : { to: `/induction/chapters/${chapterNumber}`, label: 'Back to chapter' };
}

export function InductionTopbar({
  chapters,
  summary,
  welcomeComplete,
  onOpenMobileSidebar,
}: InductionTopbarProps) {
  const { isDark, toggleTheme } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const { user, employeeMode, toggleEmployeeMode } = useAuth();
  const heading = getHeading(location.pathname, chapters, welcomeComplete);
  const backLink = getBackLink(location.pathname);
  // A team lead or HR doing the induction in Employee View can go back to their own view.
  const ownViewTitle = employeeMode && user ? ROLES[user.role]?.title : null;

  const backToOwnView = () => {
    toggleEmployeeMode();
    navigate('/dashboard', { replace: true });
  };

  return (
    <header className="z-10 shrink-0 border-b border-slate-200/80 bg-white/95 backdrop-blur-md dark:border-slate-800/80 dark:bg-[#0f172a]/95">
      <div className="flex h-16 items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 lg:hidden"
            aria-label="Open navigation"
          >
            <Menu className="h-4 w-4" />
          </button>

          {backLink && (
            <Link
              to={backLink.to}
              aria-label={backLink.label}
              title={backLink.label}
              className="shrink-0 rounded-lg border border-slate-200 bg-white p-2 text-slate-600 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
          )}

          <div className="min-w-0">
            <p className="truncate text-sm font-bold sm:text-[15px] text-slate-900 dark:text-white">
              {heading.title}
            </p>
            <p className="truncate text-[11px] font-medium text-slate-400 dark:text-slate-500">
              {heading.caption}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {ownViewTitle && (
            <button
              type="button"
              onClick={backToOwnView}
              title={`Switch back to ${ownViewTitle}`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-bold text-amber-800 transition hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Back to {ownViewTitle}</span>
            </button>
          )}
          <span className="hidden items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] font-bold text-slate-600 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300 sm:inline-flex">
            <BookOpen className="h-3 w-3 text-amber-500" />
            {summary.completedChapters}/{summary.totalLearningChapters}
          </span>

          {/* Same toggle as the HRMS topbar: amber sun in dark, slate moon in light.
              Hex slate-600 is used because induction.css remaps text-slate-600. */}
          <button
            type="button"
            onClick={toggleTheme}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-[#475569] dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer shadow-2xs"
            title={isDark ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
            aria-label="Toggle Theme"
          >
            {isDark ? (
              <Sun className="w-4 h-4 text-amber-400" />
            ) : (
              <Moon className="w-4 h-4 text-[#475569]" />
            )}
          </button>
        </div>
      </div>

      <div className="h-0.5 w-full bg-slate-100 dark:bg-slate-800">
        <div
          className="h-full bg-gradient-to-r from-[#1e3a8a] to-amber-400 transition-all duration-500"
          style={{ width: `${summary.overallPercentage}%` }}
        />
      </div>
    </header>
  );
}
