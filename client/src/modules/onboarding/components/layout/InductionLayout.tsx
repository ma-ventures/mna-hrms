import { useEffect, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../../auth';
import { httpClient } from '../../../../services/httpClient';
import {
  useInductionLearning,
  useInductionLearningSync,
} from '../../hooks/useInductionLearning';
import { InductionSidebar } from './InductionSidebar';
import { InductionTopbar } from './InductionTopbar';
import '../../induction.css';

let cachedMeProfilePromise: Promise<{
  name?: string;
  jobTitle?: string;
  designation?: string;
  department?: string;
  email?: string;
  employee?: { jobTitle?: string };
} | null> | null = null;

function fetchMeProfileOnce() {
  if (!cachedMeProfilePromise) {
    cachedMeProfilePromise = httpClient
      .get<{
        name?: string;
        jobTitle?: string;
        designation?: string;
        department?: string;
        email?: string;
        employee?: { jobTitle?: string };
      }>('/employees/me')
      .catch(() => null);
  }
  return cachedMeProfilePromise;
}

/**
 * Minimal, reading-first shell for the induction experience.
 *
 * The sidebar is the single navigation surface: it lists the welcome session
 * and every learning chapter in order, with locked chapters disabled until
 * the previous assessment has been passed. The welcome session is a hard gate
 * for the whole induction. Everything else lives in the reading area.
 */
export function InductionLayout() {
  const {
    employee,
    chapters,
    learningChapters,
    finalAssessment,
    summary,
    welcomeVideo,
  } = useInductionLearning();
  const { loading, error, retrySync, syncStatus } = useInductionLearningSync();
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const { user } = useAuth();
  const [meProfile, setMeProfile] = useState<{
    name?: string;
    jobTitle?: string;
    designation?: string;
    department?: string;
    email?: string;
    employee?: { jobTitle?: string };
  } | null>(null);

  useEffect(() => {
    if (!user) return;
    let active = true;
    fetchMeProfileOnce().then((data) => {
      if (active && data) setMeProfile(data);
    });
    return () => {
      active = false;
    };
  }, [user?.id]);

  if (loading) {
    return (
      <div className="flex h-dvh items-center justify-center bg-slate-50 px-6 dark:bg-slate-950">
        <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-200">
            <span>Restoring your induction progress…</span>
            <span className="inline-block h-2 w-2 animate-ping rounded-full bg-amber-500" />
          </div>
          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              className="h-full w-2/5 rounded-full bg-gradient-to-r from-[#072b53] via-amber-500 to-[#D4AF37]"
              style={{
                animation: 'inductionSlide 1.3s ease-in-out infinite',
              }}
            />
            <style>{`@keyframes inductionSlide { 0% { transform: translateX(-100%); } 100% { transform: translateX(260%); } }`}</style>
          </div>
          <p className="mt-2.5 text-[11px] text-slate-500 dark:text-slate-400">
            Syncing your chapters and assessments
          </p>
        </div>
      </div>
    );
  }

  const onWelcomePath =
    location.pathname === '/induction' || location.pathname === '/induction/welcome';

  // The welcome session is a hard gate: every induction route stays blocked
  // until the video has been watched in full.
  if (!welcomeVideo.completed && !onWelcomePath) {
    return <Navigate to="/induction" replace />;
  }

  const activeEmployee = user
    ? {
        ...employee,
        fullName: meProfile?.name || user.name || employee.fullName,
        designation:
          meProfile?.jobTitle ||
          meProfile?.employee?.jobTitle ||
          meProfile?.designation ||
          user.designation ||
          user.role ||
          employee.designation,
        department: meProfile?.department || user.department || employee.department,
        email: meProfile?.email || user.email || employee.email,
      }
    : employee;

  return (
    <div className="induction-shell flex h-dvh w-full overflow-hidden antialiased">
      <InductionSidebar
        employee={activeEmployee}
        summary={summary}
        learningChapters={learningChapters}
        finalAssessment={finalAssessment}
        welcomeVideo={welcomeVideo}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <InductionTopbar
          chapters={chapters}
          summary={summary}
          welcomeComplete={welcomeVideo.completed}
          onOpenMobileSidebar={() => setMobileOpen(true)}
        />

        <main
          id="induction-scroll"
          className="flex-1 overflow-y-auto overflow-x-hidden scroll-smooth"
        >
          <div className="mx-auto w-full max-w-[1120px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
            {error && (
              <div
                role="alert"
                className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
              >
                <span>Your induction progress could not sync: {error}</span>
                <button
                  type="button"
                  onClick={retrySync}
                  className="rounded-md border border-current px-3 py-1.5 font-bold"
                >
                  Retry sync
                </button>
              </div>
            )}
            {syncStatus === 'saving' && (
              <p role="status" className="mb-3 text-[11px] font-medium text-slate-500">
                Saving your induction progress…
              </p>
            )}
            {syncStatus === 'synced' && (
              <p className="mb-3 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                Your induction progress is saved to your account.
              </p>
            )}
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
