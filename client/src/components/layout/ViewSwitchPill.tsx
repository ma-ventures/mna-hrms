import { useEffect, useRef, useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { ROLES, useAuth } from '../../modules/auth';

/**
 * A small pill saying which view someone just switched to ("Switched to Employee View",
 * "Switched to HR Admin view"). It watches the view itself, so every way of switching shows it:
 * the sidebar, the phone Menu, a notification that opens in the other view, the induction.
 * Signing in or out changes the person too, so it stays quiet then.
 */
export function ViewSwitchPill() {
  const { user, employeeMode } = useAuth();
  const userId = user?.id;
  const ownView = user ? (ROLES[user.role]?.title ?? user.role) : '';
  const last = useRef({ userId, employeeMode });
  // The id restarts the animation when they switch again while the pill is still up.
  const [pill, setPill] = useState<{ id: number; view: string } | null>(null);

  useEffect(() => {
    const prev = last.current;
    last.current = { userId, employeeMode };
    if (prev.userId !== userId) {
      setPill(null);
      return;
    }
    if (!userId || prev.employeeMode === employeeMode) return;
    setPill((p) => ({ id: (p?.id ?? 0) + 1, view: employeeMode ? 'Employee View' : `${ownView} view` }));
  }, [userId, employeeMode, ownView]);

  return (
    // Always in the page, so screen readers announce the text when it appears.
    <div role="status" className="view-switch-pill-slot">
      {pill && (
        <span key={pill.id} className="view-switch-pill" onAnimationEnd={() => setPill(null)}>
          <ArrowLeftRight className="w-3.5 h-3.5 shrink-0 text-amber-400" aria-hidden />
          <span>
            Switched to <strong>{pill.view}</strong>
          </span>
        </span>
      )}
    </div>
  );
}
