import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { BrandLogo } from '../../../../components/ui/BrandLogo';
import type {
  ChapterView,
  EmployeeProfile,
  InductionSummary,
  WelcomeVideoProgress,
} from '../../types/learning.types';
import { getInitials } from '../../utils/chapterStatus';
import { InductionNavList, InductionProgress } from './InductionNavList';

interface InductionSidebarProps {
  employee: EmployeeProfile;
  summary: InductionSummary;
  learningChapters: ChapterView[];
  finalAssessment: ChapterView;
  welcomeVideo: WelcomeVideoProgress;
  onLogout: () => void;
}

export function InductionSidebar({
  employee,
  summary,
  learningChapters,
  finalAssessment,
  welcomeVideo,
  onLogout,
}: InductionSidebarProps) {
  const location = useLocation();
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const activeItem = navRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    activeItem?.scrollIntoView({ block: 'nearest' });
  }, [location.pathname]);

  return (
    <aside
      className="hidden h-dvh w-[286px] shrink-0 flex-col border-r border-slate-200/80 bg-white dark:border-slate-800/80 dark:bg-[#0f172a] lg:flex print:hidden"
    >
      {/* Brand */}
      <div className="flex h-16 shrink-0 items-center border-b border-slate-100 px-5 dark:border-slate-800/80">
        <BrandLogo size="sm" showSubtitle badge />
      </div>

      {/* Overall progress */}
      <div className="shrink-0 border-b border-slate-100 px-5 py-4 dark:border-slate-800/80">
        <InductionProgress summary={summary} welcomeLocked={!welcomeVideo.completed} />
      </div>

      {/* Chapters */}
      <nav ref={navRef} className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-4">
        <InductionNavList
          summary={summary}
          learningChapters={learningChapters}
          finalAssessment={finalAssessment}
          welcomeVideo={welcomeVideo}
        />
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
            onClick={onLogout}
            title="Logout"
            aria-label="Logout"
            className="p-2 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </aside>
  );
}
