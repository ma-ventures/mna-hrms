import { useState, useEffect, useRef, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Mail, Lock, Eye, EyeOff, X, CheckCircle2, ShieldCheck, AlertCircle, ArrowRight, MonitorSmartphone } from 'lucide-react';
import { HrmsIllustration } from './HrmsIllustration';
import { notifyError, notifySuccess } from '../../services/toast';
import { BrandLogo } from '../../components/ui/BrandLogo';
import { AccountInUseError, useAuth } from './AuthContext';
import { OtpInput } from '../../components/ui/OtpInput';
import { authApi } from './auth.api';
import { DEMO_ACCOUNTS } from './demoAccounts';
import { ROLES, type ActiveDevice, type UserRole } from './types';
import { useAppSplashGone } from '../../components/pwa/appSplash';
import { FloatingInput } from '../../components/ui/FloatingInput';
import { InstallAppButton } from '../../components/pwa/InstallApp';
import { afterSignInPath } from './afterSignIn';
import { syncStatusBar } from '../../services/theme';

/** Today's date and the time, ticking every second in step with the clock. */
function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let id: number | undefined;
    // Wait for the next whole second, then tick every second, so seconds change on time.
    const start = window.setTimeout(() => {
      setNow(new Date());
      id = window.setInterval(() => setNow(new Date()), 1000);
    }, 1000 - (Date.now() % 1000));
    return () => {
      window.clearTimeout(start);
      window.clearInterval(id);
    };
  }, []);
  return now;
}

const formatDay = (d: Date) => d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
/** "today, 10:05 am" or "29 Dec, 10:05 am" */
function formatSignedIn(iso: string) {
  const d = new Date(iso);
  const day = d.toDateString() === new Date().toDateString() ? 'today' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  return `${day}, ${d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true })}`;
}
const formatTime = (d: Date) => d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true });

/** The date and time get their own tiny components, so only they re-render every second. */
function LiveDate() {
  return <>{formatDay(useNow())}</>;
}
function LiveTime() {
  return <>{formatTime(useNow())}</>;
}


/**
 * Turns a forgot-password error into a short title + one friendly line.
 * Raw technical errors (SMTP, network, server) never reach the user as-is.
 */
interface FriendlyError {
  title: string;
  detail: string;
  /** Safe reason from the server, e.g. "The email server rejected our sign-in details." */
  reason?: string;
  code?: string;
  ref?: string;
  hint?: string;
}

/** What to do next, per server error code. */
const SMTP_HINTS: Record<string, string> = {
  SMTP_AUTH: 'The HRMS email account needs its SMTP username/password (or Gmail App Password) updated.',
  SMTP_UNREACHABLE: 'The email server host/port may be wrong, or the network is blocking it.',
  SMTP_TLS: 'The SMTP secure/port setting may not match the email server (465 = secure, 587 = STARTTLS).',
  SMTP_RECIPIENT: 'Check that the email address on your HRMS account is correct.',
  SMTP_BUSY: 'Wait a few minutes and try again.',
  SMTP_ERROR: 'Please share the code and reference below with HR or IT.',
};

function friendlyForgotError(raw: string): FriendlyError {
  const msg = raw.trim();
  // Newer servers send: "... Reason: <text> (Code: SMTP_X, Ref: <time>)"
  const structured = msg.match(/Reason:\s*(.+?)\s*\(Code:\s*([A-Z_]+)(?:,\s*Ref:\s*([^)]+))?\)/);
  if (structured) {
    const [, reason, code, ref] = structured;
    return {
      title: "Couldn't send the reset code",
      detail: 'Your account is fine. The problem is on our email side.',
      reason,
      code,
      ref,
      hint: SMTP_HINTS[code] ?? SMTP_HINTS.SMTP_ERROR,
    };
  }
  const technical = /smtp|econn|etimedout|eauth|socket|tls|ssl|getaddrinfo|5\d\d |gmail|nodemailer|internal server/i;
  if (/couldn't send the reset code|smtp|nodemailer/i.test(msg)) {
    return {
      title: "Couldn't send the reset code",
      detail: 'Our email service is having trouble right now. Please try again in a few minutes, or contact HR if it keeps happening.',
    };
  }
  if (/failed to fetch|network|load failed/i.test(msg)) {
    return { title: "Can't reach the server", detail: 'Check your internet connection and try again.' };
  }
  if (technical.test(msg) || msg.length > 160) {
    return { title: 'Something went wrong', detail: 'Please try again in a moment. If it keeps happening, contact HR.' };
  }
  if (/expired/i.test(msg)) return { title: 'Code expired', detail: msg };
  if (/otp|code/i.test(msg) && /invalid|incorrect|wrong/i.test(msg)) return { title: 'Incorrect code', detail: msg };
  if (/password/i.test(msg)) return { title: 'Check your password', detail: msg };
  return { title: 'Please check and try again', detail: msg };
}

export function Login() {
  // Subtitle starts typing once the heading has finished.
  // In the installed app, the logo animation and heading wait until the launch screen is going away.
  const splashGone = useAppSplashGone();
  const navigate = useNavigate();
  const { login } = useAuth();
  const [loading, setLoading] = useState(false);

  // Phones: the login's top is navy, so the status bar stays navy here (white inside the app).
  useEffect(() => {
    document.documentElement.dataset.statusBar = 'navy';
    syncStatusBar();
    return () => {
      delete document.documentElement.dataset.statusBar;
      syncStatusBar();
    };
  }, []);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');

  // Devices already using the account; set only after the right password, before signing in.
  const [inUseOn, setInUseOn] = useState<ActiveDevice[] | null>(null);
  const inUseDialog = useRef<HTMLDialogElement>(null);
  const stayOut = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!inUseOn) return;
    inUseDialog.current?.showModal();
    stayOut.current?.focus(); // so a second Enter doesn't sign the other device out
  }, [inUseOn]);

  const [forgotOpen, setForgotOpen] = useState(false);
  // True while the forgot-password popup plays its closing animation.
  const [forgotClosing, setForgotClosing] = useState(false);
  const closeForgot = () => {
    setForgotClosing(true);
    window.setTimeout(() => {
      setForgotOpen(false);
      setForgotClosing(false);
    }, 160);
  };
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotStep, setForgotStep] = useState<'EMAIL' | 'OTP' | 'PASSWORD' | 'DONE'>('EMAIL');
  const [forgotOtp, setForgotOtp] = useState('');
  const [otpSecondsLeft, setOtpSecondsLeft] = useState(300);
  const [forgotNewPassword, setForgotNewPassword] = useState('');
  const [forgotConfirmPassword, setForgotConfirmPassword] = useState('');
  const [showForgotNewPassword, setShowForgotNewPassword] = useState(false);
  const [showForgotConfirmPassword, setShowForgotConfirmPassword] = useState(false);
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotError, setForgotError] = useState('');
  const [selectedRole, setSelectedRole] = useState<UserRole | null>(null);

  useEffect(() => {
    if (!forgotOpen || forgotStep !== 'OTP' || otpSecondsLeft <= 0) return;
    const timer = setInterval(() => {
      setOtpSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [forgotOpen, forgotStep, otpSecondsLeft]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');

    if (!email.trim()) {
      const msg = 'Please provide your work email address.';
      setError(msg);
      notifyError(msg);
      return;
    }
    if (!password.trim()) {
      const msg = 'Please enter your portal password.';
      setError(msg);
      notifyError(msg);
      return;
    }

    await signIn(false);
  };

  const signIn = async (signOutOthers: boolean) => {
    setLoading(true);
    try {
      const profile = await login(email, password, signOutOthers);
      // Phones: at the bottom, apart from the notification pop-ups at the top. Desktop: the usual top right.
      const isPhone = window.matchMedia('(max-width: 767px)').matches;
      notifySuccess('Signed in successfully.', isPhone ? { position: 'bottom-center' } : undefined);
      // Same destination as GuestOnlyRoute, which also redirects once the user
      // is set (induction on a first sign-in, the saved page, or the dashboard).
      // replace: the login page leaves the history, so Back can't return to it.
      navigate(afterSignInPath(profile), { replace: true });
    } catch (err: any) {
      if (err instanceof AccountInUseError) {
        setInUseOn(err.devices);
        return;
      }
      setInUseOn(null);
      const msg = err?.message || 'Authentication failed. Please verify credentials.';
      setError(msg);
      notifyError(msg);
    } finally {
      setLoading(false);
    }
  };

  const sendOtpRequest = async () => {
    setForgotError('');
    if (!forgotEmail.trim()) return;
    try {
      setForgotLoading(true);
      await authApi.forgotPassword({ email: forgotEmail.trim() });
      setForgotOtp('');
      setOtpSecondsLeft(300);
      setForgotStep('OTP');
    } catch (err: any) {
      setForgotError(err?.message || 'Failed to send OTP.');
    } finally {
      setForgotLoading(false);
    }
  };

  const handleForgotSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await sendOtpRequest();
  };

  const handleVerifyOtpSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setForgotError('');
    if (otpSecondsLeft <= 0) {
      setForgotError('OTP expired (5 minutes limit). Please click Resend OTP.');
      return;
    }
    try {
      setForgotLoading(true);
      await authApi.verifyOtp({
        email: forgotEmail.trim(),
        otp: forgotOtp.trim(),
      });
      setForgotStep('PASSWORD');
    } catch (err: any) {
      setForgotError(err?.message || 'Invalid or expired OTP.');
    } finally {
      setForgotLoading(false);
    }
  };

  const handleResetSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setForgotError('');
    const pwd = forgotNewPassword.trim();
    if (pwd.length < 4 || pwd.length > 10) {
      setForgotError('Password must be between 4 and 10 characters.');
      return;
    }
    if (pwd !== forgotConfirmPassword.trim()) {
      setForgotError('Passwords do not match.');
      return;
    }
    try {
      setForgotLoading(true);
      await authApi.resetPassword({
        email: forgotEmail.trim(),
        otp: forgotOtp.trim(),
        newPassword: pwd,
      });
      setEmail(forgotEmail.trim());
      setPassword('');
      setForgotStep('DONE');
      setTimeout(() => {
        closeForgot();
        setForgotStep('EMAIL');
        setForgotEmail('');
        setForgotOtp('');
        setForgotNewPassword('');
        setForgotConfirmPassword('');
      }, 2200);
    } catch (err: any) {
      setForgotError(err?.message || 'Failed to reset password.');
    } finally {
      setForgotLoading(false);
    }
  };

  const handleQuickFill = (roleKey: UserRole) => {
    if (!DEMO_ACCOUNTS) return;
    setSelectedRole(roleKey);
    setEmail(DEMO_ACCOUNTS[roleKey].email);
    setPassword(DEMO_ACCOUNTS[roleKey].password);
    setError('');
  };

  return (
    // html/body/#root are overflow:hidden app-wide, so this page scrolls itself.
    <div className="h-full w-full overflow-y-auto overscroll-contain flex flex-col lg:flex-row bg-[#072b53] lg:bg-white selection:bg-blue-100 selection:text-blue-900 font-sans">
      {/* Left Column: Mark Anthony Ventures Corporate Showcase */}
      <div className="relative w-full lg:w-[48%] xl:w-[50%] shrink-0 lg:min-h-full bg-gradient-to-br from-[#062548] via-[#072b53] to-[#041c38] flex flex-col justify-between px-6 pt-[max(3rem,env(safe-area-inset-top))] pb-20 sm:p-10 sm:pb-20 lg:p-12 xl:p-14 overflow-hidden text-white">
        <div className="absolute -top-24 -left-24 w-96 h-96 rounded-full bg-[#133d6d] opacity-35 pointer-events-none" />
        {/* Phones: gold hairlines like the ID card header and a soft glow behind the logo. */}
        <div
          aria-hidden
          className="lg:hidden absolute inset-0 pointer-events-none"
          style={{
            backgroundImage:
              'radial-gradient(70% 90% at 50% 35%, rgba(56,120,200,0.35) 0%, transparent 70%), repeating-linear-gradient(135deg, rgba(251,191,36,0.06) 0 1px, transparent 1px 10px)',
          }}
        />
        {/* Desktop: a thin gold line where the panel meets the form. */}
        <div
          aria-hidden
          className="hidden lg:block absolute top-0 right-0 bottom-0 w-[2px] pointer-events-none bg-gradient-to-b from-transparent via-amber-400/80 to-transparent"
        />
        <div className={`relative z-10 flex flex-col items-center lg:items-start ${splashGone ? 'brand-intro' : 'brand-intro-wait'}`}>
          <div className="hidden lg:block"><BrandLogo size="lg" light fullName splitCrest /></div>
          {/* Phones: no room beside the logo, so the full name goes under it. */}
          <div className="lg:hidden"><BrandLogo size="lg" light showSubtitle={false} splitCrest /></div>
          <p data-part="product" className="lg:hidden mt-3 text-[9px] font-extrabold uppercase tracking-[0.14em] text-amber-400/90">
            Human Resource Management System
          </p>
          {/* Phones: today's date under the logo. */}
          <p data-part="date" className="lg:hidden mt-1.5 text-[12px] font-medium text-slate-300/90 tracking-wide"><LiveDate /></p>
        </div>

        <div className="relative z-10 my-auto pt-8 pb-4 w-full hidden lg:flex flex-col items-center">
          {/* Sized by screen height so it fits on short laptop screens. */}
          <HrmsIllustration className="w-[min(100%,calc((100vh-260px)*1.41))]!" />

        </div>

        <div className="relative z-10 hidden lg:flex items-center pt-3 border-t border-white/10">
          <span className="text-slate-400 text-[11px]">&copy; {new Date().getFullYear()} Mark Anthony Ventures</span>
        </div>
      </div>

      {/* Right Column: Enlarged, Professional Authentication Card */}
      <div className={`${splashGone ? 'login-sheet-in' : 'login-sheet-wait'} relative z-10 -mt-8 sm:-mt-10 lg:mt-0 flex-1 flex flex-col justify-start lg:justify-center-safe items-center rounded-t-[28px] lg:rounded-none px-6 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:px-12 sm:py-12 lg:px-16 xl:px-20 bg-white shadow-[0_-12px_30px_-18px_rgba(2,12,27,0.45)] lg:shadow-none overflow-hidden lg:min-h-full`}>
        {/* Desktop: a soft navy / gold wash in the corners and a faint dot grid, in the brand colours. */}
        <div
          aria-hidden
          className="hidden lg:block absolute inset-0 pointer-events-none"
          style={{
            backgroundImage:
              'radial-gradient(45% 40% at 100% 0%, rgba(7,43,83,0.07), transparent 70%), radial-gradient(40% 35% at 0% 100%, rgba(251,191,36,0.08), transparent 70%), radial-gradient(rgba(7,43,83,0.035) 1px, transparent 1px)',
            backgroundSize: 'auto, auto, 22px 22px',
          }}
        />

        {/* Phones: a grab handle, like an app sheet. */}
        <div aria-hidden className="lg:hidden w-10 h-1 rounded-full bg-slate-200 mb-6" />

        {/* Desktop: today's date and the time above the card. */}
        <div className="hidden lg:flex relative z-10 w-full max-w-[510px] items-center justify-between mb-5 text-[13px]">
          <span className="font-medium text-slate-500"><LiveDate /></span>
          <span className="font-medium text-slate-500 tabular-nums tracking-wide"><LiveTime /></span>
        </div>

        <div className="relative z-10 w-full max-w-[480px] sm:max-w-[510px] bg-white sm:rounded-lg sm:shadow-[0_16px_50px_-12px_rgba(0,0,0,0.14)] sm:border sm:border-slate-100 p-0 sm:p-12">
          {/* Static text with one soft fade, so the logo is the only thing moving on the page. */}
          <div className={`text-center mb-6 sm:mb-8 transition-opacity duration-500 ease-out ${splashGone ? 'opacity-100' : 'opacity-0'}`}>
            <h2
              className="text-3xl sm:text-4xl font-serif font-black text-[#072b53] tracking-tight"
              style={{ fontFamily: 'Georgia, Cambria, "Times New Roman", Times, serif' }}
            >
              Welcome Back
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 font-medium mt-2 tracking-wide">
              Sign in to your <span className="text-[#072b53] font-bold">Human Resource Management System</span>
            </p>
          </div>

          {error && (
            <div className="mb-6 p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2.5">
              <div className="w-2 h-2 rounded-full bg-rose-600 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            <FloatingInput
              label="Work Email Address"
              typeLabel={{ start: splashGone, delayMs: 1000 }}
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              icon={<Mail className="w-5 h-5 stroke-[1.8]" />}
            />

            <div>
              <FloatingInput
                label="Account Password"
                typeLabel={{ start: splashGone, delayMs: 1000 + 18 * 20 + 60 }}
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                icon={<Lock className="w-5 h-5 stroke-[1.8]" />}
                trailing={
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="h-full pr-4 pl-2 flex items-center text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-5 h-5 stroke-[1.8]" /> : <Eye className="w-5 h-5 stroke-[1.8]" />}
                  </button>
                }
              />

              <div className="text-right mt-2.5">
                <button
                  type="button"
                  onClick={() => setForgotOpen(true)}
                  className="text-xs font-bold text-slate-600 hover:text-[#072b53] hover:underline transition-colors cursor-pointer"
                >
                  Forgot Password?
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="group w-full mt-4 py-3.5 sm:py-4 px-6 rounded-xl font-bold text-sm sm:text-base text-white inline-flex items-center justify-center gap-2 bg-gradient-to-b from-[#0b3a6e] to-[#072b53] shadow-[0_10px_24px_-10px_rgba(7,43,83,0.7),inset_0_1px_0_rgba(255,255,255,0.12)] transition-all duration-150 hover:from-[#0a3463] hover:to-[#041c38] active:scale-[0.99] disabled:opacity-75 cursor-pointer"
            >
              {loading ? 'Signing in…' : 'Sign in'}
              {!loading && <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />}
            </button>
          </form>

          <InstallAppButton variant="login" />

          {DEMO_ACCOUNTS && (
          <div className="mt-8 pt-5 border-t border-slate-100 text-center">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-2.5">
              Development Quick-Fill Account
            </span>
            <div className="flex flex-wrap justify-center gap-2">
              {(Object.keys(ROLES) as UserRole[]).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => handleQuickFill(r)}
                  className={`px-2.5 py-1 text-xs font-bold rounded-lg transition cursor-pointer border ${selectedRole === r
                    ? 'bg-[#072b53] text-white border-[#072b53]'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
                    }`}
                >
                  {ROLES[r].title}
                </button>
              ))}
            </div>

            {selectedRole && (
              <div className="mt-3 p-3 rounded-lg bg-slate-50 border border-slate-200 text-left text-[11px] space-y-1">
                <div className="flex items-center justify-between font-bold text-slate-800">
                  <span>{DEMO_ACCOUNTS[selectedRole].personName}</span>
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">
                    {DEMO_ACCOUNTS[selectedRole].employeeId}
                  </span>
                </div>
                <div className="text-slate-600">
                  Email: <span className="font-mono font-semibold">{DEMO_ACCOUNTS[selectedRole].email}</span>
                </div>
                <div className="text-slate-600">
                  Password: <span className="font-mono font-semibold">{DEMO_ACCOUNTS[selectedRole].password}</span>
                </div>
              </div>
            )}
          </div>
          )}
        </div>

        {/* Desktop: where to go when sign-in doesn't work. */}
        <div className="hidden lg:flex relative z-10 w-full max-w-[510px] mt-5 justify-center text-xs text-slate-500">
          <span>Trouble signing in? Contact HR.</span>
        </div>

        {/* Phones: the same sign-in help as desktop, then a quiet footer. */}
        <div className="lg:hidden w-full max-w-[480px] mt-auto pt-6 flex justify-center text-xs text-slate-500">
          <span>Trouble signing in? Contact HR.</span>
        </div>
        <div className="lg:hidden pt-3 text-center text-[10.5px] text-slate-400">
          &copy; {new Date().getFullYear()} Mark Anthony Ventures
        </div>
      </div>

      {inUseOn && (
        <dialog
          ref={inUseDialog}
          onClose={() => setInUseOn(null)}
          aria-labelledby="in-use-title"
          aria-describedby="in-use-note"
          className="animate-modal-in m-auto w-[calc(100%-2rem)] max-w-md max-h-[calc(100%-2rem)] overflow-y-auto rounded-lg border border-slate-200 bg-white p-5 sm:p-7 shadow-2xl backdrop:bg-slate-900/60"
        >
          <div className="w-12 h-12 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center mb-4">
            <MonitorSmartphone className="w-6 h-6" aria-hidden />
          </div>
          <h3 id="in-use-title" className="text-xl font-bold text-slate-900">
            {inUseOn.length === 1 ? 'Account in use on 1 other device' : `Account in use on ${inUseOn.length} other devices`}
          </h3>
          <ul className="mt-4 divide-y divide-slate-100 rounded-lg border border-slate-200">
            {inUseOn.map((d, i) => (
              <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-3 px-3.5 py-2.5 text-sm">
                <span className="font-semibold text-slate-900">{d.device}</span>
                <span className="text-xs text-slate-500">Signed in {formatSignedIn(d.signedInAt)}</span>
              </li>
            ))}
          </ul>
          <p id="in-use-note" className="mt-4 text-sm text-slate-600 leading-relaxed">
            If you continue, {inUseOn.length === 1 ? 'that device' : 'those devices'} will be signed out.
          </p>
          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={loading}
              onClick={() => void signIn(true)}
              className="px-4 py-2.5 rounded-lg border border-slate-300 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
            >
              {loading ? 'Signing in…' : 'Sign in anyway'}
            </button>
            <button
              type="button"
              ref={stayOut}
              disabled={loading}
              onClick={() => inUseDialog.current?.close()}
              className="px-4 py-2.5 rounded-lg bg-[#072b53] text-sm font-bold text-white hover:bg-[#0a3a70] disabled:opacity-60 cursor-pointer"
            >
              Don't sign in
            </button>
          </div>
        </dialog>
      )}

      {forgotOpen && (
        <div className={`fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto ${forgotClosing ? 'animate-overlay-out' : 'animate-overlay-in'}`}>
          <div className={`relative w-full max-w-md max-h-full overflow-y-auto bg-white rounded-lg shadow-2xl border border-slate-200 p-5 sm:p-7 my-auto ${forgotClosing ? 'animate-modal-out' : 'animate-modal-in'}`}>
            <button
              type="button"
              onClick={closeForgot}
              className="absolute top-4 right-4 p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="w-12 h-12 rounded-lg bg-blue-50 text-[#072b53] flex items-center justify-center mb-4">
              <ShieldCheck className="w-6 h-6" />
            </div>

            <h3 className="text-xl font-bold text-slate-900">Reset Portal Password</h3>
            <p className="text-xs text-slate-500 mt-1 mb-5 leading-relaxed">
              {forgotStep === 'EMAIL'
                ? 'Enter your registered work email address to receive a 6-digit OTP.'
                : forgotStep === 'OTP'
                ? `Enter the 6-digit OTP sent to ${forgotEmail} within 5 minutes.`
                : forgotStep === 'PASSWORD'
                ? 'OTP verified! Set your new password (4 to 10 characters).'
                : 'Your password has been updated securely.'}
            </p>

            {forgotError && (() => {
              const fe = friendlyForgotError(forgotError);
              return (
              <div
                key={forgotError}
                role="alert"
                className="forgot-error mb-4 flex items-start gap-3 p-3.5 rounded-lg bg-rose-50/80 border border-rose-200"
              >
                <div className="w-8 h-8 rounded-lg bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                  <AlertCircle className="w-4 h-4 stroke-[2.2]" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-rose-800">{fe.title}</p>
                  <p className="text-xs text-rose-700/90 mt-0.5 leading-relaxed">{fe.detail}</p>
                  {fe.reason && (
                    <div className="mt-2.5 rounded-lg bg-white/70 border border-rose-100 px-2.5 py-2 space-y-1">
                      <p className="text-[11px] text-slate-700 leading-snug">
                        <span className="font-semibold text-slate-900">What happened: </span>
                        {fe.reason}
                      </p>
                      {fe.hint && (
                        <p className="text-[11px] text-slate-600 leading-snug">
                          <span className="font-semibold text-slate-900">Fix: </span>
                          {fe.hint}
                        </p>
                      )}
                      <p className="pt-0.5 text-[10px] font-mono text-slate-400 select-all">
                        {fe.code}
                        {fe.ref && ` · ${fe.ref}`}
                      </p>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setForgotError('')}
                  aria-label="Dismiss"
                  className="p-1 -m-1 rounded-md text-rose-400 hover:text-rose-600 hover:bg-rose-100 transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              );
            })()}

            {forgotStep === 'DONE' ? (
              <div className="p-4 rounded-lg bg-emerald-50 text-emerald-800 text-xs font-semibold flex items-center gap-2.5 border border-emerald-200">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                <span>Password updated successfully! You can now sign in with your new password.</span>
              </div>
            ) : forgotStep === 'OTP' ? (
              <form onSubmit={handleVerifyOtpSubmit} className="space-y-4">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="text-slate-700 uppercase tracking-wider">6-Digit OTP</span>
                  <span
                    className={`px-2 py-0.5 rounded-full font-mono ${
                      otpSecondsLeft > 10
                        ? 'bg-amber-50 text-amber-700 border border-amber-200'
                        : 'bg-rose-50 text-rose-700 border border-rose-200'
                    }`}
                  >
                    {otpSecondsLeft > 0
                      ? `${Math.floor(otpSecondsLeft / 60)}:${String(otpSecondsLeft % 60).padStart(2, '0')} left`
                      : 'Expired'}
                  </span>
                </div>
                <OtpInput value={forgotOtp} onChange={setForgotOtp} autoFocus />

                <div className="flex items-center justify-between text-[11px]">
                  <button
                    type="button"
                    onClick={() => setForgotStep('EMAIL')}
                    className="text-slate-500 hover:text-slate-700 font-semibold cursor-pointer"
                  >
                    Change Email
                  </button>
                  <button
                    type="button"
                    disabled={forgotLoading || otpSecondsLeft > 0}
                    onClick={() => void sendOtpRequest()}
                    className="text-[#072b53] font-bold hover:underline disabled:opacity-40 cursor-pointer"
                  >
                    Resend OTP
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={forgotLoading || otpSecondsLeft <= 0 || forgotOtp.length < 6}
                  className="w-full py-2.5 rounded-lg text-xs font-bold text-white bg-[#072b53] hover:bg-[#041c38] disabled:opacity-50 cursor-pointer transition shadow-xs"
                >
                  {forgotLoading ? 'Verifying...' : 'Verify OTP'}
                </button>
              </form>
            ) : forgotStep === 'PASSWORD' ? (
              <form onSubmit={handleResetSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                    New Password (4 to 10 characters)
                  </label>
                  <div className="relative">
                    <input
                      type={showForgotNewPassword ? 'text' : 'password'}
                      value={forgotNewPassword}
                      onChange={(e) => setForgotNewPassword(e.target.value)}
                      placeholder="Enter new password"
                      minLength={4}
                      maxLength={10}
                      required
                      className="w-full px-4 py-3 pr-11 rounded-lg border border-slate-300 text-base sm:text-sm focus:outline-none focus:border-[#072b53] bg-white text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => setShowForgotNewPassword((v) => !v)}
                      aria-label={showForgotNewPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      {showForgotNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                    Confirm New Password
                  </label>
                  <div className="relative">
                    <input
                      type={showForgotConfirmPassword ? 'text' : 'password'}
                      value={forgotConfirmPassword}
                      onChange={(e) => setForgotConfirmPassword(e.target.value)}
                      placeholder="Confirm new password"
                      minLength={4}
                      maxLength={10}
                      required
                      className="w-full px-4 py-3 pr-11 rounded-lg border border-slate-300 text-base sm:text-sm focus:outline-none focus:border-[#072b53] bg-white text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => setShowForgotConfirmPassword((v) => !v)}
                      aria-label={showForgotConfirmPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      {showForgotConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={forgotLoading}
                  className="w-full py-2.5 rounded-lg text-xs font-bold text-white bg-[#072b53] hover:bg-[#041c38] disabled:opacity-50 cursor-pointer transition shadow-xs"
                >
                  {forgotLoading ? 'Updating Password...' : 'Update Password'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleForgotSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                    Corporate Email
                  </label>
                  <input
                    type="email"
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    placeholder="name@markanthony.in"
                    required
                    className="w-full px-4 py-3 rounded-lg border border-slate-300 text-base sm:text-sm focus:outline-none focus:border-[#072b53] bg-white text-slate-900"
                  />
                </div>

                <div className="flex gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={closeForgot}
                    className="flex-1 py-2.5 rounded-lg text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 cursor-pointer transition"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={forgotLoading}
                    className="flex-1 py-2.5 rounded-lg text-xs font-bold text-white bg-[#072b53] hover:bg-[#041c38] disabled:opacity-50 cursor-pointer transition shadow-xs"
                  >
                    {forgotLoading ? 'Sending...' : 'Send Reset Code'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
