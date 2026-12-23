import { TableSkeleton } from '../../components/ui/TableSkeleton';
import { CountUp } from '../../components/ui/CountUp';
import { AttendanceHeatmap, monthRange } from './components/AttendanceHeatmap';
import { BiometricSyncPanel } from './components/BiometricSyncPanel';
import { UnmappedBiometricPanel } from './components/UnmappedBiometricPanel';
import { DailyPresenceBoard, istToday } from './components/DailyPresenceBoard';
import { EditAttendanceModal } from './components/EditAttendanceModal';
import { Pagination } from '../../components/ui/Pagination';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useRefresh } from '../../components/ui/useRefresh';
import { useLocation, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  MapPin,
  Pencil,
  RefreshCw,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { notifyError, notifySuccess } from '../../services/toast';
import { useAuth } from '../auth';
import { attendanceApi, type LateRule } from './attendance.api';
import type {
  AttendanceMasterRecord,
  DayMissing,
  AttendanceRawLog,
  AttendanceRegularization,
  AttendanceStatus,
  SiteVisitRecord,
} from './types';

/** India-time date (YYYY-MM-DD) `offsetDays` from today: 0 = today, -1 = yesterday. */
function localIsoDate(offsetDays: number): string {
  const d = new Date(`${istToday()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

function statusBadge(status: AttendanceStatus) {
  switch (status) {
    case 'PRESENT':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'WFH':
      return 'bg-sky-50 text-sky-700 border-sky-200';
    case 'HALF_DAY':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    case 'ON_LEAVE':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    case 'LOP':
    case 'ABSENT':
      return 'bg-rose-50 text-rose-700 border-rose-200';
  }
}

function formatDate(iso?: string | null) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function formatTime(iso?: string | null) {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AttendanceManagement() {
  const { user, hasPermission, employeeMode } = useAuth();
  const [master, setMaster] = useState<AttendanceMasterRecord[]>([]);
  const [heatmapRecords, setHeatmapRecords] = useState<AttendanceMasterRecord[]>([]);
  const [heatmapDateFilter, setHeatmapDateFilter] = useState<{
    date: string;
    userId: string;
  } | null>(null);
  const [masterTotal, setMasterTotal] = useState(0);
  const [masterPage, setMasterPage] = useState(1);
  const MASTER_PAGE_SIZE = 10;
  const [rawLogs, setRawLogs] = useState<AttendanceRawLog[]>([]);
  const [siteVisits, setSiteVisits] = useState<SiteVisitRecord[]>([]);
  const [regularizations, setRegularizations] = useState<AttendanceRegularization[]>([]);
  const [loading, setLoading] = useState(true);
  const { refreshing, refresh } = useRefresh(() => Promise.all([loadData(), loadDay(), attendanceApi.getLatePolicy().then(setLatePolicy).catch(() => undefined)]));
  const [latePolicy, setLatePolicy] = useState<{ mine: LateRule; sales: LateRule; default: LateRule } | null>(null);

  useEffect(() => {
    attendanceApi.getLatePolicy().then(setLatePolicy).catch(() => setLatePolicy(null));
  }, []);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Yesterday by default: a finished day is the one that gets half days / absences finalized.
  const [reconcileDate, setReconcileDate] = useState(() => localIsoDate(0));

  const [activeTab, setActiveTab] = useState<
    'master' | 'raw' | 'site-visits' | 'regularizations'
  >('master');

  // Links from notifications: ?tab=regularizations opens that tab.
  const [searchParams] = useSearchParams();
  // Set (a new value per click) only when a notification opened this page (see openNotification).
  const fromNotification = (useLocation().state as { fromNotification?: number } | null)?.fromNotification;
  useEffect(() => {
    const tab = searchParams.get('tab');
    if (tab === 'master' || tab === 'raw' || tab === 'site-visits' || tab === 'regularizations') setActiveTab(tab);
    // A notification without a tab opens Daily Master; the sidebar leaves the tab as it is.
    else if (fromNotification) setActiveTab('master');
  }, [searchParams, fromNotification]);

  // Daily Master "Day view": one date, Present and Absent side by side.
  const [masterView, setMasterView] = useState<'day' | 'history'>('day');
  const [dayDate, setDayDate] = useState(istToday);
  const [dayRecords, setDayRecords] = useState<AttendanceMasterRecord[]>([]);
  const [dayMissing, setDayMissing] = useState<DayMissing | null>(null);
  const [dayLoading, setDayLoading] = useState(false);

  // Regularization Modal
  const [regModalOpen, setRegModalOpen] = useState(false);
  const [regForm, setRegForm] = useState({
    attendanceDate: istToday(),
    inTime: '',
    outTime: '',
    reason: '',
  });
  const [regError, setRegError] = useState<string | null>(null);

  // HR edits a day directly (HR Admin / Super Admin, never their own row; the API enforces the same).
  const [editing, setEditing] = useState<AttendanceMasterRecord | null>(null);
  const canHrEdit = user?.role === 'SUPER_ADMIN' || user?.role === 'HR_ADMIN';
  const canEditRow = (r: AttendanceMasterRecord) => canHrEdit && r.userId !== user?.id;

  const isHrAdminOrSuper =
    user?.role === 'SUPER_ADMIN' ||
    user?.role === 'HR_ADMIN' ||
    hasPermission('attendance:latecomer_control');
  // Same roles the /attendance/biometric API allows; hidden in Employee View (sync, unknown device numbers).
  const canBiometricSync =
    !employeeMode &&
    (user?.role === 'SUPER_ADMIN' || user?.role === 'HR_ADMIN' || user?.role === 'HR_COORDINATOR');
  // Linking a device number changes an employee's ID: same roles as editing employees.
  const canMapBiometric = !employeeMode && (user?.role === 'SUPER_ADMIN' || user?.role === 'HR_ADMIN');
  // Buttons in the header (Refresh, Request Regularization, the two biometric ones,
  // Reconcile with its date). On phones they sit 2 per row; with an odd count, Reconcile
  // takes a full row so there is no gap.
  const actionCount =
    1 +
    (user?.role !== 'SUPER_ADMIN' ? 1 : 0) +
    (canBiometricSync ? 2 : 0) +
    (isHrAdminOrSuper && !employeeMode ? 1 : 0);
  const [biometricRefresh, setBiometricRefresh] = useState(0);
  const canReviewReg =
    isHrAdminOrSuper ||
    user?.role === 'HR_COORDINATOR' ||
    user?.role === 'TEAM_LEADER';
  // A Team Lead's own view shows their team only; their own attendance is in Employee View.
  const teamView = user?.role === 'TEAM_LEADER' && !employeeMode;
  const notMe = useCallback(
    <T extends { userId: string }>(rows: T[]) => (teamView ? rows.filter((r) => r.userId !== user?.id) : rows),
    [teamView, user?.id],
  );

  // The calendar loads exactly the month it shows. It used to take the newest 200
  // rows company-wide, which for HR cut off everything before the last ~4 days.
  const heatmapRangeRef = useRef(monthRange(new Date().getFullYear(), new Date().getMonth()));
  // Whose rows the server sends: Employee View only my own, a Team Lead's view their team.
  const masterScope = useMemo(
    () => (employeeMode ? { mine: true } : teamView ? { team: true } : {}),
    [employeeMode, teamView],
  );
  const loadHeatmap = useCallback(async () => {
    try {
      setHeatmapRecords(
        (await attendanceApi.getMaster({ ...heatmapRangeRef.current, ...masterScope })) || [],
      );
    } catch {
      setHeatmapRecords([]);
    }
  }, [masterScope]);
  const onHeatmapMonthChange = useCallback(
    (range: { startDate: string; endDate: string }) => {
      const cur = heatmapRangeRef.current;
      if (cur.startDate === range.startDate && cur.endDate === range.endDate) return;
      heatmapRangeRef.current = range;
      void loadHeatmap();
    },
    [loadHeatmap],
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      void loadHeatmap();
      const [mRes, rRes, sRes, regRes] = await Promise.all([
        attendanceApi.getMasterPage({ page: masterPage, limit: MASTER_PAGE_SIZE, ...masterScope }),
        attendanceApi.getRawLogs(),
        attendanceApi.getSiteVisits(),
        attendanceApi.getRegularizations(),
      ]);
      setMaster(mRes.data);
      setMasterTotal(mRes.total);
      setRawLogs(notMe(rRes || []));
      setSiteVisits(notMe(sRes || []));
      setRegularizations(notMe(regRes || []));
    } catch (err: any) {
      const msg = err?.message || 'Failed to load attendance data';
      setError(msg);
      notifyError(msg);
    } finally {
      setLoading(false);
    }
  }, [masterPage, loadHeatmap, masterScope, notMe]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const loadDay = useCallback(async () => {
    // The day view is for HR and Team Leads; Employee View never shows it.
    if (employeeMode) return;
    setDayLoading(true);
    try {
      const scope = teamView ? { team: true } : {};
      const [records, missing] = await Promise.all([
        attendanceApi.getMaster({ startDate: dayDate, endDate: dayDate, ...scope }),
        // Live list of people with no record yet; the day view still works without it.
        attendanceApi.getMissing({ startDate: dayDate, ...scope }).catch(() => null),
      ]);
      setDayRecords(records || []);
      setDayMissing(missing);
    } catch {
      setDayRecords([]);
      setDayMissing(null);
    } finally {
      setDayLoading(false);
    }
  }, [dayDate, teamView, employeeMode]);

  useEffect(() => {
    void loadDay();
  }, [loadDay]);

  // The server already sends only the rows this view may show (see masterScope).
  const visibleHeatmapRecords = heatmapRecords;

  const visibleMaster = useMemo(() => {
    if (heatmapDateFilter) {
      return visibleHeatmapRecords.filter(
        (r) =>
          r.attendanceDate.slice(0, 10) === heatmapDateFilter.date &&
          r.userId === heatmapDateFilter.userId,
      );
    }
    // One page from the server, in every view.
    return master;
  }, [heatmapDateFilter, visibleHeatmapRecords, master]);

  // A calendar cell shows that one day's rows, which all fit on one page.
  const effectiveMasterTotal = heatmapDateFilter ? visibleMaster.length : masterTotal;

  const stats = useMemo(
    () => ({
      present: visibleMaster.filter((m) => m.status === 'PRESENT').length,
      late: visibleMaster.filter((m) => m.isLate).length,
      visits: siteVisits.length,
      pendingReg: regularizations.filter((r) => r.status === 'PENDING').length,
    }),
    [visibleMaster, siteVisits, regularizations],
  );

  const lastCptamsSync = useMemo(() => {
    const source = heatmapRecords.length > 0 ? heatmapRecords : master;
    let latest = 0;
    for (const r of source) {
      if ((r.remarks?.includes('CPTAMS') || r.remarks?.includes('biometric')) && r.updatedAt) {
        const ts = new Date(r.updatedAt).getTime();
        if (!Number.isNaN(ts) && ts > latest) latest = ts;
      }
    }
    if (!latest) return null;
    return new Date(latest).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  }, [heatmapRecords, master]);

  const handleRegSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setRegError(null);
    setBusy(true);
    try {
      if (regForm.inTime && regForm.outTime && regForm.outTime <= regForm.inTime) {
        throw new Error('Out time must be after the in time.');
      }
      const iso = (hm: string) => new Date(`${regForm.attendanceDate}T${hm}:00+05:30`).toISOString();
      await attendanceApi.requestRegularization({
        attendanceDate: regForm.attendanceDate,
        ...(regForm.inTime ? { requestedIn: iso(regForm.inTime) } : {}),
        ...(regForm.outTime ? { requestedOut: iso(regForm.outTime) } : {}),
        reason: regForm.reason,
      });
      setRegModalOpen(false);
      setRegForm({ attendanceDate: istToday(), inTime: '', outTime: '', reason: '' });
      await loadData();
      notifySuccess('Request sent. Your Team Lead or HR will review it, and you will get a notification with the result.');
    } catch (err: any) {
      const msg = err?.message || 'Failed to submit regularization';
      setRegError(msg);
      notifyError(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleRegDecision = async (id: string, decision: 'APPROVED' | 'REJECTED') => {
    setBusy(true);
    setError(null);
    try {
      const who = regularizations.find((r) => r.id === id)?.user?.name ?? 'The employee';
      await attendanceApi.decideRegularization(id, decision);
      await loadData();
      notifySuccess(`Request ${decision === 'APPROVED' ? 'approved' : 'rejected'}. ${who} has been notified.`);
    } catch (err: any) {
      const msg = err?.message || 'Failed to update regularization';
      setError(msg);
      notifyError(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleReconcile = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await attendanceApi.reconcile(reconcileDate);
      await loadData();
      void loadDay();
      const isToday = reconcileDate === localIsoDate(0);
      notifySuccess(
        isToday
          ? 'Today reconciled. Half days and absences are finalized after the day ends.'
          : `${reconcileDate} finalized: ${res.finalizedCount ?? 0} record(s) changed to half day / absent, ${res.absentCount ?? 0} with no punch marked absent.`,
      );
    } catch (err: any) {
      const msg = err?.message || 'Reconciliation failed';
      setError(msg);
      notifyError(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-lg bg-[#072b53] text-amber-400 shadow-sm">
              <Clock className="w-5 h-5" />
            </span>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white">
              Attendance &amp; Time Management
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {canReviewReg && !employeeMode
              ? `Immutable Tier 1 punch logs, field sales GPS site visits, latecomer engine & leave-synced reconciliation.${
                  latePolicy
                    ? ` Late after ${latePolicy.default.cutoffLabel} (Sales: after ${latePolicy.sales.cutoffLabel}).`
                    : ''
                }`
              : `Your attendance comes from the office biometric device.${
                  latePolicy
                    ? ` Office starts at ${latePolicy.mine.startLabel}${
                        latePolicy.mine.graceMinutes ? ` (${latePolicy.mine.graceMinutes} min grace)` : ''
                      }; a first punch after ${latePolicy.mine.cutoffLabel} is marked late.`
                    : ' A first punch after your start time is marked late.'
                }`}
          </p>
        </div>

        {/* Phones: status on its own line, then the buttons in an even 2-column grid.
            Wider screens: one wrapping row. */}
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-2.5">
          <button
            type="button"
            disabled={refreshing || loading}
            onClick={() => void refresh()}
            className="inline-flex h-9 items-center justify-center gap-1.5 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing || loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {user?.role !== 'SUPER_ADMIN' && (
            <button
              type="button"
              onClick={() => {
                setRegError(null);
                setRegModalOpen(true);
              }}
              className="inline-flex h-9 items-center justify-center gap-1.5 px-2 sm:px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              Request Regularization
            </button>
          )}
          {canBiometricSync && <BiometricSyncPanel
              onSynced={() => {
                void loadData();
                void loadDay();
                setBiometricRefresh((n) => n + 1);
              }}
            />}
          {isHrAdminOrSuper && !employeeMode && (
            <div
              className={`inline-flex h-9 items-stretch rounded-lg overflow-hidden border border-[#072b53] shadow-sm ${
                actionCount % 2 === 1 ? 'col-span-2' : ''
              }`}
            >
              <input
                type="date"
                aria-label="Day to reconcile"
                title="Pick a past day to finalize half days and absences"
                value={reconcileDate}
                max={localIsoDate(0)}
                onChange={(e) => e.target.value && setReconcileDate(e.target.value)}
                className="min-w-0 flex-1 px-2 text-xs font-semibold bg-white dark:bg-[#0f172a] text-slate-700 dark:text-slate-200 outline-none dark:[color-scheme:dark]"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleReconcile()}
                className="shrink-0 px-3.5 bg-[#072b53] hover:bg-[#0a3869] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                {busy ? 'Reconciling...' : 'Reconcile'}
              </button>
            </div>
          )}
        </div>
      </div>

      {canBiometricSync && (
        <UnmappedBiometricPanel
          canMap={canMapBiometric}
          refreshKey={biometricRefresh}
          focus={searchParams.get('biometric') === 'unmapped'}
          onMapped={() => {
            void loadData();
            void loadDay();
          }}
        />
      )}

      {error && (
        <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium">
          {error}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Present Days</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-2"><CountUp value={stats.present} /></p>
        </div>
        <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Latecomer Flags</span>
            <AlertTriangle className="w-4 h-4 text-amber-600" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-2"><CountUp value={stats.late} /></p>
        </div>
        <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>GPS Site Visits</span>
            <MapPin className="w-4 h-4 text-indigo-600" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-2"><CountUp value={stats.visits} /></p>
        </div>
        <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Pending Regularizations</span>
            <ShieldAlert className="w-4 h-4 text-rose-600" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-2"><CountUp value={stats.pendingReg} /></p>
        </div>
      </div>

      {/* GitHub-Style Attendance Heatmap */}
      <AttendanceHeatmap
        records={visibleHeatmapRecords}
        loading={loading}
        canSelectEmployee={canReviewReg && !employeeMode}
        currentUserId={user?.id}
        selectedDate={heatmapDateFilter?.date ?? null}
        onMonthChange={onHeatmapMonthChange}
        onSelectDate={(date, userId) => {
          setActiveTab('master');
          setHeatmapDateFilter(date ? { date, userId } : null);
        }}
      />

      {/* Tabs */}
      <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
        {/* Phones: tabs in an even 2-column grid, last sync on its own line. */}
        <div className="px-3 sm:px-6 py-3 sm:py-3.5 border-b border-slate-200/80 dark:border-slate-800 grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap sm:items-center sm:gap-2">
          {(
            [
              { id: 'master', label: `Daily Master (${master.length})` },
              { id: 'raw', label: `Raw Punch Stream (${rawLogs.length})` },
              { id: 'site-visits', label: `GPS Site Visits (${siteVisits.length})` },
              { id: 'regularizations', label: `Regularizations (${regularizations.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-2 sm:px-3.5 py-2 sm:py-1.5 rounded-lg text-xs font-semibold text-center transition-colors ${activeTab === t.id
                ? 'bg-[#072b53] hover:bg-[#051e3b] text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
                }`}
            >
              {t.label}
            </button>
          ))}
          {lastCptamsSync && (
            <span className="col-span-2 pt-1 sm:pt-0 sm:ml-auto text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Last Attendance Sync: <span className="font-semibold text-slate-700 dark:text-slate-200">{lastCptamsSync}</span>
            </span>
          )}
        </div>

        {activeTab === 'master' && (
          <>
          {!employeeMode && canReviewReg && !heatmapDateFilter && (
            <div className="px-4 pt-3 flex items-center gap-1.5">
              {(['day', 'history'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setMasterView(v)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                    masterView === v
                      ? 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {v === 'day' ? 'Day view' : 'History'}
                </button>
              ))}
            </div>
          )}
          {!employeeMode && canReviewReg && !heatmapDateFilter && masterView === 'day' ? (
            <DailyPresenceBoard
              date={dayDate}
              onDateChange={setDayDate}
              records={dayRecords}
              missing={dayMissing}
              loading={dayLoading}
              canEdit={canEditRow}
              onEdit={canHrEdit ? setEditing : undefined}
            />
          ) : (
          <>
          {heatmapDateFilter && (
            <div className="px-4 py-2.5 bg-sky-50/70 dark:bg-sky-950/30 border-b border-sky-100 dark:border-sky-900 flex items-center justify-between text-xs">
              <span className="font-semibold text-sky-800 dark:text-sky-200">
                Showing attendance for {heatmapDateFilter.date}
              </span>
              <button
                type="button"
                onClick={() => setHeatmapDateFilter(null)}
                className="font-bold text-sky-700 hover:underline dark:text-sky-300 cursor-pointer"
              >
                Clear filter
              </button>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50/80 dark:bg-slate-900/50 border-b border-slate-200/80 dark:border-slate-800 text-[11px] font-bold text-slate-500 uppercase">
                  <th className="py-3 px-4">Employee</th>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">First In / Last Out</th>
                  <th className="py-3 px-4">Hours (Office + Site)</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Remarks</th>
                  {canHrEdit && <th className="py-3 px-4" aria-label="Actions" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {loading && master.length === 0 ? (
                  <TableSkeleton rows={6} cols={canHrEdit ? 7 : 6} />
                ) : visibleMaster.length === 0 ? (
                  <tr>
                    <td colSpan={canHrEdit ? 7 : 6} className="py-8 text-center text-slate-500">
                      No reconciled attendance records yet.
                    </td>
                  </tr>
                ) : (
                  visibleMaster.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4 font-semibold text-slate-900">
                        {row.user.name}{' '}
                        <span className="font-mono text-[10px] text-slate-500">
                          ({row.user.employeeId})
                        </span>
                      </td>
                      <td className="py-3 px-4">{formatDate(row.attendanceDate)}</td>
                      <td className="py-3 px-4">
                        {formatTime(row.firstPunchIn)} &rarr; {formatTime(row.lastPunchOut)}
                      </td>
                      <td className="py-3 px-4">
                        <span className="font-bold text-slate-900">{row.totalWorkHours}h</span>{' '}
                        <span className="text-slate-400">
                          ({row.officeHours}h + {row.siteVisitHours}h)
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${statusBadge(row.status)}`}
                        >
                          {row.status}
                        </span>
                        {row.isLate && (
                          <span className="ml-1.5 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                            LATE
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-500">{row.remarks ?? '—'}</td>
                      {canHrEdit && (
                        <td className="py-3 px-4 text-right">
                          {canEditRow(row) && (
                            <button
                              type="button"
                              onClick={() => setEditing(row)}
                              title="Edit in/out time"
                              aria-label={`Edit attendance for ${row.user.name}`}
                              className="p-1 rounded text-slate-400 hover:text-[#072b53] hover:bg-slate-100 dark:hover:text-white dark:hover:bg-slate-800"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          {!heatmapDateFilter && (
            <Pagination
              total={effectiveMasterTotal}
              page={masterPage}
              pageSize={MASTER_PAGE_SIZE}
              onPageChange={setMasterPage}
            />
          )}
          </>
          )}
          </>
        )}

        {activeTab === 'raw' && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {rawLogs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">No raw punch logs yet.</div>
            ) : (
              rawLogs.map((log) => (
                <div key={log.id} className="p-4 flex items-center justify-between text-xs">
                  <div className="flex items-center gap-3">
                    <Clock className="w-4 h-4 text-slate-400" />
                    <div>
                      <span className="font-bold text-slate-900">{log.user.name}</span>{' '}
                      <span className="text-slate-500">({log.user.employeeId})</span> &bull;{' '}
                      <span className="font-semibold text-indigo-700">{log.source}</span> &bull;{' '}
                      <span className="font-bold">{log.direction}</span>
                    </div>
                  </div>
                  <div className="text-slate-500">
                    {formatDate(log.rawTimestamp)} {formatTime(log.rawTimestamp)}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === 'site-visits' && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {siteVisits.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">No GPS site visits logged.</div>
            ) : (
              siteVisits.map((sv) => (
                <div key={sv.id} className="p-4 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-bold text-slate-900">
                      {sv.user.name} &bull; {sv.projectName}
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      In: {formatTime(sv.checkInTime)} &bull; Out: {formatTime(sv.checkOutTime)} &bull;
                      Geofence: {sv.distanceMeters ?? 0}m
                    </div>
                  </div>
                  <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                    {sv.status}
                  </span>
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === 'regularizations' && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {regularizations.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No regularization requests found.
              </div>
            ) : (
              regularizations.map((reg) => (
                <div
                  key={reg.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs"
                >
                  <div>
                    <div className="font-bold text-slate-900">
                      {reg.user.name} ({reg.user.employeeId}) &bull; {formatDate(reg.attendanceDate)}
                    </div>
                    <div className="text-slate-500 mt-0.5">Reason: {reg.reason}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700">
                      {reg.status}
                    </span>
                    {reg.status === 'PENDING' &&
                      canReviewReg &&
                      (reg.userId !== user?.id || user?.role === 'SUPER_ADMIN') && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRegDecision(reg.id, 'APPROVED')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRegDecision(reg.id, 'REJECTED')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-700"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Reject
                          </button>
                        </>
                      )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {editing && (
        <EditAttendanceModal
          record={editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            await Promise.all([loadData(), loadDay()]);
          }}
        />
      )}

      {/* Regularization Modal */}
      {regModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">Request Attendance Regularization</h2>
              <button
                type="button"
                onClick={() => setRegModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleRegSubmit(e)} className="p-6 space-y-3 text-xs">
              {regError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700">
                  {regError}
                </div>
              )}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Attendance Date</label>
                <input
                  type="date"
                  required
                  max={new Date().toISOString().split('T')[0]}
                  value={regForm.attendanceDate}
                  onChange={(e) => setRegForm({ ...regForm, attendanceDate: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Correct in time (optional)</label>
                  <input
                    type="time"
                    value={regForm.inTime}
                    onChange={(e) => setRegForm({ ...regForm, inTime: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Correct out time (optional)</label>
                  <input
                    type="time"
                    value={regForm.outTime}
                    onChange={(e) => setRegForm({ ...regForm, outTime: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                Leave both empty to ask for the whole day to be counted as present.
              </p>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Reason</label>
                <textarea
                  rows={3}
                  required
                  minLength={3}
                  placeholder="Missed punch / terminal offline..."
                  value={regForm.reason}
                  onChange={(e) => setRegForm({ ...regForm, reason: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  HR reviews your request. You can follow it in the Regularizations tab.
                </p>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRegModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 font-semibold text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-[#072b53] hover:bg-[#051e3b] text-white shadow-xs font-semibold"
                >
                  Submit Request
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
