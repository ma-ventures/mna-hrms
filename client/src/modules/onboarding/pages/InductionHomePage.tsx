import { Navigate } from 'react-router-dom';
import { useInductionLearning } from '../hooks/useInductionLearning';
import { WelcomeVideoPage } from './WelcomeVideoPage';

/**
 * `/induction` opens with the mandatory welcome session. Once that has been
 * watched in full, the employee is sent straight to the chapter they should
 * work on next.
 */
export function InductionHomePage() {
  const { summary, welcomeVideo } = useInductionLearning();

  if (!welcomeVideo.completed) {
    return <WelcomeVideoPage />;
  }

  const current = summary.currentChapter;

  if (current) {
    if (current.kind === 'final_assessment') {
      return <Navigate to="/induction/final-assessment" replace />;
    }
    return <Navigate to={`/induction/chapters/${current.chapterNumber}`} replace />;
  }

  if (summary.finalAssessment.completed) {
    return <Navigate to="/induction/chapters/21/result" replace />;
  }

  return <Navigate to="/induction/chapters/1" replace />;
}
