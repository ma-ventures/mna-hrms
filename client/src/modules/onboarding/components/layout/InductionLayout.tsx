import { useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useInductionLearning } from '../../hooks/useInductionLearning';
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
  const { employee, chapters, learningChapters, finalAssessment, summary, welcomeVideo } =
    useInductionLearning();
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();

  const onWelcomePath =
    location.pathname === '/induction' || location.pathname === '/induction/welcome';

  // The welcome session is a hard gate: every induction route stays blocked
  // until the video has been watched in full.
  if (!welcomeVideo.completed && !onWelcomePath) {
    return <Navigate to="/induction" replace />;
  }

  return (
    <div className="induction-shell flex h-screen w-full overflow-hidden antialiased">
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
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
