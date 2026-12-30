import { ExitAlert } from './components/ExitAlert';
import { AttendanceHeatmap, monthRange } from './components/AttendanceHeatmap';
import { BiometricSyncPanel } from './components/BiometricSyncPanel';
import { UnmappedBiometricPanel } from './components/UnmappedBiometricPanel';
import { DailyPresenceBoard, istToday } from './components/DailyPresenceBoard';
import { EditAttendanceModal } from './components/EditAttendanceModal';
import { FullDayForAllModal } from './components/FullDayForAllModal';
import { TabStrip, type StripTab } from './components/attendanceUi';
import { DataTable, FROM_MEDIUM, FROM_WIDE, type DataColumn } from '../../components/ui/DataTable';
import { CardId, ListCard } from '../../components/ui/ListCard';
import { CalendarDayCard } from './components/CalendarDayCard';
import { PersonYearHeatmap } from './components/YearHeatmap';
import { isListedStaff } from './staffFilter';
import { FILL_CARD, FILL_SCROLL, PAGE_FILL, PHONE_CARD, PHONE_CARDS } from '../../components/ui/tableLayout';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { RefreshButton } from '../../components/ui/RefreshButton';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useRefresh } from '../../components/ui/useRefresh';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Pencil, X, XCircle } from 'lucide-react';
import { notifyError, notifySuccess } from '../../services/toast';
import { useAuth } from '../auth';
import { attendanceApi, type LateRule } from './attendance.api';
import { NotReconciledNote, WorkedHours } from './components/WorkedHours';
import type {
  AttendanceMasterRecord,
  DayMissing,
  AttendanceRawLog,
  AttendanceRegularization,
  AttendanceStatus,
  SiteVisitRecord,
} from './types';
import { LimitedTextarea } from '../../components/ui/LimitedTextarea';

/** India-time date (YYYY-MM-DD) `offsetDays` from today: 0 = today, -1 = yesterday. */
function localIsoDate(offsetDays: number): string {
  const d = new Date(`${istToday()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

function statusBadge(status: AttendanceStatus) {
  switch (status) {
    case 'PRESENT':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900';
    case 'WFH':
      return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900';
    case 'HALF_DAY':
      return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900';
    case 'ON_LEAVE':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-900';
    case 'LOP':
    case 'ABSENT':
      return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900';
  }
}

const STATUS_LABEL: Record<AttendanceStatus, string> = {
  PRESENT: 'Present',
  HALF_DAY: 'Half day',
  ABSENT: 'Absent',
  ON_LEAVE: 'On leave',
  LOP: 'Unpaid leave',
  WFH: 'Work from home',
};

const PUNCH_SOURCE_LABEL: Record<string, string> = {
  FACIAL_DEVICE: 'Office biometrics machine',
  SITE_VISIT_GPS: 'Site visit (GPS)',
  WEB: 'Web',
};

const DECISION_LABEL: Record<string, string> = { PENDING: 'Waiting', APPROVED: 'Approved', REJECTED: 'Rejected' };
const DECISION_TONE: Record<string, string> = {
  PENDING: 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300',
  APPROVED: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300',
  REJECTED: 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300',
};

/** The times a correction asks for, in plain words. */
function requestedTimes(reg: AttendanceRegularization): string {
  const parts = [
    ...(reg.requestedIn ? [`in time ${istTime(reg.requestedIn)}`] : []),
    ...(reg.requestedOut ? [`out time ${istTime(reg.requestedOut)}`] : []),
  ];
  return parts.length ? parts.join(', ') : 'the whole day as present';
}

function istTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' });
}

/** The same times as coloured boxes for the list: green In and blue Out, like the Day tab. */
function RequestedTimeChips({ reg }: { reg: AttendanceRegularization }) {
  const box = 'inline-flex items-center gap-1.5 h-7 px-2 rounded-md border text-[13px] font-bold tabular-nums whitespace-nowrap';
  const green =
    'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30';
  const blue = 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/30';
  return (
    <div className="flex flex-wrap items-center gap-1.5 my-1.5">
      <span className="text-[11px] text-slate-500 dark:text-slate-400">
        {/* HR's own edits are listed here too; nobody requested those. */}
        {reg.remarks === 'Edited directly by HR' ? 'Set by HR' : 'Requested'}
      </span>
      {reg.requestedIn && (
        <span className={`${box} ${green}`}>
          <span className="text-[10px] uppercase opacity-70">In</span> {istTime(reg.requestedIn)}
        </span>
      )}
      {reg.requestedOut && (
        <span className={`${box} ${blue}`}>
          <span className="text-[10px] uppercase opacity-70">Out</span> {istTime(reg.requestedOut)}
        </span>
      )}
      {!reg.requestedIn && !reg.requestedOut && <span className={`${box} ${green}`}>Full day present</span>}
    </div>
  );
}

/** System notes ("Synced from …", device sync text) say where a day came from; show that in plain words. */
function rowNote(remarks?: string | null): string {
  if (!remarks) return '—';
  if (/synced from crm/i.test(remarks)) return 'CRM app';
  if (/^synced from|cptams|biometric/i.test(remarks)) return 'Office biometrics machine';
  return remarks;
}

type PageTab = 'day' | 'master' | 'calendar' | 'regularizations' | 'raw' | 'site-visits';
const PAGE_TABS: PageTab[] = ['day', 'master', 'calendar', 'regularizations', 'raw', 'site-visits'];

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
  const MASTER_PAGE_SIZE = 25;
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

  // HR and Team Leads open on one day's list; Employee View on their own records.
  const reviewerView =
    !employeeMode &&
    (user?.role === 'SUPER_ADMIN' ||
      user?.role === 'HR_ADMIN' ||
      user?.role === 'HR_COORDINATOR' ||
      user?.role === 'TEAM_LEADER' ||
      hasPermission('attendance:latecomer_control'));
  const defaultTab: PageTab = reviewerView ? 'day' : 'calendar';
  const [activeTab, setActiveTab] = useState<PageTab>(defaultTab);
  // Employee View has no day list, and records now live under the calendar.
  useEffect(() => {
    if ((activeTab === 'day' && !reviewerView) || activeTab === 'master') setActiveTab('calendar');
  }, [activeTab, reviewerView]);

  // Links from notifications: ?tab=regularizations opens that tab. Live attendance has its own page now.
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // Set (a new value per click) only when a notification opened this page (see openNotification).
  const fromNotification = (useLocation().state as { fromNotification?: number } | null)?.fromNotification;
  useEffect(() => {
    const tab = searchParams.get('tab');
    if (tab === 'live' || tab === 'live-map') navigate(tab === 'live' ? '/live-attendance' : '/live-attendance/map', { replace: true });
    else if (PAGE_TABS.includes(tab as PageTab)) setActiveTab(tab as PageTab);
    // A notification without a tab opens the first tab; the sidebar leaves the tab as it is.
    else if (fromNotification) setActiveTab(defaultTab);
  }, [searchParams, fromNotification, navigate, defaultTab]);

  // "Day" tab: one date, Present and Absent side by side.
  const [dayDate, setDayDate] = useState(istToday);
  const [dayRecords, setDayRecords] = useState<AttendanceMasterRecord[]>([]);
  const [dayMissing, setDayMissing] = useState<DayMissing | null>(null);
  const [dayLoading, setDayLoading] = useState(false);

  /** The Approve or Reject waiting for a yes in the confirmation box. */
  const [regDecision, setRegDecision] = useState<{
    reg: AttendanceRegularization;
    decision: 'APPROVED' | 'REJECTED';
  } | null>(null);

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
  const [fullDayFor, setFullDayFor] = useState<string | null>(null);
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
  const [biometricRefresh, setBiometricRefresh] = useState(0);
  const canReviewReg =
    isHrAdminOrSuper ||
    user?.role === 'HR_COORDINATOR' ||
    user?.role === 'TEAM_LEADER';
  /** Only HR decides on corrections; a Team Lead sees the requests and their result. */
  const canDecideReg = !employeeMode && (isHrAdminOrSuper || user?.role === 'HR_COORDINATOR');
  // A Team Lead's own view shows their team only; their own attendance is in Employee View.
  const teamView = user?.role === 'TEAM_LEADER' && !employeeMode;
  /** An employee, or HR / a Team Lead in Employee View: this page is about themselves only. */
  const employeeScope = employeeMode || user?.role === 'EMPLOYEE';
  /** Employee scope: only my rows. A Team Lead's own view: everyone's but mine. */
  const inScope = useCallback(
    <T extends { userId: string }>(rows: T[]) =>
      employeeScope
        ? rows.filter((r) => r.userId === user?.id)
        : teamView
          ? rows.filter((r) => r.userId !== user?.id)
          : rows,
    [employeeScope, teamView, user?.id],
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
      const own = employeeScope ? { mine: true } : undefined;
      const [mRes, rRes, sRes, regRes] = await Promise.all([
        attendanceApi.getMasterPage({ page: 1, limit: MASTER_PAGE_SIZE, ...masterScope }),
        attendanceApi.getRawLogs(own),
        attendanceApi.getSiteVisits(own),
        attendanceApi.getRegularizations(own),
      ]);
      setMaster(mRes.data);
      // Live site: MNA staff only; local development shows everyone (see staffFilter).
      const listed = <T extends { user?: { employeeId?: string | null } | null }>(rows: T[]) =>
        rows.filter((r) => isListedStaff(r.user?.employeeId));
      setRawLogs(listed(inScope(rRes || [])));
      setSiteVisits(listed(inScope(sRes || [])));
      setRegularizations(listed(inScope(regRes || [])));
    } catch (err: any) {
      const msg = err?.message || 'Failed to load attendance data';
      setError(msg);
      notifyError(msg);
    } finally {
      setLoading(false);
    }
  }, [loadHeatmap, masterScope, employeeScope, inScope]);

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
  // The live site lists only MNA staff (test accounts show in development); see staffFilter.ts.
  const visibleHeatmapRecords = useMemo(() => heatmapRecords.filter((r) => isListedStaff(r.user?.employeeId)), [heatmapRecords]);

  // Calendar tab: the picked person, their picked day, and their month as records (newest first).
  // No one picked = everyone: then the list is the picked day for all, earliest punch first.
  const calendarUserId = heatmapDateFilter?.userId || null;
  const calendarDate = heatmapDateFilter?.date ?? null;
  const calendarRecords = useMemo(
    () =>
      calendarUserId
        ? visibleHeatmapRecords.filter((r) => r.userId === calendarUserId).sort((a, b) => b.attendanceDate.localeCompare(a.attendanceDate))
        : calendarDate
          ? visibleHeatmapRecords
              .filter((r) => r.attendanceDate.slice(0, 10) === calendarDate)
              // Punched people by first punch; people with no punch (leave, absent) after them.
              .sort(
                (a, b) =>
                  (a.firstPunchIn ? Date.parse(a.firstPunchIn) : Infinity) - (b.firstPunchIn ? Date.parse(b.firstPunchIn) : Infinity) ||
                  a.user.name.localeCompare(b.user.name),
              )
          : [],
    [visibleHeatmapRecords, calendarUserId, calendarDate],
  );
  const calendarPerson = calendarUserId ? (calendarRecords[0]?.user ?? null) : null;
  // The table shows only the picked day (for the picked person, or for everyone).
  const calendarDayRows = useMemo(
    () => (calendarDate ? calendarRecords.filter((r) => r.attendanceDate.slice(0, 10) === calendarDate) : calendarRecords),
    [calendarRecords, calendarDate],
  );
  const calendarDayRecord = heatmapDateFilter
    ? calendarRecords.find((r) => r.attendanceDate.slice(0, 10) === heatmapDateFilter.date)
    : undefined;
  const calendarCutoff = latePolicy
    ? /sales/i.test(calendarPerson?.employee?.department?.name ?? calendarPerson?.team?.name ?? '')
      ? latePolicy.sales.cutoffLabel
      : latePolicy.default.cutoffLabel
    : undefined;

  // While the calendar is open, keep its month fresh (new punches) without pressing refresh.
  useEffect(() => {
    if (activeTab !== 'calendar') return;
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadHeatmap();
    }, 60_000);
    return () => window.clearInterval(t);
  }, [activeTab, loadHeatmap]);


  const pendingReg = useMemo(() => regularizations.filter((r) => r.status === 'PENDING').length, [regularizations]);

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
      notifySuccess('Request sent. HR will review it, and you will get a notification with the result.');
    } catch (err: any) {
      const msg = err?.message || 'Could not send the request';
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
      const msg = err?.message || 'Could not update the request';
      setError(msg);
      notifyError(msg);
    } finally {
      setBusy(false);
    }
  };

  // On the Day tab the day being looked at is the one recalculated (no second date picker);
  // elsewhere the picker beside the button chooses it.
  // On the Calendar tab it is the day picked in the calendar.
  const reconcileFromView =
    activeTab === 'day' && reviewerView
      ? dayDate
      : activeTab === 'calendar' && heatmapDateFilter?.date
        ? heatmapDateFilter.date
        : null;
  const reconcileTarget = reconcileFromView
    ? reconcileFromView > localIsoDate(0)
      ? localIsoDate(0)
      : reconcileFromView
    : reconcileDate;
  const handleReconcile = async () => {
    const reconcileDate = reconcileTarget;
    setBusy(true);
    setError(null);
    try {
      const res = await attendanceApi.reconcile(reconcileDate);
      await loadData();
      void loadDay();
      const isToday = reconcileDate === localIsoDate(0);
      notifySuccess(
        isToday
          ? 'Today recalculated. Half days and absences are settled once the day is over.'
          : `${formatDate(`${reconcileDate}T00:00:00Z`)} recalculated: ${res.finalizedCount ?? 0} changed to half day or absent, ${res.absentCount ?? 0} with no punch marked absent.`,
      );
    } catch (err: any) {
      const msg = err?.message || 'Could not recalculate the day';
      setError(msg);
      notifyError(msg);
    } finally {
      setBusy(false);
    }
  };

  const renderRecordStatus = (row: AttendanceMasterRecord) => (
    <div className="flex flex-wrap items-center gap-1">
      <span className={`text-[11px] font-bold px-2 py-0.5 rounded-md border ${statusBadge(row.status)}`}>
        {STATUS_LABEL[row.status] ?? row.status}
      </span>
      {row.isLate && (
        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
          Late
        </span>
      )}
    </div>
  );

  const renderRecordEdit = (row: AttendanceMasterRecord) =>
    canEditRow(row) && (
      <button
        type="button"
        onClick={() => setEditing(row)}
        title="Edit in/out time"
        aria-label={`Edit attendance for ${row.user.name}`}
        className="p-1 rounded text-slate-400 hover:text-[#072b53] hover:bg-slate-100 dark:hover:text-white dark:hover:bg-slate-800"
      >
        <Pencil className="w-3.5 h-3.5" />
      </button>
    );

  /** Phones: one day of one person. */
  const renderRecordCard = (row: AttendanceMasterRecord) => (
    <ListCard
      title={row.user.name}
      tags={
        <>
          <CardId>{row.user.employeeId}</CardId>
          <span>{formatDate(row.attendanceDate)}</span>
        </>
      }
      aside={
        <div className="flex items-start justify-end gap-1">
          <div className="[&>div]:justify-end">{renderRecordStatus(row)}</div>
          {canHrEdit && renderRecordEdit(row)}
        </div>
      }
      fields={[
        { label: 'First in', value: formatTime(row.firstPunchIn) },
        { label: 'Last out', value: formatTime(row.lastPunchOut) },
        { label: 'Hours', value: <WorkedHours record={row} /> },
      ]}
    >
      <div className="space-y-1.5 text-[11px] text-slate-500 dark:text-slate-400 [&_span]:shrink [&_span]:whitespace-normal">
        <p className="break-words empty:hidden">{rowNote(row.remarks)}</p>
        <NotReconciledNote record={row} />
        {row.afterExit && (row.firstPunchIn || row.lastPunchOut) && <ExitAlert exit={row.afterExit} compact />}
      </div>
    </ListCard>
  );

  // Records table columns (shown under the calendar for the person picked there).
  const recordColumns: DataColumn<AttendanceMasterRecord>[] = [
    {
      key: 'employee',
      header: 'Employee',
      className: 'pl-3 pr-2',
      cell: (row) => (
        <div className="min-w-0">
          <p className="font-semibold text-slate-900 dark:text-white truncate" title={row.user.name}>{row.user.name}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {row.user.employeeId}
          </p>
          <p className="@5xl:hidden text-[11px] text-slate-500 dark:text-slate-400 truncate" title={row.remarks ?? undefined}>
            {rowNote(row.remarks)}
          </p>
          {row.afterExit && (row.firstPunchIn || row.lastPunchOut) && (
            <div className="mt-0.5">
              <ExitAlert exit={row.afterExit} compact />
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'date',
      header: 'Date',
      className: `${FROM_MEDIUM} px-2 w-28 whitespace-nowrap text-slate-700 dark:text-slate-200`,
      cell: (row) => formatDate(row.attendanceDate),
    },
    {
      key: 'times',
      header: 'In → Out',
      className: `${FROM_MEDIUM} px-2 w-44 whitespace-nowrap text-slate-700 dark:text-slate-200`,
      cell: (row) => (
        <>
          {formatTime(row.firstPunchIn)} &rarr; {formatTime(row.lastPunchOut)}
        </>
      ),
    },
    {
      key: 'hours',
      header: <span title="Office hours + site hours">Hours</span>,
      className: `${FROM_MEDIUM} px-2 w-24 @5xl:w-40`,
      cell: (row) => (
        <>
          <WorkedHours record={row} className="font-semibold text-slate-900 dark:text-white tabular-nums" />
          <NotReconciledNote record={row} className="mt-0.5 flex! whitespace-nowrap" />
          {row.siteVisitHours > 0 && (
            <span className="block text-[11px] text-slate-500">
              {row.officeHours}h office + {row.siteVisitHours}h site
            </span>
          )}
        </>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      className: 'px-2 w-36',
      cell: renderRecordStatus,
    },
    {
      key: 'note',
      header: 'From / note',
      className: `${FROM_WIDE} px-2 w-[22%] text-slate-500 dark:text-slate-400`,
      cell: (row) => (
        <div className="truncate" title={row.remarks ?? undefined}>
          {rowNote(row.remarks)}
        </div>
      ),
    },
    ...(canHrEdit
      ? [
          {
            key: 'actions',
            header: <span className="sr-only">Actions</span>,
            className: 'pl-0 pr-2 w-10 text-right',
            cell: renderRecordEdit,
          },
        ]
      : []),
  ];

  // Day tab → that person's calendar, opened on the same day.
  // The calendar reads the person when it mounts, so a new key opens it fresh even when
  // the Calendar tab is already showing someone else.
  const [calendarKey, setCalendarKey] = useState(0);
  const openPersonCalendar = useCallback((userId: string, date: string) => {
    setHeatmapDateFilter({ date, userId });
    setCalendarKey((k) => k + 1);
    setActiveTab('calendar');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);


  const tabs: Array<StripTab<PageTab>> = [
    ...(reviewerView ? [{ key: 'day' as const, label: 'Day' }] : []),
    { key: 'calendar', label: 'Calendar' },
    { key: 'regularizations', label: 'Corrections', count: pendingReg || null, tone: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300', title: 'Requests to fix a missed or wrong punch' },
    ...(rawLogs.length ? [{ key: 'raw' as const, label: 'Punch log' }] : []),
    ...(siteVisits.length ? [{ key: 'site-visits' as const, label: 'Site visits' }] : []),
  ];
  const policyLine = latePolicy
    ? reviewerView
      ? `Late after ${latePolicy.default.cutoffLabel} (Sales: after ${latePolicy.sales.cutoffLabel}).`
      : `Office starts at ${latePolicy.mine.startLabel}${
          latePolicy.mine.graceMinutes ? ` with ${latePolicy.mine.graceMinutes} min grace` : ''
        }; a first punch after ${latePolicy.mine.cutoffLabel} is marked late.`
    : '';

  // These tabs are one long list: the panel fills the screen and only its rows scroll.
  // The daily board does the same from md up (on phones its lists stack and the page scrolls);
  // the calendar does it from xl up, where the chosen day fits beside the month.
  const listTab = activeTab !== 'day' && activeTab !== 'calendar';
  const dayTab = activeTab === 'day' && reviewerView;
  const calendarTab = activeTab === 'calendar';
  const pageClass = listTab
    ? PAGE_FILL
    : dayTab
      ? `${PAGE_FILL} max-md:!h-auto max-md:pb-2`
      : calendarTab
        ? `${PAGE_FILL} max-xl:!h-auto max-xl:pb-2 sm:max-xl:pb-3 lg:max-xl:pb-4`
        : 'space-y-3';

  return (
    <div className={pageClass}>
      {/* The top bar names the page, so the list starts right away. */}
      <h1 className="sr-only">Attendance</h1>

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
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium dark:bg-rose-950/30 dark:border-rose-900 dark:text-rose-200">
          {error}
        </div>
      )}

      <section
        className={`tab-host ${
          listTab
            ? FILL_CARD
            : 'edge-card bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden'
        } ${dayTab ? 'md:flex-1 md:!shrink md:min-h-[28rem] md:flex md:flex-col' : ''} ${
          calendarTab ? 'xl:flex-1 xl:!shrink xl:min-h-[28rem] xl:flex xl:flex-col' : ''
        }`}
      >
        {/* Tabs and actions share one row; the actions drop below the tabs when it is too narrow */}
        <div className="shrink-0 flex flex-wrap items-center gap-x-2 px-2 border-b border-slate-200/80 dark:border-slate-800">
          <div className="min-w-0 max-w-full max-sm:w-full">
            <TabStrip tabs={tabs} active={activeTab} onSelect={setActiveTab} phoneMenu phonePinned={['day', 'calendar', 'regularizations']} />
          </div>
          {lastCptamsSync && (
            <span className="hidden min-[1800px]:inline text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
              Machine data till {lastCptamsSync}
            </span>
          )}
        {/* Phones: one full-width row (status stretches, buttons on the right) instead of a ragged right-aligned cluster. */}
        <div className="flex flex-wrap items-center gap-2 py-1 ml-auto max-sm:ml-0 max-sm:w-full max-sm:flex-nowrap max-sm:pb-1.5 max-sm:[&_.h-9]:h-8 max-sm:[&_.text-xs]:text-[11px] max-sm:[&_[role=status]]:flex-1 max-sm:[&_[role=status]]:justify-center">
          {canBiometricSync && (
            <BiometricSyncPanel
              onSynced={() => {
                void loadData();
                void loadDay();
                setBiometricRefresh((n) => n + 1);
              }}
            />
          )}
          {isHrAdminOrSuper && !employeeMode && (
            <div
              className="inline-flex h-9 items-stretch rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700"
              title={`Settle half days and absences for ${
                reconcileTarget === localIsoDate(0) ? 'today' : formatDate(`${reconcileTarget}T00:00:00Z`)
              } again, after fixing punches or leave`}
            >
              {!reconcileFromView && (
              <input
                type="date"
                aria-label="Day to recalculate"
                value={reconcileDate}
                max={localIsoDate(0)}
                onChange={(e) => e.target.value && setReconcileDate(e.target.value)}
                className="min-w-0 px-2 text-xs font-semibold bg-white dark:bg-[#0f172a] text-slate-700 dark:text-slate-200 outline-none dark:[color-scheme:dark]"
              />
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleReconcile()}
                className="shrink-0 px-3 [&:not(:first-child)]:border-l border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-60"
              >
                {busy ? 'Working…' : 'Recalculate'}
              </button>
            </div>
          )}
          {employeeScope && (
            <button
              type="button"
              onClick={() => {
                setRegError(null);
                setRegModalOpen(true);
              }}
              className="inline-flex h-9 items-center justify-center px-3 rounded-lg bg-[#072b53] hover:bg-[#0a3869] dark:bg-slate-200 dark:text-slate-900 dark:hover:bg-white text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              Request a correction
            </button>
          )}
          <RefreshButton onClick={() => void refresh()} busy={refreshing || loading} />
        </div>
        </div>

        {dayTab && (
          <DailyPresenceBoard
            date={dayDate}
            onDateChange={setDayDate}
            records={dayRecords}
            missing={dayMissing}
            loading={dayLoading}
            canEdit={canEditRow}
            onEdit={canHrEdit ? setEditing : undefined}
            onMarkFullDay={canHrEdit && !employeeMode ? () => setFullDayFor(dayDate) : undefined}
            onOpenPerson={canReviewReg && !employeeMode ? openPersonCalendar : undefined}
            policyLine={policyLine}
          />
        )}

        {calendarTab && (
          <div className="xl:flex-1 xl:min-h-0 xl:flex">
          <div className="min-w-0 xl:flex-1 xl:overflow-y-auto">
          <AttendanceHeatmap
            key={calendarKey}
            embedded
            records={visibleHeatmapRecords}
            loading={loading}
            canSelectEmployee={canReviewReg && !employeeMode}
            currentUserId={user?.id}
            selectedDate={heatmapDateFilter?.date ?? null}
            onMonthChange={onHeatmapMonthChange}
            onSelectDate={(date, userId) => setHeatmapDateFilter(date ? { date, userId } : null)}
            initialUserId={heatmapDateFilter?.userId || null}
          />
          {/* The person's last 4 months at a glance; a square opens that day above. */}
          {calendarUserId && (
            <PersonYearHeatmap
              userId={calendarUserId}
              scope={masterScope}
              weekOffDay={
                `${calendarPerson?.employee?.department?.name ?? ''} ${calendarPerson?.team?.name ?? ''}`.toLowerCase().includes('sales') ? 1 : 0
              }
              selectedDate={heatmapDateFilter?.date ?? null}
              onSelectDate={(date) => {
                setHeatmapDateFilter({ date, userId: calendarUserId });
                // The month calendar opens on a picked day's month only when it mounts.
                if (date.slice(0, 7) !== (heatmapDateFilter?.date ?? '').slice(0, 7)) setCalendarKey((k) => k + 1);
              }}
            />
          )}
          </div>

        {calendarPerson && (
          <div className="px-4 pb-4 space-y-3 xl:w-[38%] xl:shrink-0 xl:overflow-y-auto xl:py-3 xl:border-l border-slate-200/80 dark:border-slate-800">
            {calendarPerson && heatmapDateFilter && (
              <CalendarDayCard
                user={calendarPerson}
                date={heatmapDateFilter.date}
                record={calendarDayRecord}
                status={
                  calendarDayRecord ? (
                    <span className={`text-[11px] font-bold px-2 py-0.5 rounded-md border ${statusBadge(calendarDayRecord.status)}`}>
                      {STATUS_LABEL[calendarDayRecord.status] ?? calendarDayRecord.status}
                    </span>
                  ) : undefined
                }
                cutoffLabel={calendarCutoff}
                withAppSessions={reviewerView}
                showMap={employeeScope && calendarPerson.id === user?.id}
              />
            )}
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 overflow-hidden">
              <div className="flex items-center justify-between px-3 py-2 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60">
                <h3 className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  {`Records · ${calendarPerson ? calendarPerson.name : 'Everyone'}${calendarDate ? ` · ${formatDate(`${calendarDate}T00:00:00Z`)}` : ''}`}
                </h3>
                {!calendarPerson && (
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">{calendarDayRows.length} people</span>
                )}
              </div>
              <DataTable
                label={calendarPerson ? `Attendance records for ${calendarPerson.name}` : 'Attendance records for everyone'}
                rows={calendarDayRows}
                rowKey={(row) => row.id}
                loading={loading && heatmapRecords.length === 0}
                skeletonRows={6}
                empty={calendarDate ? 'No record for this day.' : 'Pick a day on the calendar.'}
                renderCard={renderRecordCard}
                columns={recordColumns}
              />
            </div>
          </div>
        )}
          </div>
        )}

        {/* Under the calendar, so the month comes first; the Day tab shows it under its lists. */}
        {calendarTab && policyLine && (
          <p data-tour="att-policy" className="shrink-0 px-4 py-2 border-t border-slate-200/80 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
            {policyLine}
          </p>
        )}

        {activeTab === 'raw' && (
          <DataTable
            label="Punches"
            rows={rawLogs}
            rowKey={(log) => log.id}
            loading={loading && rawLogs.length === 0}
            empty="No punches yet."
            renderCard={(log) => (
              <ListCard
                title={log.user.name}
                tags={<CardId>{log.user.employeeId}</CardId>}
                aside={
                  <span
                    className={`inline-block text-[11px] font-bold px-2 py-0.5 rounded-md ${
                      log.direction === 'IN'
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                        : 'bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300'
                    }`}
                  >
                    {log.direction === 'IN' ? 'In' : 'Out'}
                  </span>
                }
                fields={[
                  { label: 'When', value: `${formatDate(log.rawTimestamp)}, ${formatTime(log.rawTimestamp)}` },
                  { label: 'From', value: PUNCH_SOURCE_LABEL[log.source] ?? log.source },
                ]}
              >
                {log.afterExit && (
                  <div className="[&_span]:shrink [&_span]:whitespace-normal">
                    <ExitAlert exit={log.afterExit} compact />
                  </div>
                )}
              </ListCard>
            )}
            columns={[
              {
                key: 'employee',
                header: 'Employee',
                className: 'pl-3 pr-2',
                cell: (log) => (
                  <>
                    <div className="font-semibold text-slate-900 dark:text-white truncate" title={log.user.name}>{log.user.name}</div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {log.user.employeeId}
                    </div>
                    {log.afterExit && (
                      <div className="mt-0.5">
                        <ExitAlert exit={log.afterExit} compact />
                      </div>
                    )}
                  </>
                ),
              },
              {
                key: 'punch',
                header: 'Punch',
                className: 'px-2 w-[15%] font-semibold text-slate-700 dark:text-slate-200',
                cell: (log) => (log.direction === 'IN' ? 'In' : 'Out'),
              },
              {
                key: 'from',
                header: 'From',
                className: `${FROM_MEDIUM} px-2 w-[25%] text-slate-600 dark:text-slate-300`,
                cell: (log) => PUNCH_SOURCE_LABEL[log.source] ?? log.source,
              },
              {
                key: 'when',
                header: 'When',
                className: 'pl-2 pr-3 w-[28%] text-slate-500 dark:text-slate-400',
                cell: (log) => (
                  <>
                    <span className="whitespace-nowrap">{formatDate(log.rawTimestamp)}</span>{' '}
                    <span className="whitespace-nowrap">{formatTime(log.rawTimestamp)}</span>
                  </>
                ),
              },
            ]}
          />
        )}

        {activeTab === 'site-visits' && (
          <DataTable
            label="Site visits"
            rows={siteVisits}
            rowKey={(sv) => sv.id}
            loading={loading && siteVisits.length === 0}
            empty="No site visits yet."
            renderCard={(sv) => (
              <ListCard
                title={sv.user.name}
                tags={sv.projectName}
                aside={
                  <span className="inline-block text-[11px] font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 first-letter:uppercase">
                    {String(sv.status).toLowerCase().replace(/_/g, ' ')}
                  </span>
                }
                fields={[
                  { label: 'In', value: formatTime(sv.checkInTime) },
                  { label: 'Out', value: formatTime(sv.checkOutTime) },
                  { label: 'From site', value: `${sv.distanceMeters ?? 0} m` },
                ]}
              />
            )}
            columns={[
              {
                key: 'employee',
                header: 'Employee',
                className: 'pl-3 pr-2',
                cell: (sv) => (
                  <div className="font-semibold text-slate-900 dark:text-white truncate" title={sv.user.name}>{sv.user.name}</div>
                ),
              },
              {
                key: 'site',
                header: 'Site',
                className: `${FROM_MEDIUM} px-2 w-[24%] text-slate-700 dark:text-slate-200 break-words`,
                cell: (sv) => sv.projectName,
              },
              {
                key: 'times',
                header: 'In → Out',
                className: `${FROM_MEDIUM} px-2 w-44 whitespace-nowrap text-slate-700 dark:text-slate-200`,
                cell: (sv) => (
                  <>
                    {formatTime(sv.checkInTime)} &rarr; {formatTime(sv.checkOutTime)}
                  </>
                ),
              },
              {
                key: 'distance',
                header: 'Distance from site',
                className: `${FROM_MEDIUM} px-2 w-28 @5xl:w-44 text-slate-500 dark:text-slate-400`,
                cell: (sv) => `${sv.distanceMeters ?? 0} m`,
              },
              {
                key: 'status',
                header: 'Status',
                className: 'pl-2 pr-3 w-32',
                cell: (sv) => (
                  <span className="inline-block text-[11px] font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 first-letter:uppercase">
                    {String(sv.status).toLowerCase().replace(/_/g, ' ')}
                  </span>
                ),
              },
            ]}
          />
        )}

        {activeTab === 'regularizations' && (
          <div data-tour="att-corrections" className={`${FILL_SCROLL} ${PHONE_CARDS} sm:divide-y divide-slate-100 dark:divide-slate-800/70`}>
            {regularizations.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                {employeeScope ? 'You have not asked for any correction yet.' : 'No correction requests yet.'}
              </div>
            ) : (
              regularizations.map((reg) => (
                <div
                  key={reg.id} data-tour="att-correction"
                  className={`${PHONE_CARD} max-sm:p-2.5 sm:px-3 sm:py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 max-sm:gap-2 text-xs`}
                >
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-white">
                      {reg.user.name} <span className="font-normal text-slate-500">({reg.user.employeeId})</span> &bull; {formatDate(reg.attendanceDate)}
                    </div>
                    <RequestedTimeChips reg={reg} />
                    <div className="text-slate-500 dark:text-slate-400 mt-0.5">{reg.reason}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${DECISION_TONE[reg.status] ?? ''}`}>
                      {DECISION_LABEL[reg.status] ?? reg.status}
                    </span>
                    {reg.status === 'PENDING' &&
                      canDecideReg &&
                      (reg.userId !== user?.id || user?.role === 'SUPER_ADMIN') && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setRegDecision({ reg, decision: 'APPROVED' })}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setRegDecision({ reg, decision: 'REJECTED' })}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 text-rose-700 dark:border-rose-900 dark:text-rose-300 font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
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
      </section>

      {fullDayFor && (
        <FullDayForAllModal
          date={fullDayFor}
          onClose={() => setFullDayFor(null)}
          onSaved={async () => {
            await Promise.all([loadData(), loadDay()]);
          }}
        />
      )}

      {editing && (
        <EditAttendanceModal
          record={editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            await Promise.all([loadData(), loadDay()]);
          }}
        />
      )}

      <ConfirmDialog
        isOpen={regDecision !== null}
        title={regDecision?.decision === 'REJECTED' ? 'Reject this request?' : 'Approve this request?'}
        message={
          regDecision
            ? `${regDecision.reg.user.name} (${regDecision.reg.user.employeeId}) asked for ${requestedTimes(regDecision.reg)} on ${formatDate(regDecision.reg.attendanceDate)}. ${
                regDecision.decision === 'APPROVED'
                  ? 'Their attendance for this day will be corrected.'
                  : 'Their attendance for this day will not change.'
              } This decision is final.`
            : ''
        }
        confirmLabel={regDecision?.decision === 'REJECTED' ? 'Reject' : 'Approve'}
        tone={regDecision?.decision === 'REJECTED' ? 'danger' : 'success'}
        onCancel={() => setRegDecision(null)}
        onConfirm={async () => {
          if (!regDecision) return;
          await handleRegDecision(regDecision.reg.id, regDecision.decision);
          setRegDecision(null);
        }}
      />

      {/* Regularization Modal */}
      {regModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Request a correction</h2>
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
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Date</label>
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
                <LimitedTextarea
                  rows={3}
                  required
                  minLength={3}
                  placeholder="Forgot to punch, machine was not working…"
                  value={regForm.reason}
                  onChange={(e) => setRegForm({ ...regForm, reason: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  HR reviews it. You can follow it in the Corrections tab.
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
                  Send request
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
