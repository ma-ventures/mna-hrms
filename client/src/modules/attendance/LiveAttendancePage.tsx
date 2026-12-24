import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { FILL_CARD, PAGE_FILL } from '../../components/ui/tableLayout';
import { LiveAttendanceBoard } from './components/LiveAttendanceBoard';
import { LiveMapPanel } from './components/LiveMapPanel';
import { List, Map as MapIcon } from 'lucide-react';

export const LIVE_ATTENDANCE_PATH = '/live-attendance';
const MAP_PATH = `${LIVE_ATTENDANCE_PATH}/map`;

/**
 * Live attendance, its own page like the CRM's Attendance: who is in, on site or on a
 * break right now (CRM app and office biometrics machine together), and, for HR Admin and Super
 * Admin, a map of where app users last were. Each view has its own address, so a reload
 * stays on it.
 */
export function LiveAttendancePage() {
  const { user, hasPermission, employeeMode } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const canSeeMap = user?.role === 'SUPER_ADMIN' || user?.role === 'HR_ADMIN';
  const canEditSettings = canSeeMap;
  const canSeeUnmapped = canSeeMap || user?.role === 'HR_COORDINATOR';
  const teamOnly = user?.role === 'TEAM_LEADER';
  const allowed =
    canSeeUnmapped || teamOnly || hasPermission('attendance:latecomer_control');

  // In Employee View this page isn't theirs: their own attendance is on /attendance.
  if (employeeMode || !allowed) return <Navigate to="/attendance" replace />;

  const view = pathname.startsWith(MAP_PATH) && canSeeMap ? 'map' : 'people';
  if (pathname.startsWith(MAP_PATH) && !canSeeMap) return <Navigate to={LIVE_ATTENDANCE_PATH} replace />;

  const viewSwitch = canSeeMap ? (
      <div role="tablist" aria-label="View" className="inline-flex h-9 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a]">
        {(
          [
            { key: 'people', label: 'People', icon: List, to: LIVE_ATTENDANCE_PATH },
            { key: 'map', label: 'Map', icon: MapIcon, to: MAP_PATH },
          ] as const
        ).map((t) => {
          const on = view === t.key;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => navigate(t.to)}
              className={`inline-flex items-center gap-1.5 px-3 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                on
                  ? 'bg-[#072b53] text-white dark:bg-slate-200 dark:text-slate-900'
                  : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <t.icon className="w-3.5 h-3.5" />
              <span className="max-sm:sr-only">{t.label}</span>
            </button>
          );
        })}
      </div>
  ) : null;

  return (
    <div className={view === 'people' ? PAGE_FILL : 'space-y-3'}>
      <h1 className="sr-only">Live attendance</h1>

      <section
        className={
          view === 'people'
            ? FILL_CARD
            : 'rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0f172a] shadow-xs overflow-hidden'
        }
      >
        {view === 'map' ? (
          <>
            <div className="flex justify-end p-2 border-b border-slate-200/80 dark:border-slate-800">{viewSwitch}</div>
            <LiveMapPanel />
          </>
        ) : (
          <LiveAttendanceBoard viewSwitch={viewSwitch} teamOnly={teamOnly} canEditSettings={canEditSettings} canSeeUnmapped={canSeeUnmapped} />
        )}
      </section>
    </div>
  );
}
