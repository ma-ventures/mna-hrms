import { Suspense, lazy, useEffect, type ComponentType, type ReactNode } from 'react';
import { AppToasts } from './components/layout/AppToasts';
import { ViewSwitchPill } from './components/layout/ViewSwitchPill';
import { Route, Routes, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth, Login, type UserRole } from './modules/auth';
import { AppLayout } from './components/layout/AppLayout';
import { ErrorBoundary } from './components/layout/ErrorBoundary';
import { PageLoading } from './components/ui/PageLoading';

/**
 * Pages load on demand: each is its own file, downloaded the first time it's opened,
 * so the app starts without fetching every module up front. (The installed app's
 * service worker still keeps them all for offline use, in the background.)
 */
function page<K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) {
  return lazy(() => load().then((m) => ({ default: m[name] })));
}
const Dashboard = page(() => import('./modules/dashboard/Dashboard'), 'Dashboard');
const InductionApp = page(() => import('./modules/onboarding/InductionApp'), 'InductionApp');
const LeaveManagement = page(() => import('./modules/leave/LeaveManagement'), 'LeaveManagement');
const EmployeeDirectory = page(() => import('./modules/employees/EmployeeDirectory'), 'EmployeeDirectory');
const EmployeeDetailsPage = page(() => import('./modules/employees/EmployeeDetailsPage'), 'EmployeeDetailsPage');
const MyIdCardPage = page(() => import('./modules/employees/MyIdCardPage'), 'MyIdCardPage');
const VerifyIdCardPage = page(() => import('./modules/employees/VerifyIdCardPage'), 'VerifyIdCardPage');
const AttendanceManagement = page(() => import('./modules/attendance/AttendanceManagement'), 'AttendanceManagement');
const LiveAttendancePage = page(() => import('./modules/attendance/LiveAttendancePage'), 'LiveAttendancePage');
const SettingsManagement = page(() => import('./modules/settings/SettingsManagement'), 'SettingsManagement');
const RecruitmentPipeline = page(() => import('./modules/recruitment/RecruitmentPipeline'), 'RecruitmentPipeline');
const WalkInPublicForm = page(() => import('./modules/recruitment/WalkInPublicForm'), 'WalkInPublicForm');
const PayrollManagement = page(() => import('./modules/payroll/PayrollManagement'), 'PayrollManagement');
const MyPayslips = page(() => import('./modules/payroll/MyPayslips'), 'MyPayslips');
const LettersManagement = page(() => import('./modules/letters/LettersManagement'), 'LettersManagement');
const OffboardingManagement = page(() => import('./modules/offboarding/OffboardingManagement'), 'OffboardingManagement');
const AssetsManagement = page(() => import('./modules/assets/AssetsManagement'), 'AssetsManagement');
const AuditLogs = page(() => import('./modules/audit/AuditLogs'), 'AuditLogs');
import { SessionEndedScreen } from './components/auth/SessionEndedScreen';
import { LoadingScreen } from './components/ui/LoadingScreen';
import { RETURN_TO_KEY } from './components/auth/SessionEndedScreen';
import { afterSignInPath } from './modules/auth/afterSignIn';
import {
  INDUCTION_COMPLETED_PATH,
  inductionView,
  showsInductionCompletion,
  startsInInduction,
} from './modules/onboarding/firstLogin';
/**
 * The induction opens only in a view that shows it (an employee, or a team lead / HR in
 * Employee View) and only while it is still to do (or its "completed" message after a
 * Super Admin override is still unseen). Everyone else, including anyone who has finished
 * it, goes to the dashboard: so the browser's Back button cannot reopen it once done.
 */
function InductionGate({ children }: { children: ReactNode }) {
  const { user, employeeMode } = useAuth();
  const open =
    user &&
    inductionView(user.role, employeeMode) &&
    (Boolean(user.inductionPending) || showsInductionCompletion(user, employeeMode));
  if (user && !open) return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

function ProtectedRoute({
  children,
  withLayout = true,
  allowedRoles,
  requiredPermissions,
}: {
  children: ReactNode;
  withLayout?: boolean;
  allowedRoles?: UserRole[];
  requiredPermissions?: string[];
}) {
  const { user, loading, hasPermission, employeeMode } = useAuth();
  const location = useLocation();

  // A signed-in page has opened: the page saved by the "session ended" screen
  // has served its purpose (see afterSignInPath).
  useEffect(() => {
    if (user) sessionStorage.removeItem(RETURN_TO_KEY);
  }, [user]);

  if (loading) {
    return <LoadingScreen />;
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (user.isOffboardedGraceAccess && location.pathname !== '/official-letters') {
    return <Navigate to="/official-letters" replace />;
  }

  // A new joiner sees only the induction until its Grand Final Quiz is passed
  // (a team lead or HR only while in their Employee View).
  if (startsInInduction(user, employeeMode) && !location.pathname.startsWith('/induction')) {
    return <Navigate to="/induction" replace />;
  }

  // A Super Admin completed the induction for them: show the Grand Final Quiz result
  // page, with its "induction completed" message, once.
  if (showsInductionCompletion(user, employeeMode) && location.pathname !== INDUCTION_COMPLETED_PATH) {
    return <Navigate to={INDUCTION_COMPLETED_PATH} replace />;
  }

  if (allowedRoles || requiredPermissions) {
    const roleAllowed =
      user.role === 'SUPER_ADMIN' || Boolean(allowedRoles?.includes(user.role));
    const permAllowed = Boolean(
      requiredPermissions?.some((perm) => hasPermission(perm)),
    );

    if (!roleAllowed && !permAllowed) {
      const deniedView = (
        <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-rose-200 dark:border-rose-900/50 p-8 shadow-xs max-w-lg mx-auto text-center space-y-3 mt-10">
          <div className="text-xs font-black uppercase tracking-widest text-rose-600">
            403 &bull; Access Denied
          </div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            Permission Required
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            You do not have the required role or permission to access this module. Contact your SuperAdmin if you need access.
          </p>
        </div>
      );
      return withLayout ? <AppLayout>{deniedView}</AppLayout> : deniedView;
    }
  }

  // Inside the layout, so only the content area waits while a page's code loads, and the menu
  // stays usable if a page fails (the layout rebuilds this part when another page opens).
  return withLayout ? (
    <AppLayout>
      <ErrorBoundary>
        <Suspense fallback={<PageLoading />}>{children}</Suspense>
      </ErrorBoundary>
    </AppLayout>
  ) : (
    children
  );
}

/**
 * Pages only for signed-out people (the login page). Someone already signed in
 * goes where afterSignInPath says (usually the dashboard); `replace` keeps /login out of the history, so
 * Back doesn't bounce them there. They reach /login again only by logging out.
 */
function GuestOnlyRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return <LoadingScreen />;
  }
  // Must match the login form's own redirect: both run once the user is set.
  if (user) return <Navigate to={afterSignInPath(user)} replace />;
  return children;
}

function AppRoutes() {
  const { user } = useAuth();

  return (
    <Routes>
      <Route
        path="/"
        element={user ? <Navigate to="/dashboard" replace /> : <Navigate to="/login" replace />}
      />
      <Route path="/login" element={<GuestOnlyRoute><Login /></GuestOnlyRoute>} />
      <Route path="/walk-in" element={<WalkInPublicForm />} />
      <Route path="/verify-id/:employeeCode" element={<VerifyIdCardPage />} />

      {/* Authenticated Routes wrapped in AppLayout */}
      <Route
        path="/dashboard"
        element={
          <ProtectedRoute>
            <Dashboard />
          </ProtectedRoute>
        }
      />
      {/* The induction has its own layout (see onboarding/routes/induction.routes.tsx). */}
      <Route
        path="/induction/*"
        element={
          <ProtectedRoute withLayout={false}>
            <InductionGate>
              <InductionApp />
            </InductionGate>
          </ProtectedRoute>
        }
      />
      <Route
        path="/employees"
        element={
          <ProtectedRoute
            requiredPermissions={['employees:manage_all', 'documents:vault_all']}
          >
            <EmployeeDirectory />
          </ProtectedRoute>
        }
      />
      <Route
        path="/employees/:id"
        element={
          <ProtectedRoute
            requiredPermissions={['employees:manage_all', 'documents:vault_all']}
          >
            <EmployeeDetailsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/attendance"
        element={
          <ProtectedRoute>
            <AttendanceManagement />
          </ProtectedRoute>
        }
      />
      <Route
        path="/live-attendance/*"
        element={
          <ProtectedRoute
            allowedRoles={['HR_ADMIN', 'HR_COORDINATOR', 'TEAM_LEADER']}
            requiredPermissions={['attendance:latecomer_control']}
          >
            <LiveAttendancePage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/leave"
        element={
          <ProtectedRoute>
            <LeaveManagement />
          </ProtectedRoute>
        }
      />
      <Route
        path="/payroll"
        element={
          <ProtectedRoute
            requiredPermissions={['payroll:run', 'payroll:salary_manage']}
          >
            <PayrollManagement />
          </ProtectedRoute>
        }
      />
      <Route
        path="/official-letters"
        element={
          <ProtectedRoute>
            <MyPayslips />
          </ProtectedRoute>
        }
      />
      <Route
        path="/my-payslips"
        element={<Navigate to="/official-letters" replace />}
      />
      <Route
        path="/recruitment"
        element={
          <ProtectedRoute
            allowedRoles={['TEAM_LEADER']}
            requiredPermissions={['recruitment:manage_all', 'recruitment:question_bank_manage']}
          >
            <RecruitmentPipeline />
          </ProtectedRoute>
        }
      />
      <Route
        path="/letters"
        element={
          <ProtectedRoute
            requiredPermissions={['letters:release']}
          >
            <LettersManagement />
          </ProtectedRoute>
        }
      />
      <Route
        path="/offboarding"
        element={
          <ProtectedRoute>
            <OffboardingManagement />
          </ProtectedRoute>
        }
      />
      <Route
        path="/my-id-card"
        element={
          <ProtectedRoute>
            <MyIdCardPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/assets"
        element={
          <ProtectedRoute>
            <AssetsManagement />
          </ProtectedRoute>
        }
      />
      <Route
        path="/settings"
        element={
          <ProtectedRoute
            requiredPermissions={['roles:manage']}
          >
            <SettingsManagement />
          </ProtectedRoute>
        }
      />
      <Route
        path="/audit-logs"
        element={
          <ProtectedRoute allowedRoles={['SUPER_ADMIN']}>
            <AuditLogs />
          </ProtectedRoute>
        }
      />

      <Route
        path="*"
        element={user ? <Navigate to="/dashboard" replace /> : <Navigate to="/login" replace />}
      />
    </Routes>
  );
}

export default function App() {
  return (
    <AuthProvider>
      {/* Pages outside the layout (login is built in; walk-in form, ID check, induction load on demand). */}
      <Suspense fallback={<LoadingScreen />}>
        <AppRoutes />
      </Suspense>
      <SessionEndedScreen />
      <AppToasts />
      <ViewSwitchPill />
    </AuthProvider>
  );
}
