import { useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import {
  useInductionLearning,
  useInductionLearningSync,
} from '../../hooks/useInductionLearning';
import { InductionSidebar } from './InductionSidebar';
import { InductionTopbar } from './InductionTopbar';
import '../../induction.css';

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

  if (loading) {
    return (
      <div className="flex h-dvh items-center justify-center bg-slate-50 text-sm font-medium text-slate-600 dark:bg-slate-950 dark:text-slate-300">
        Restoring your saved induction progress…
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

  return (
    <div className="induction-shell flex h-dvh w-full overflow-hidden antialiased">
      <InductionSidebar
        employee={employee}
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
