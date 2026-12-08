import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Clock, LogIn, MonitorSmartphone, ShieldCheck, UserX } from 'lucide-react';
import { useAuth } from '../../modules/auth/AuthContext';

/** Where to go back to after signing in again. */
export const RETURN_TO_KEY = 'mna_return_to';

const COPY = {
  expired: {
    Icon: Clock,
    title: 'Your session has ended',
    body: "For your security, you're signed out automatically after 7 days. Sign in again to pick up where you left off.",
    tint: 'from-amber-400/25 to-amber-500/5 text-amber-500',
  },
  'signed-out': {
    Icon: UserX,
    title: "You've been signed out",
    body: 'Your session was closed, for example after a password change or when access was updated. Please sign in again.',
    tint: 'from-sky-400/25 to-sky-500/5 text-sky-500',
  },
  'other-device': {
    Icon: MonitorSmartphone,
    title: 'You signed in on another device',
    body: 'HRMS can be open on one device at a time, so this one was signed out. Notifications now go to the other device. Sign in here to switch back.',
    tint: 'from-violet-400/25 to-violet-500/5 text-violet-500',
  },
  replaced: {
    Icon: ShieldCheck,
    title: 'Signed out for your security',
    body: 'We noticed an old sign-in being reused, so we closed this session to keep your account safe. Please sign in again.',
    tint: 'from-rose-400/25 to-rose-500/5 text-rose-500',
  },
} as const;

/**
 * Shown when a session ends on its own (refresh token expired after 7 days,
 * revoked, or replaced), instead of silently dropping the user on the login page.
 */
export function SessionEndedScreen() {
  const { sessionEnded, dismissSessionEnded } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const buttonRef = useRef<HTMLButtonElement>(null);
  // Remember the page they were on when the session ended.
  const fromRef = useRef<string | null>(null);

  useEffect(() => {
    if (!sessionEnded) return;
    if (fromRef.current === null && location.pathname !== '/login') {
      fromRef.current = location.pathname + location.search;
    }
    buttonRef.current?.focus();
  }, [sessionEnded, location.pathname, location.search]);

  if (!sessionEnded) return null;
  const { Icon, title, body, tint } = COPY[sessionEnded.reason] ?? COPY.expired;
  const firstName = sessionEnded.name?.replace(/\(.*?\)/g, '').trim().split(/\s+/)[0];

  const signIn = () => {
    if (fromRef.current) sessionStorage.setItem(RETURN_TO_KEY, fromRef.current);
    fromRef.current = null;
    dismissSessionEnded();
    navigate('/login', { replace: true });
  };

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="session-ended-title"
      aria-describedby="session-ended-body"
      className="session-ended fixed inset-0 z-[300] flex items-center justify-center p-5 bg-slate-950/70 backdrop-blur-md"
    >
      <div className="session-ended-card relative w-full max-w-sm overflow-hidden rounded-3xl bg-white dark:bg-[#0f172a] border border-slate-200/80 dark:border-slate-800 shadow-[0_30px_80px_-20px_rgba(2,12,27,0.6)] text-center">
        <div className="h-1.5 bg-gradient-to-r from-[#072b53] via-amber-400 to-[#072b53]" />
        <div className="px-7 pt-9 pb-7">
          <div className="relative mx-auto w-20 h-20">
            <span className={`session-ended-ring absolute inset-0 rounded-full bg-gradient-to-br ${tint}`} />
            <span className={`session-ended-ring session-ended-ring-2 absolute inset-0 rounded-full bg-gradient-to-br ${tint}`} />
            <span className={`relative w-20 h-20 rounded-full bg-gradient-to-br ${tint} flex items-center justify-center`}>
              <Icon className="session-ended-icon w-9 h-9" strokeWidth={1.8} />
            </span>
          </div>

          <h2 id="session-ended-title" className="mt-6 text-xl font-bold text-slate-900 dark:text-white">
            {title}
          </h2>
          {firstName && <p className="mt-1 text-sm font-semibold text-[#072b53] dark:text-amber-400">See you soon, {firstName}</p>}
          <p id="session-ended-body" className="mt-3 text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
            {body}
          </p>

          <button
            ref={buttonRef}
            type="button"
            onClick={signIn}
            className="mt-7 w-full py-3 rounded-xl bg-[#072b53] hover:bg-[#0a3a6e] text-white text-sm font-bold tracking-wide flex items-center justify-center gap-2 shadow-lg shadow-[#072b53]/20 cursor-pointer transition-colors"
          >
            <LogIn className="w-4 h-4" /> Sign in again
          </button>
          <p className="mt-3 text-[11px] text-slate-400">Any unsaved changes on this page may need to be re-entered.</p>
        </div>
      </div>
    </div>
  );
}
