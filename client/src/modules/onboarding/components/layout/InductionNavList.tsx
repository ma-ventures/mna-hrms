import { useLocation, useNavigate } from 'react-router-dom';
import { CheckCircle2, LockKeyhole, Play, Trophy } from 'lucide-react';
import { MODULE_GROUPS } from '../../data/chapterCatalog';
import type {
  ChapterView,
  InductionSummary,
  WelcomeVideoProgress,
} from '../../types/learning.types';

/** Overall induction progress: used in the sidebar and in the phone menu. */
export function InductionProgress({
  summary,
  welcomeLocked,
}: {
  summary: InductionSummary;
  welcomeLocked: boolean;
}) {
  return (
    <>
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-bold text-slate-400 dark:text-slate-500">
          Induction progress
        </p>
        <span className="text-[11px] font-extrabold text-slate-900 dark:text-white">
          {summary.overallPercentage}%
        </span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
        <div
          className="h-full rounded-full bg-gradient-to-r from-[#1e3a8a] to-amber-400 transition-all duration-500"
          style={{ width: `${summary.overallPercentage}%` }}
        />
      </div>
      <p
        className={`mt-1.5 text-[11px] font-medium ${
          welcomeLocked
            ? 'text-amber-600 dark:text-amber-400'
            : 'text-slate-500 dark:text-slate-400'
        }`}
      >
        {welcomeLocked
          ? 'Watch the welcome session to unlock the handbook'
          : `${summary.completedChapters} of ${summary.totalLearningChapters} chapters complete`}
      </p>
    </>
  );
}

interface InductionNavListProps {
  summary: InductionSummary;
  learningChapters: ChapterView[];
  finalAssessment: ChapterView;
  welcomeVideo: WelcomeVideoProgress;
  /** Runs after a page is picked, e.g. to close the phone menu. */
  onNavigate?: () => void;
}

/** The welcome session, every chapter and the final quiz: the sidebar's list and the phone menu's. */
export function InductionNavList({
  summary,
  learningChapters,
  finalAssessment,
  welcomeVideo,
  onNavigate,
}: InductionNavListProps) {
  const navigate = useNavigate();
  const location = useLocation();

  const open = (path: string) => {
    navigate(path);
    onNavigate?.();
  };
  const openChapter = (chapterNumber: number) => open(`/induction/chapters/${chapterNumber}`);
  const openFinalAssessment = () => open('/induction/final-assessment');
  const openWelcome = () => open('/induction/welcome');

  const welcomeLocked = !welcomeVideo.completed;
  const welcomeActive =
    location.pathname === '/induction/welcome' ||
    (location.pathname === '/induction' && welcomeLocked);

  const finalActive =
    location.pathname.startsWith('/induction/final-assessment') ||
    location.pathname === '/induction/chapters/21' ||
    location.pathname.startsWith('/induction/chapters/21/');
  const finalLocked = welcomeLocked || !finalAssessment.isUnlocked;

  return (
    <>
      <div className="mb-4">
        <p className="mb-1.5 px-2 text-[11px] font-bold text-slate-400 dark:text-slate-500">
          Getting started
        </p>
        <button
          type="button"
          onClick={openWelcome}
          data-active={welcomeActive ? 'true' : undefined}
          aria-current={welcomeActive ? 'page' : undefined}
          className={`group flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left transition ${
            welcomeActive
              ? 'bg-gradient-to-r from-[#072b53] to-[#0f3d75] dark:from-[#1e3a8a] dark:to-[#1d4ed8] font-semibold text-white shadow-sm border-l-4 border-amber-400'
              : 'font-medium text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800/60'
          }`}
        >
          <span
            className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${
              welcomeVideo.completed
                ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400'
                : welcomeActive
                  ? 'bg-white/15 text-amber-300'
                  : 'bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400'
            }`}
          >
            {welcomeVideo.completed ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : (
              <Play className="ml-0.5 h-3 w-3 fill-current" />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] leading-5">
              Welcome session
            </span>
            <span
              className={`mt-0.5 block text-[11px] font-normal ${
                welcomeActive
                  ? 'text-blue-100'
                  : welcomeVideo.completed
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {welcomeVideo.completed ? 'Completed' : 'Watch to unlock'}
            </span>
          </span>
        </button>
      </div>

      {MODULE_GROUPS.map((group) => (
        <div key={group.moduleNumber} className="mb-4 last:mb-0">
          <p className="mb-1.5 px-2 text-[11px] font-bold text-slate-400 dark:text-slate-500">
            {group.moduleLabel}
          </p>

          <div className="space-y-0.5">
            {group.chapters.map((entry) => {
              const chapter = learningChapters.find(
                (item) => item.chapterNumber === entry.chapterNumber,
              );
              if (!chapter) return null;

              const chapterPath = `/induction/chapters/${chapter.chapterNumber}`;
              const active =
                location.pathname === chapterPath ||
                location.pathname.startsWith(`${chapterPath}/`);
              const locked = !chapter.isUnlocked || welcomeLocked;
              const failed = !welcomeLocked && chapter.status === 'assessment_failed';

              const helper = welcomeLocked
                ? 'Watch welcome first'
                : chapter.completed
                  ? chapter.bestScore
                    ? `Passed · ${chapter.bestScore}%`
                    : 'Completed'
                  : failed
                    ? 'Retake assessment'
                    : locked
                      ? 'Locked'
                      : chapter.readingStatus === 'reading'
                        ? 'In progress'
                        : `${chapter.estimatedMinutes} min`;

              return (
                <button
                  key={chapter.chapterNumber}
                  type="button"
                  disabled={locked}
                  onClick={() => openChapter(chapter.chapterNumber)}
                  data-active={active ? 'true' : undefined}
                  aria-current={active ? 'page' : undefined}
                  title={
                    welcomeLocked
                      ? 'Watch the welcome session first'
                      : locked
                        ? 'Pass the previous assessment to unlock'
                        : chapter.title
                  }
                  className={`group flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left transition ${
                    active
                      ? 'bg-gradient-to-r from-[#072b53] to-[#0f3d75] dark:from-[#1e3a8a] dark:to-[#1d4ed8] font-semibold text-white shadow-sm border-l-4 border-amber-400'
                      : locked
                        ? 'cursor-not-allowed font-medium opacity-55'
                        : 'font-medium text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[11px] font-extrabold ${
                      chapter.completed
                        ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400'
                        : locked
                          ? 'bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500'
                          : active
                            ? 'bg-white/15 text-amber-300'
                            : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                    }`}
                  >
                    {chapter.completed ? (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    ) : locked ? (
                      <LockKeyhole className="h-3 w-3" />
                    ) : (
                      chapter.chapterNumber
                    )}
                  </span>

                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 block text-[13px] leading-5">
                      {chapter.title}
                    </span>
                    <span
                      className={`mt-0.5 block text-[11px] font-normal ${
                        active
                          ? 'text-blue-100'
                          : chapter.completed
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : failed
                              ? 'text-amber-600 dark:text-amber-400'
                              : locked
                                ? 'text-slate-400 dark:text-slate-500'
                                : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {helper}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ))}

      {/* Final assessment */}
      <div className="mt-1 border-t border-slate-100 pt-3 dark:border-slate-800/80">
        <p className="mb-1.5 px-2 text-[11px] font-bold text-slate-400 dark:text-slate-500">
          Final step
        </p>
        <button
          type="button"
          disabled={finalLocked}
          onClick={openFinalAssessment}
          data-active={finalActive ? 'true' : undefined}
          aria-current={finalActive ? 'page' : undefined}
          className={`group flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left transition ${
            finalActive
              ? 'bg-gradient-to-r from-[#072b53] to-[#0f3d75] dark:from-[#1e3a8a] dark:to-[#1d4ed8] font-semibold text-white shadow-sm border-l-4 border-amber-400'
              : !finalLocked
                ? 'font-medium text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800/60'
                : 'cursor-not-allowed font-medium opacity-55'
          }`}
        >
          <span
            className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${
              finalAssessment.completed
                ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400'
                : !finalLocked
                  ? finalActive
                    ? 'bg-white/15 text-amber-300'
                    : 'bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400'
                  : 'bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500'
            }`}
          >
            {finalAssessment.completed ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : !finalLocked ? (
              <Trophy className="h-3.5 w-3.5" />
            ) : (
              <LockKeyhole className="h-3 w-3" />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] leading-5">
              The Grand Final Quiz
            </span>
            <span
              className={`mt-0.5 block text-[11px] font-normal ${
                finalActive
                  ? 'text-blue-100'
                  : finalAssessment.completed
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : !finalLocked
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-400 dark:text-slate-500'
              }`}
            >
              {finalAssessment.completed
                ? finalAssessment.bestScore
                  ? `Passed · ${finalAssessment.bestScore}%`
                  : 'Completed'
                : welcomeLocked
                  ? 'Watch welcome first'
                  : finalAssessment.isUnlocked
                    ? 'Ready when you are'
                    : `Complete ${summary.totalLearningChapters} chapters`}
            </span>
          </span>
        </button>
      </div>
    </>
  );
}
