import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  LockKeyhole,
  LogOut,
  Play,
  Trophy,
  X,
} from 'lucide-react';
import { BrandLogo } from '../../../../components/ui/BrandLogo';
import { LogoutConfirmDialog } from '../../../../components/ui/LogoutConfirmDialog';
import { MODULE_GROUPS } from '../../data/chapterCatalog';
import type {
  ChapterView,
  EmployeeProfile,
  InductionSummary,
  WelcomeVideoProgress,
} from '../../types/learning.types';
import { getInitials } from '../../utils/chapterStatus';

interface InductionSidebarProps {
  employee: EmployeeProfile;
  summary: InductionSummary;
  learningChapters: ChapterView[];
  finalAssessment: ChapterView;
  welcomeVideo: WelcomeVideoProgress;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function InductionSidebar({
  employee,
  summary,
  learningChapters,
  finalAssessment,
  welcomeVideo,
  mobileOpen,
  onCloseMobile,
}: InductionSidebarProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const navRef = useRef<HTMLElement>(null);
  // Same "Confirm Logout" step as the HRMS sidebar.
  const [logoutOpen, setLogoutOpen] = useState(false);

  useEffect(() => {
    const activeItem = navRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    activeItem?.scrollIntoView({ block: 'nearest' });
  }, [location.pathname, mobileOpen]);

  const openChapter = (chapterNumber: number) => {
    navigate(`/induction/chapters/${chapterNumber}`);
    onCloseMobile();
  };

  const openFinalAssessment = () => {
    navigate('/induction/final-assessment');
    onCloseMobile();
  };

  const openWelcome = () => {
    navigate('/induction/welcome');
    onCloseMobile();
  };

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
      {mobileOpen && (
        <button
          type="button"
          aria-label="Close navigation"
          onClick={onCloseMobile}
          className="fixed inset-0 z-40 bg-slate-950/40 backdrop-blur-[2px] lg:hidden"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex h-screen w-[286px] shrink-0 flex-col border-r border-slate-200/80 bg-white transition-transform duration-300 dark:border-slate-800/80 dark:bg-[#0f172a] lg:static lg:z-30 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        {/* Brand */}
        <div className="flex h-16 shrink-0 items-center justify-between border-b border-slate-100 px-5 dark:border-slate-800/80">
          <BrandLogo size="md" showSubtitle />
          <button
            type="button"
            onClick={onCloseMobile}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Overall progress */}
        <div className="shrink-0 border-b border-slate-100 px-5 py-4 dark:border-slate-800/80">
          <div className="flex items-center justify-between">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400 dark:text-slate-500">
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
            className={`mt-1.5 text-[10.5px] font-medium ${
              welcomeLocked
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {welcomeLocked
              ? 'Watch the welcome session to unlock the handbook'
              : `${summary.completedChapters} of ${summary.totalLearningChapters} chapters complete`}
          </p>
        </div>

        {/* Chapters */}
        <nav ref={navRef} className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-4">
          <div className="mb-4">
            <p className="mb-1.5 px-2 text-[9px] font-bold uppercase tracking-[0.14em] text-slate-400 dark:text-slate-500">
              Getting started
            </p>
            <button
              type="button"
              onClick={openWelcome}
              data-active={welcomeActive ? 'true' : undefined}
              aria-current={welcomeActive ? 'page' : undefined}
              className={`group flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left transition ${
                welcomeActive
                  ? 'bg-gradient-to-r from-[#072b53] to-[#0f3d75] dark:from-[#1e3a8a] dark:to-[#1d4ed8] text-white shadow-sm border-l-4 border-amber-400'
                  : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800/60'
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
                <span className="block text-[12px] font-semibold leading-5">
                  Welcome session
                </span>
                <span
                  className={`mt-0.5 block text-[9.5px] font-medium ${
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
              <p className="mb-1.5 px-2 text-[9px] font-bold uppercase tracking-[0.14em] text-slate-400 dark:text-slate-500">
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
                          ? 'bg-gradient-to-r from-[#072b53] to-[#0f3d75] dark:from-[#1e3a8a] dark:to-[#1d4ed8] text-white shadow-sm border-l-4 border-amber-400'
                          : locked
                            ? 'cursor-not-allowed opacity-55'
                            : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[10px] font-extrabold ${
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
                        <span className="line-clamp-2 block text-[12px] font-semibold leading-5">
                          {chapter.title}
                        </span>
                        <span
                          className={`mt-0.5 block text-[9.5px] font-medium ${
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
            <p className="mb-1.5 px-2 text-[9px] font-bold uppercase tracking-[0.14em] text-slate-400 dark:text-slate-500">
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
                  ? 'bg-gradient-to-r from-[#072b53] to-[#0f3d75] dark:from-[#1e3a8a] dark:to-[#1d4ed8] text-white shadow-sm border-l-4 border-amber-400'
                  : !finalLocked
                    ? 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800/60'
                    : 'cursor-not-allowed opacity-55'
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
                <span className="block text-[12px] font-semibold leading-5">
                  The Grand Final Quiz
                </span>
                <span
                  className={`mt-0.5 block text-[9.5px] font-medium ${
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
        </nav>

        {/* Employee */}
        <div className="shrink-0 border-t border-slate-100 p-3 dark:border-slate-800/80">
          {/* Same card as the HRMS sidebar (AppLayout): photo, name, job title, red logout. */}
          <div className="sidebar-profile rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700/60 flex items-center gap-3">
            <div title={employee.fullName} className="shrink-0">
              <div className="w-9 h-9 rounded-lg flex items-center justify-center text-xs font-black shadow-2xs ring-1 ring-slate-200 dark:ring-slate-700 bg-gradient-to-tr from-[#072b53] to-[#1e40af] text-white">
                {getInitials(employee.fullName)}
              </div>
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-[13px] font-bold text-slate-900 dark:text-white truncate leading-tight">
                {employee.fullName}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium truncate mt-0.5">
                {employee.designation}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLogoutOpen(true)}
              title="Logout"
              aria-label="Logout"
              className="p-2 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>
      <LogoutConfirmDialog open={logoutOpen} onClose={() => setLogoutOpen(false)} />
    </>
  );
}
