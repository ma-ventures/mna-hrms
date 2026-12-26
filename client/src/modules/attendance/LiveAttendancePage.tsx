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
      <div role="tablist" aria-label="View" className="inline-flex h-10 p-1 gap-1 rounded-xl bg-slate-100 ring-1 ring-slate-200 dark:bg-slate-800/80 dark:ring-slate-700">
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
              className={`inline-flex items-center gap-2 px-4 rounded-lg text-[13px] font-bold cursor-pointer transition-all ${
                on
                  ? 'bg-[#072b53] text-white shadow-md shadow-[#072b53]/25 dark:bg-amber-400 dark:text-slate-900 dark:shadow-none'
                  : 'text-slate-700 hover:bg-white hover:text-slate-900 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <t.icon className="w-4 h-4" />
              <span>{t.label}</span>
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
            : 'edge-card rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0f172a] shadow-xs overflow-hidden'
        }
      >
        {view === 'map' ? (
          <>
            <div className="live-view-bar flex items-center gap-2 px-2 border-b border-slate-200/80 dark:border-slate-800">
              <p className="flex-1 min-w-0 px-2 truncate text-xs font-semibold text-slate-700 dark:text-slate-200">
                Where people punched in today
              </p>
              {viewSwitch}
            </div>
            <div className="animate-view-in">
              <LiveMapPanel />
            </div>
          </>
        ) : (
          <LiveAttendanceBoard viewSwitch={viewSwitch} teamOnly={teamOnly} canEditSettings={canEditSettings} canSeeUnmapped={canSeeUnmapped} />
        )}
      </section>
    </div>
  );
}
