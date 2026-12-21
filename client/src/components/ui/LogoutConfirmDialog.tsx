import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { useAuth } from '../../modules/auth';

/** How long "Logging out…" shows before the session ends. */
const LOGOUT_DELAY_MS = 1200;

/**
 * "Confirm Logout" dialog shared by the HRMS layout and the induction: asks first,
 * then shows "Logging out…" with a progress bar for a moment before signing out.
 */
export function LogoutConfirmDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [loggingOut, setLoggingOut] = useState(false);

  if (!open) return null;

  const confirmLogout = () => {
    if (loggingOut) return;
    setLoggingOut(true);
    window.setTimeout(() => {
      logout();
      navigate('/login');
    }, LOGOUT_DELAY_MS);
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
      <div className="w-full max-w-sm bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-4">
        {loggingOut ? (
          <div className="logout-progress-view" role="status" aria-live="polite">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <LogOut className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Logging out…</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Ending your session securely</p>
              </div>
            </div>
            <div className="mt-5 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="logout-progress-bar h-full rounded-full bg-rose-600"
                style={{ animationDuration: `${LOGOUT_DELAY_MS}ms` }}
              />
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <LogOut className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Confirm Logout</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  Are you sure you want to log out of{' '}
                  <span className="font-semibold text-slate-800 dark:text-slate-200">{user?.name}</span>
                  &apos;s session?
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmLogout}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-xs cursor-pointer"
              >
                Yes, Logout
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
