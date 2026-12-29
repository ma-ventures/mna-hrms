import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { BookOpen, LogOut, PlayCircle, Trophy } from 'lucide-react';
import { BottomBar, MenuSheet } from '../../../../components/layout/MobileMenu';
import type {
  ChapterView,
  EmployeeProfile,
  InductionSummary,
  WelcomeVideoProgress,
} from '../../types/learning.types';
import { InductionNavList, InductionProgress } from './InductionNavList';

interface InductionMobileNavProps {
  employee: EmployeeProfile;
  summary: InductionSummary;
  learningChapters: ChapterView[];
  finalAssessment: ChapterView;
  welcomeVideo: WelcomeVideoProgress;
  onLogout: () => void;
}

/** Phones and tablets: the same bottom bar and slide-up menu as the HRMS, in place of the sidebar. */
export function InductionMobileNav({
  employee,
  summary,
  learningChapters,
  finalAssessment,
  welcomeVideo,
  onLogout,
}: InductionMobileNavProps) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);

  const welcomeLocked = !welcomeVideo.completed;
  const welcomeActive =
    pathname === '/induction/welcome' || (pathname === '/induction' && welcomeLocked);
  const finalActive =
    pathname.startsWith('/induction/final-assessment') ||
    /^\/induction\/chapters\/21(\/|$)/.test(pathname);

  // The chapter they are on, otherwise the next one to finish.
  const openNumber = Number(pathname.match(/^\/induction\/chapters\/(\d+)/)?.[1]);
  const openChapter = learningChapters.find((chapter) => chapter.chapterNumber === openNumber);
  const chapter =
    openChapter ??
    learningChapters.find((item) => item.isUnlocked && !item.completed) ??
    learningChapters[0];

  return (
    <>
      <BottomBar
        label="Induction pages"
        tabs={[
          {
            key: 'welcome',
            label: 'Welcome',
            icon: PlayCircle,
            active: welcomeActive,
            onOpen: () => navigate('/induction/welcome'),
          },
          {
            key: 'chapter',
            label: chapter ? `Chapter ${chapter.chapterNumber}` : 'Chapter',
            icon: BookOpen,
            active: Boolean(openChapter),
            disabled: welcomeLocked || !chapter,
            onOpen: () => chapter && navigate(`/induction/chapters/${chapter.chapterNumber}`),
          },
          {
            key: 'final',
            label: 'Final quiz',
            icon: Trophy,
            active: finalActive,
            disabled: welcomeLocked || !finalAssessment.isUnlocked,
            onOpen: () => navigate('/induction/final-assessment'),
          },
        ]}
        menuOpen={menuOpen}
        onOpenMenu={() => setMenuOpen(true)}
      />

      {menuOpen && (
        <MenuSheet
          profile={{ name: employee.fullName, subtitle: employee.designation, photos: [] }}
          onClose={() => setMenuOpen(false)}
          stickyHeader
        >
          <div className="mb-4 px-1">
            <InductionProgress summary={summary} welcomeLocked={welcomeLocked} />
          </div>
          <InductionNavList
            summary={summary}
            learningChapters={learningChapters}
            finalAssessment={finalAssessment}
            welcomeVideo={welcomeVideo}
            onNavigate={() => setMenuOpen(false)}
          />
          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              onLogout();
            }}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-red-100 bg-red-50 py-3 text-sm font-bold text-red-600 transition-colors hover:bg-red-100 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-400 cursor-pointer"
          >
            <LogOut className="w-[18px] h-[18px]" aria-hidden />
            Log out
          </button>
        </MenuSheet>
      )}
    </>
  );
}
