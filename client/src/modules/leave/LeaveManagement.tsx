import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { CountUp } from '../../components/ui/CountUp';
import { Pagination } from '../../components/ui/Pagination';
import { useRefresh } from '../../components/ui/useRefresh';
import { useLocation, useSearchParams } from 'react-router-dom';
import {
  CalendarDays,
  CheckCircle2,
  Clock3,
  MinusCircle,
  ChevronLeft,
  ChevronRight,
  Plus,
  RefreshCw,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { notifyError, notifySuccess } from '../../services/toast';
import { PersonPhoto } from '../../components/ui/PersonPhoto';
import { useBiometricPhotos, useIdCardPhotos } from '../attendance/components/BiometricAvatar';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { useAuth } from '../auth';
import { employeesApi } from '../employees/employees.api';
import type { EmployeeRecord } from '../employees/types';
import { leaveApi } from './leave.api';
import { LeaveRequestDetailPanel, type LeaveRequestActions } from './LeaveRequestDetailPanel';
import type {
  ApprovalDecision,
  LeaveBalance,
  LeaveRequest,
  LeaveStatus,
  LeaveType,
} from './types';

const LEAVE_TYPE_META: Record<
  LeaveType,
  { label: string; accent: string; bg: string }
> = {
  CASUAL: {
    label: 'Casual Leave',
    accent: 'text-indigo-700',
    bg: 'bg-indigo-50 border-indigo-200',
  },
  SICK: {
    label: 'Sick Leave',
    accent: 'text-rose-700',
    bg: 'bg-rose-50 border-rose-200',
  },
  EARNED: {
    label: 'Earned Leave',
    accent: 'text-emerald-700',
    bg: 'bg-emerald-50 border-emerald-200',
  },
  LOP: {
    label: 'Leave (LOP)',
    accent: 'text-amber-700',
    bg: 'bg-amber-50 border-amber-200',
  },
  HALF_DAY: {
    label: 'Half Day (0.5d Cut)',
    accent: 'text-orange-700',
    bg: 'bg-orange-50 border-orange-200',
  },
  WFH: {
    label: 'Work From Home (No LOP)',
    accent: 'text-sky-700',
    bg: 'bg-sky-50 border-sky-200',
  },
};

function decisionBadge(decision: ApprovalDecision | 'CANCELLED') {
  if (decision === 'APPROVED') {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  if (decision === 'REJECTED') {
    return 'bg-rose-50 text-rose-700 border-rose-200';
  }
  if (decision === 'CANCELLED') {
    return 'bg-slate-50 text-slate-500 border-slate-200';
  }
  return 'bg-amber-50 text-amber-700 border-amber-200';
}

function statusBadge(status: LeaveStatus) {
  if (status === 'APPROVED') return 'bg-emerald-100 text-emerald-800 border-emerald-200';
  if (status === 'REJECTED') return 'bg-rose-100 text-rose-800 border-rose-200';
  if (status === 'CANCELLED') return 'bg-slate-100 text-slate-600 border-slate-200';
  return 'bg-amber-100 text-amber-800 border-amber-200';
}

/** Phones: "22 Dec" (the year only when it isn't this year). */
function formatShortDate(iso: string) {
  const d = new Date(iso);
  const sameYear = d.getUTCFullYear() === new Date().getUTCFullYear();
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  });
}

/** Phones: one approval step (Team Lead / HR) as a small icon + word. */
function ApprovalStep({ label, decision, by }: { label: string; decision: ApprovalDecision | 'CANCELLED'; by?: string }) {
  const tone =
    decision === 'APPROVED'
      ? 'text-emerald-700 dark:text-emerald-400'
      : decision === 'REJECTED'
        ? 'text-rose-700 dark:text-rose-400'
        : decision === 'CANCELLED'
          ? 'text-slate-400'
          : 'text-amber-700 dark:text-amber-400';
  const Icon = decision === 'APPROVED' ? CheckCircle2 : decision === 'REJECTED' ? XCircle : decision === 'CANCELLED' ? MinusCircle : Clock3;
  const word = decision === 'CANCELLED' ? 'Not needed' : decision.charAt(0) + decision.slice(1).toLowerCase();
  return (
    <span className={`inline-flex items-center gap-1 min-w-0 ${tone}`} title={by ? `${label}: ${word} (${by})` : undefined}>
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span className="text-slate-500 dark:text-slate-400 font-medium">{label}</span>
      <span className="font-semibold truncate">{word}</span>
    </span>
  );
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function toIsoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function buildMonthGrid(year: number, month: number) {
  const firstDay = new Date(Date.UTC(year, month - 1, 1));
  const startWeekday = firstDay.getUTCDay(); // 0 = Sun
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: Array<{ dateStr: string; day: number } | null> = [];
  for (let i = 0; i < startWeekday; i += 1) {
    cells.push(null);
  }
  for (let d = 1; d <= daysInMonth; d += 1) {
    cells.push({ dateStr: toIsoDate(year, month, d), day: d });
  }
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }
  return cells;
}

/** Leave requests per page; each page is fetched from the server. */
const REQUEST_PAGE_SIZE = 10;

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function LeaveManagement() {
  const { user, hasPermission, employeeMode } = useAuth();
  const idPhotos = useIdCardPhotos();
  const bioPhotos = useBiometricPhotos();
  const [balances, setBalances] = useState<LeaveBalance[]>([]);
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [requestPage, setRequestPage] = useState(1);
  const [requestTotal, setRequestTotal] = useState(0);
  const [requestSummary, setRequestSummary] = useState({ pending: 0, approved: 0, approvedLopDays: 0 });
  // My own PENDING / APPROVED leave, so the apply form can refuse days already booked.
  const [myBookedRequests, setMyBookedRequests] = useState<LeaveRequest[]>([]);
  const [calendarItems, setCalendarItems] = useState<LeaveRequest[]>([]);
  const [myProfile, setMyProfile] = useState<EmployeeRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const { refreshing, refresh } = useRefresh(() => Promise.all([loadData(), loadHolidays()]));
  const [error, setError] = useState<string | null>(null);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<'requests' | 'calendar'>(() =>
    new URLSearchParams(window.location.search).get('tab') === 'calendar'
      ? 'calendar'
      : 'requests',
  );
  const [statusFilter, setStatusFilter] = useState<'ALL' | LeaveStatus>('ALL');
  // Filter the requests on screen were loaded with (lets the deep link wait for fresh data).
  const [loadedFilter, setLoadedFilter] = useState<'ALL' | LeaveStatus | null>(null);
  // Request opened from a notification link (?request=<id>), highlighted for a few seconds.
  const [focusId, setFocusId] = useState<string | null>(null);
  // The request open in the side panel.
  const [openId, setOpenId] = useState<string | null>(null);

  const focusIdRef = useRef<string | null>(null);
  useEffect(() => {
    focusIdRef.current = focusId;
  }, [focusId]);

  const [searchParams] = useSearchParams();
  // Set (a new value per click) only when a notification opened this page (see openNotification).
  const fromNotification = (useLocation().state as { fromNotification?: number } | null)?.fromNotification;
  const [calendarMonth, setCalendarMonth] = useState(() => new Date().getUTCMonth() + 1);
  const [calendarYear, setCalendarYear] = useState(() => new Date().getUTCFullYear());
  const [calSelectStart, setCalSelectStart] = useState('');
  const [calSelectEnd, setCalSelectEnd] = useState('');
  const [dayModalData, setDayModalData] = useState<{
    dateStr: string;
    leaves: LeaveRequest[];
  } | null>(null);

  // Apply modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [leaveType, setLeaveType] = useState<LeaveType>('LOP');
  const [durationMode, setDurationMode] = useState<'SINGLE' | 'RANGE'>('SINGLE');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [applyCalMonth, setApplyCalMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const canActAsTeamLead =
    !employeeMode &&
    (user?.role === 'TEAM_LEADER' || user?.role === 'SUPER_ADMIN');

  const canActAsHr =
    !employeeMode &&
    (user?.role === 'HR_ADMIN' ||
      user?.role === 'HR_COORDINATOR' ||
      user?.role === 'SUPER_ADMIN');

  const isEmployeePortalView = employeeMode || (!canActAsTeamLead && !canActAsHr);
  const canApplyLeave = isEmployeePortalView && user?.role !== 'SUPER_ADMIN';
  // Which requests the server sends: my own in the employee view, a Team Lead's team without
  // their own, everyone in scope for HR.
  const requestView: 'mine' | 'others' | undefined = isEmployeePortalView
    ? 'mine'
    : canActAsTeamLead && user?.role === 'TEAM_LEADER'
      ? 'others'
      : undefined;

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const now = new Date();
      const [balRes, reqRes, calRes, profileRes, bookedRes] = await Promise.all([
        leaveApi.getMyBalances(now.getUTCFullYear()),
        leaveApi.getRequestsPage({
          status: statusFilter === 'ALL' ? undefined : statusFilter,
          view: requestView,
          page: requestPage,
          limit: REQUEST_PAGE_SIZE,
          // A notification link opens the page that holds that request.
          focusId: focusIdRef.current ?? undefined,
        }),
        leaveApi.getCalendar(calendarMonth, calendarYear),
        user?.role !== 'SUPER_ADMIN'
          ? employeesApi.getMyProfile().catch(() => null)
          : Promise.resolve(null),
        canApplyLeave
          ? leaveApi.getRequests({ view: 'mine', booked: true }).catch(() => [] as LeaveRequest[])
          : Promise.resolve([] as LeaveRequest[]),
      ]);
      setBalances(balRes);
      setRequests(reqRes.data);
      setRequestTotal(reqRes.total);
      setRequestSummary(reqRes.summary);
      if (reqRes.page !== requestPage) setRequestPage(reqRes.page);
      setMyBookedRequests(bookedRes);
      setLoadedFilter(statusFilter);
      setCalendarItems(calRes);
      setMyProfile(profileRes);
    } catch (err: any) {
      setError(err?.message || 'Failed to load leave records');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, calendarMonth, calendarYear, requestView, requestPage, canApplyLeave]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    setRequestPage(1);
  }, [statusFilter, requestView]);

  // Links from notifications: ?status=PENDING&request=<id> or ?tab=calendar.
  // A link without a tab opens Requests only when it comes from a notification (each click
  // re-applies it, even to the address already open); the sidebar leaves the tab as it is.
  useEffect(() => {
    const tab = searchParams.get('tab');
    if (tab === 'calendar' || tab === 'requests') setActiveTab(tab);
    else if (fromNotification) setActiveTab('requests');
    const status = searchParams.get('status');
    const request = searchParams.get('request');
    if (status && ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'].includes(status)) {
      setStatusFilter(status as LeaveStatus);
    } else if (request) {
      setStatusFilter('ALL');
    }
    if (request) {
      setActiveTab('requests');
      setFocusId(request);
    }
  }, [searchParams, fromNotification]);

  useEffect(() => {
    if (!focusId || loading || loadedFilter !== statusFilter) return;
    const el = document.querySelector(`[data-request-id="${focusId}"]`);
    if (!el) {
      // Already decided by someone else, so not under PENDING: look in all requests.
      if (statusFilter !== 'ALL') setStatusFilter('ALL');
      else setFocusId(null);
      return;
    }
    // Scroll the page area only (scrollIntoView would also move the top bar).
    const main = document.querySelector('main');
    if (main) {
      const top = el.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop - main.clientHeight / 3;
      main.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }
    const timer = window.setTimeout(() => setFocusId(null), 4000);
    return () => window.clearTimeout(timer);
  }, [focusId, loading, loadedFilter, statusFilter]);

  const [holidays, setHolidays] = useState<Array<{ id: string; date: string; title: string }>>([]);
  const holidayMap = useMemo(() => {
    const map = new Map<string, { id: string; date: string; title: string }>();
    for (const h of holidays) {
      const key = String(h.date).slice(0, 10);
      map.set(key, h);
    }
    return map;
  }, [holidays]);

  const myWeekOffDay = useMemo(() => {
    const deptAndTeam = `${myProfile?.department?.name ?? ''} ${myProfile?.user?.team?.name ?? ''}`.toLowerCase();
    // Monday (1) is week off for Sales; Sunday (0) is week off for Digital / other departments
    return deptAndTeam.includes('sales') ? 1 : 0;
  }, [myProfile]);

  const isDateWeekOff = useCallback(
    (dateStr: string) => {
      const d = new Date(`${dateStr}T00:00:00Z`);
      return !Number.isNaN(d.getTime()) && d.getUTCDay() === myWeekOffDay;
    },
    [myWeekOffDay],
  );

  const countWorkingDays = useCallback(
    (sDate: string, eDate: string) => {
      const s = new Date(`${sDate}T00:00:00Z`);
      const e = new Date(`${eDate}T00:00:00Z`);
      if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e < s) return 0;
      let count = 0;
      const cur = new Date(s);
      while (cur <= e) {
        // Weekly offs and company holidays are not leave days.
        const isHoliday = holidayMap.has(cur.toISOString().slice(0, 10));
        if (cur.getUTCDay() !== myWeekOffDay && !isHoliday) count += 1;
        cur.setUTCDate(cur.getUTCDate() + 1);
      }
      return count;
    },
    [myWeekOffDay, holidayMap],
  );

  const effectiveEndDate =
    leaveType === 'HALF_DAY' || durationMode === 'SINGLE' ? startDate : endDate;

  const calendarSelectedDays = useMemo(() => {
    if (!startDate || !effectiveEndDate || effectiveEndDate < startDate) return 0;
    const s = new Date(`${startDate}T00:00:00Z`);
    const e = new Date(`${effectiveEndDate}T00:00:00Z`);
    return Math.floor((e.getTime() - s.getTime()) / 86_400_000) + 1;
  }, [startDate, effectiveEndDate]);

  const requestedDays = useMemo(() => {
    if (!startDate || !effectiveEndDate) return 0;
    return countWorkingDays(startDate, effectiveEndDate);
  }, [startDate, effectiveEndDate, countWorkingDays]);

  const isNonWorkingSelection = Boolean(
    startDate && effectiveEndDate && effectiveEndDate >= startDate && requestedDays === 0,
  );

  const applyCalendarDays = useMemo(() => {
    const year = applyCalMonth.getFullYear();
    const month = applyCalMonth.getMonth();
    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ dateStr: string; day: number } | null> = [];
    for (let i = 0; i < firstDay; i += 1) cells.push(null);
    for (let d = 1; d <= daysInMonth; d += 1) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({ dateStr, day: d });
    }
    return cells;
  }, [applyCalMonth]);

  const holidaysInSelectedRange = useMemo(() => {
    if (!startDate || !effectiveEndDate || effectiveEndDate < startDate) return [];
    const list: Array<{ date: string; title: string }> = [];
    const cur = new Date(`${startDate}T00:00:00Z`);
    const end = new Date(`${effectiveEndDate}T00:00:00Z`);
    while (cur <= end) {
      const key = cur.toISOString().slice(0, 10);
      const h = holidayMap.get(key);
      if (h) list.push({ date: key, title: h.title });
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    return list;
  }, [startDate, effectiveEndDate, holidayMap]);

  const hasBookedOverlap = useCallback(
    (sDate: string, eDate: string) =>
      myBookedRequests.some(
        (r) => sDate <= r.endDate.slice(0, 10) && eDate >= r.startDate.slice(0, 10),
      ),
    [myBookedRequests],
  );

  const [holidayDate, setHolidayDate] = useState('');
  const [holidayTitle, setHolidayTitle] = useState('');
  const [holidayBusy, setHolidayBusy] = useState(false);
  const [holidayModalDate, setHolidayModalDate] = useState<string | null>(null);
  const [holidayEndDate, setHolidayEndDate] = useState<string>('');
  const [dayInfoModal, setDayInfoModal] = useState<{
    dateStr: string;
    title: string;
    subtitle: string;
  } | null>(null);
  const [confirmDeleteHoliday, setConfirmDeleteHoliday] = useState<{
    id: string;
    date: string;
    title: string;
  } | null>(null);

  const loadHolidays = async () => {
    try {
      const list = await leaveApi.getHolidays();
      setHolidays(list || []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadHolidays();
  }, []);

    !employeeMode &&
    (user?.role === 'HR_ADMIN' ||
      user?.role === 'HR_COORDINATOR' ||
      user?.role === 'SUPER_ADMIN' ||
      (hasPermission('leave:approve_all') && user?.role !== 'TEAM_LEADER'));


  // The server already sent only the requests this view shows (see requestView).
  const visibleRequests = requests;

  // Approved salary-cut days this year (LOP + half days; WFH has no cut), the same
  // rule the server uses for the LOP balance. Own balance in the employee view,
  // summed over the requests in view for Team Lead / HR.
  const approvedLopDays = useMemo(() => {
    if (isEmployeePortalView) {
      return balances.find((b) => b.leaveType === 'LOP')?.usedDays ?? 0;
    }
    // Counted by the server over everyone in view, not just this page.
    return requestSummary.approvedLopDays;
  }, [isEmployeePortalView, balances, requestSummary]);

  const visibleCalendarItems = useMemo(() => {
    if (isEmployeePortalView) return calendarItems.filter((c) => c.userId === user?.id);
    if (canActAsTeamLead && user?.role === 'TEAM_LEADER') {
      return calendarItems.filter((c) => c.userId !== user?.id);
    }
    return calendarItems;
  }, [isEmployeePortalView, canActAsTeamLead, calendarItems, user?.id, user?.role]);

  const handleApplySubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!startDate || !effectiveEndDate) {
      setFormError('Please select the date(s).');
      return;
    }
    if (effectiveEndDate < startDate) {
      setFormError('End date must be on or after start date.');
      return;
    }
    if (startDate < new Date().toISOString().split('T')[0]) {
      setFormError('Leave cannot be applied for a past date.');
      return;
    }
    // Leave has to start and end on a working day.
    const singleDay = startDate === effectiveEndDate;
    const boundaries = singleDay
      ? [{ label: 'The selected date', date: startDate }]
      : [
          { label: 'The start date', date: startDate },
          { label: 'The end date', date: effectiveEndDate },
        ];
    for (const { label, date } of boundaries) {
      const holiday = holidayMap.get(date);
      const reason = isDateWeekOff(date)
        ? `your weekly off (${myWeekOffDay === 1 ? 'Monday' : 'Sunday'})`
        : holiday
          ? `a company holiday (${holiday.title})`
          : null;
      if (reason) {
        const msg = `${label} is ${reason}. Leave cannot be applied on a weekly off or company holiday.`;
        setFormError(msg);
        notifyError(msg);
        return;
      }
    }
    if (requestedDays <= 0) {
      const msg =
        'Selected date(s) are company holidays or weekly offs. No leave application is required.';
      setFormError(msg);
      notifyError(msg);
      return;
    }
    if (hasBookedOverlap(startDate, effectiveEndDate)) {
      const msg =
        'One or more selected dates already have a pending or approved Leave / WFH / Half Day.';
      setFormError(msg);
      notifyError(msg);
      return;
    }
    setSubmitting(true);
    try {
      await leaveApi.applyLeave({
        leaveType,
        startDate,
        endDate: effectiveEndDate,
        reason,
      });
      setModalOpen(false);
      setLeaveType('LOP');
      setDurationMode('SINGLE');
      setStartDate('');
      setEndDate('');
      setReason('');
      setCalSelectStart('');
      setCalSelectEnd('');
      await loadData();
      notifySuccess(
        user?.role === 'EMPLOYEE'
          ? 'Leave request sent to your Team Lead. After their approval it goes to HR. You will get a notification at each step.'
          : 'Leave request sent to HR for approval. You will get a notification when they decide.',
      );
    } catch (err: any) {
      const msg = err?.message || 'Failed to submit leave request';
      setFormError(msg);
      notifyError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const [decisionDialog, setDecisionDialog] = useState<{
    req: LeaveRequest;
    stage: 'TEAM_LEAD' | 'HR';
    decision: 'APPROVED' | 'REJECTED';
  } | null>(null);
  const [cancelTargetId, setCancelTargetId] = useState<string | null>(null);

  // What the signed-in person can do with a request (used by its row and its side panel).
  const actionsFor = (req: LeaveRequest): LeaveRequestActions => {
    const isOwn = req.userId === user?.id;
    const mayAct = !isOwn || user?.role === 'SUPER_ADMIN';
    return {
      showTeamLeadActions:
        req.status === 'PENDING' && req.teamLeadStatus === 'PENDING' && canActAsTeamLead && mayAct,
      showHrActions:
        req.status === 'PENDING' &&
        req.teamLeadStatus === 'APPROVED' &&
        req.hrStatus === 'PENDING' &&
        canActAsHr &&
        mayAct,
      // Pending requests, and approved leave that has not started yet.
      showCancel:
        isOwn &&
        (req.status === 'PENDING' ||
          (req.status === 'APPROVED' && req.startDate.slice(0, 10) > new Date().toISOString().split('T')[0])),
    };
  };

  // A click anywhere on a request opens it, except on its own buttons.
  const openFromRow = (e: ReactMouseEvent, id: string) => {
    if ((e.target as HTMLElement).closest('button, a, input, select, textarea')) return;
    setOpenId(id);
  };
  const openFromKey = (e: ReactKeyboardEvent, id: string) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setOpenId(id);
    }
  };
  const openReq = openId ? requests.find((r) => r.id === openId) ?? null : null;
  const closePanel = useCallback(() => setOpenId(null), []);

  const handleStageDecision = (
    req: LeaveRequest,
    stage: 'TEAM_LEAD' | 'HR',
    decision: 'APPROVED' | 'REJECTED',
  ) => {
    setDecisionDialog({ req, stage, decision });
  };

  const confirmStageDecision = async (remarks?: string) => {
    if (!decisionDialog) return;
    const { req, stage, decision } = decisionDialog;
    setDecisionDialog(null);
    setActionBusyId(req.id);
    setError(null);
    try {
      if (stage === 'TEAM_LEAD') {
        await leaveApi.submitTeamLeadDecision(req.id, decision, remarks || undefined);
      } else {
        await leaveApi.submitHrDecision(req.id, decision, remarks || undefined);
      }
      await loadData();
      notifySuccess(
        decision === 'REJECTED'
          ? `Leave rejected. ${req.user.name} has been notified.`
          : stage === 'TEAM_LEAD'
            ? `Leave approved. It now goes to HR for final approval, and ${req.user.name} has been notified.`
            : `Leave approved. ${req.user.name} has been notified and their attendance for those days is updated.`,
      );
    } catch (err: any) {
      const msg = err?.message || 'Failed to update leave approval';
      setError(msg);
      notifyError(msg);
    } finally {
      setActionBusyId(null);
    }
  };

  const handleCancel = (id: string) => {
    setCancelTargetId(id);
  };

  const confirmCancel = async () => {
    if (!cancelTargetId) return;
    const id = cancelTargetId;
    const wasApproved = requests.find((r) => r.id === id)?.status === 'APPROVED';
    setCancelTargetId(null);
    setActionBusyId(id);
    setError(null);
    try {
      await leaveApi.cancelLeave(id);
      await loadData();
      notifySuccess(
        wasApproved
          ? 'Leave cancelled. HR has been informed.'
          : 'Leave request cancelled. It no longer waits for approval.',
      );
    } catch (err: any) {
      const msg = err?.message || 'Failed to cancel leave request';
      setError(msg);
      notifyError(msg);
    } finally {
      setActionBusyId(null);
    }
  };

  const todayStr = new Date().toISOString().split('T')[0];

  const monthCells = useMemo(
    () => buildMonthGrid(calendarYear, calendarMonth),
    [calendarYear, calendarMonth],
  );

  // Phone-only agenda under the month grid: the cells are too narrow to show names.
  const monthAgenda = useMemo(() => {
    const first = toIsoDate(calendarYear, calendarMonth, 1);
    const last = toIsoDate(
      calendarYear,
      calendarMonth,
      new Date(Date.UTC(calendarYear, calendarMonth, 0)).getUTCDate(),
    );
    const leaves = visibleCalendarItems
      .filter((i) => i.startDate.slice(0, 10) <= last && i.endDate.slice(0, 10) >= first)
      .sort((a, b) => a.startDate.localeCompare(b.startDate));
    const monthHolidays = holidays
      .filter((h) => {
        const d = String(h.date).slice(0, 10);
        return d >= first && d <= last;
      })
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));
    return { leaves, holidays: monthHolidays };
  }, [calendarYear, calendarMonth, visibleCalendarItems, holidays]);

  const calSelectedDays = useMemo(() => {
    if (!calSelectStart || !calSelectEnd) return 0;
    return countWorkingDays(calSelectStart, calSelectEnd);
  }, [calSelectStart, calSelectEnd, countWorkingDays]);

  const shiftCalendarMonth = (delta: number) => {
    let nextMonth = calendarMonth + delta;
    let nextYear = calendarYear;
    if (nextMonth < 1) {
      nextMonth = 12;
      nextYear -= 1;
    } else if (nextMonth > 12) {
      nextMonth = 1;
      nextYear += 1;
    }
    setCalendarMonth(nextMonth);
    setCalendarYear(nextYear);
  };

  const openApplyFromCalendar = (sDate: string, eDate: string) => {
    setFormError(null);
    setDurationMode(eDate && eDate > sDate ? 'RANGE' : 'SINGLE');
    setStartDate(sDate);
    setEndDate(eDate);
    setModalOpen(true);
  };

  const handleCalendarDayClick = (dateStr: string) => {
    if (!canApplyLeave) return;
    if (dateStr < todayStr) return;
    if (isDateWeekOff(dateStr)) return;
    if (hasBookedOverlap(dateStr, dateStr)) return;

    if (!calSelectStart || calSelectStart !== calSelectEnd || dateStr < calSelectStart) {
      setCalSelectStart(dateStr);
      setCalSelectEnd(dateStr);
      return;
    }
    if (dateStr === calSelectStart) {
      openApplyFromCalendar(calSelectStart, calSelectEnd);
      return;
    }
    if (hasBookedOverlap(calSelectStart, dateStr)) {
      notifyError('Selected range includes dates that already have a pending or approved leave/WFH.');
      return;
    }
    setCalSelectEnd(dateStr);
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-lg bg-[#072b53] text-amber-400 shadow-sm">
              <CalendarDays className="w-5 h-5" />
            </span>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white">
              Leave Management
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {isEmployeePortalView
              ? 'Your request goes to your Team Lead first, then to HR for final approval. All leave is unpaid.'
              : 'Requests require both Team Lead and HR approval before finalizing and syncing to Attendance Master.'}
          </p>
        </div>

        <div className="flex items-center gap-2.5 w-full sm:w-auto">
          <button
            type="button"
            disabled={refreshing || loading}
            onClick={() => void refresh()}
            className="flex-1 sm:flex-none justify-center inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing || loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {canApplyLeave && (
            <button
              type="button"
              onClick={() => {
                setFormError(null);
                setModalOpen(true);
              }}
              className="flex-1 sm:flex-none justify-center inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#072b53] hover:bg-[#0a3869] text-white shadow-sm text-xs font-bold transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4 text-amber-400" />
              Apply Leave
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium">
          {error}
        </div>
      )}

      {/* LOP Policy Summary Cards */}
      <div className={`grid grid-cols-2 ${user?.role === 'SUPER_ADMIN' ? 'lg:grid-cols-3' : 'lg:grid-cols-4'} gap-3 sm:gap-4`}>
        {user?.role !== 'SUPER_ADMIN' && (
          <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-3.5 sm:p-5 shadow-xs flex flex-col justify-between min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] sm:text-xs font-bold px-2 sm:px-2.5 py-1 rounded-lg border bg-amber-50 border-amber-200 text-amber-700 truncate">
                Loss of Pay (LOP)
              </span>
              <span className="text-[11px] font-semibold text-slate-400">
                {new Date().getUTCFullYear()}
              </span>
            </div>
            <div className="mt-4">
              <p className="text-2xl font-extrabold text-slate-900 dark:text-white">
                {loading ? (
                  <span className="inline-block h-7 w-10 rounded skeleton-shimmer" />
                ) : (
                  <CountUp value={approvedLopDays} />
                )}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {isEmployeePortalView ? 'Your approved LOP days' : 'Approved LOP days (all staff in view)'} · salary deducted
              </p>
            </div>
          </div>
        )}

        <div className="animate-card-enter bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-3.5 sm:p-5 shadow-xs flex flex-col justify-between min-w-0">
          <span className="text-[11px] sm:text-xs font-bold text-slate-500 uppercase tracking-wider">
            Pending Requests
          </span>
          <div className="mt-4">
            <p className="text-2xl font-extrabold text-slate-900 dark:text-white">
              {loading ? (
                <span className="inline-block h-7 w-10 rounded skeleton-shimmer" />
              ) : (
                <CountUp value={requestSummary.pending} />
              )}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">Awaiting TL / HR approval</p>
          </div>
        </div>

        <div className="animate-card-enter bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-3.5 sm:p-5 shadow-xs flex flex-col justify-between min-w-0">
          <span className="text-[11px] sm:text-xs font-bold text-slate-500 uppercase tracking-wider">
            Approved Requests
          </span>
          <div className="mt-4">
            <p className="text-2xl font-extrabold text-slate-900 dark:text-white">
              {loading ? (
                <span className="inline-block h-7 w-10 rounded skeleton-shimmer" />
              ) : (
                <CountUp value={requestSummary.approved} />
              )}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">Synced to Attendance as LOP</p>
          </div>
        </div>

        <div className={`${user?.role === 'SUPER_ADMIN' ? 'col-span-2' : 'col-span-2 sm:col-span-1'} lg:col-span-1 bg-amber-50/60 dark:bg-amber-950/20 rounded-lg border border-amber-200/80 dark:border-amber-800/60 p-3.5 sm:p-5 shadow-xs flex flex-col justify-between`}>
          <span className="text-xs font-bold text-amber-800 dark:text-amber-300">
            Leave &amp; Salary Policy
          </span>
          <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-2 leading-relaxed">
            <strong>Half Day:</strong> 0.5 day salary cut &bull; <strong>Leave (LOP):</strong> full day salary cut &bull; <strong>Work From Home:</strong> no salary deduction.
          </p>
        </div>
      </div>

      {/* Tabs & Filters */}
      <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
        <div className="px-3 sm:px-6 py-3 sm:py-4 border-b border-slate-200/80 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('requests')}
              className={`justify-center inline-flex items-center px-2 sm:px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${activeTab === 'requests'
                ? 'bg-[#072b53] hover:bg-[#051e3b] text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
                }`}
            >
              <span className="sm:hidden">Requests</span>
              <span className="hidden sm:inline">Leave Requests</span>
              &nbsp;({requestTotal})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('calendar')}
              className={`justify-center inline-flex items-center gap-1.5 px-2 sm:px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${activeTab === 'calendar'
                ? 'bg-[#072b53] hover:bg-[#051e3b] text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
                }`}
            >
              <CalendarDays className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden">Calendar</span>
              <span className="hidden sm:inline">Leave Calendar</span>
              ({visibleCalendarItems.length})
            </button>
          </div>

          {activeTab === 'requests' && (
            <div className="flex items-center gap-1.5 overflow-x-auto -mx-3 px-3 sm:mx-0 sm:px-0 pb-0.5">
              {(['ALL', 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`shrink-0 whitespace-nowrap px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${statusFilter === st
                    ? 'bg-[#072b53] hover:bg-[#051e3b] text-white shadow-xs border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                >
                  {st}
                </button>
              ))}
            </div>
          )}
        </div>

        {activeTab === 'requests' ? (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {loading ? (
              <div className="p-8 text-center text-xs text-slate-500">
                <div className="space-y-3">
                  {[1, 2, 3].map((i) => (
                    <div
                      key={i}
                      className="animate-card-enter rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] p-4 space-y-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <div className="h-4 w-40 rounded skeleton-shimmer" />
                        <div className="h-5 w-20 rounded-full skeleton-shimmer" />
                      </div>
                      <div className="h-3 w-64 rounded skeleton-shimmer" />
                      <div className="h-3 w-48 rounded skeleton-shimmer" />
                    </div>
                  ))}
                </div>
              </div>
            ) : visibleRequests.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500">
                No leave requests found for this view.
              </div>
            ) : (
              visibleRequests.map((req) => {
                const { showTeamLeadActions, showHrActions, showCancel } = actionsFor(req);
                const meta = LEAVE_TYPE_META[req.leaveType];
                const cancelledEarly =
                  req.status === 'CANCELLED' && req.teamLeadStatus === 'PENDING' && req.hrStatus === 'PENDING';
                const sameDay = req.startDate.slice(0, 10) === req.endDate.slice(0, 10);
                const busy = actionBusyId === req.id;

                return (
                  <div key={req.id} data-request-id={req.id}>
                  {/* Phones: a compact card. */}
                  <div
                    role="button"
                    tabIndex={0}
                    aria-label={`Open ${req.user.name}'s leave request`}
                    onClick={(e) => openFromRow(e, req.id)}
                    onKeyDown={(e) => openFromKey(e, req.id)}
                    className={`sm:hidden px-3.5 py-3 space-y-2.5 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#072b53]/30 ${focusId === req.id ? 'ring-2 ring-inset ring-amber-400 bg-amber-50/70 dark:bg-amber-500/10' : ''}`}
                  >
                    <div className="flex items-center gap-2.5">
                      <PersonPhoto
                        name={req.user.name}
                        sources={[idPhotos.get(req.userId), bioPhotos.get(req.userId)]}
                        className="shrink-0 w-9 h-9 rounded-full object-cover ring-1 ring-slate-200 dark:ring-slate-700 text-[11px]"
                        initialsClassName="bg-[#072b53] text-white font-bold"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-[13.5px] font-bold text-slate-900 dark:text-white truncate">{req.user.name}</div>
                        <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
                          <span className="font-mono">{req.user.employeeId}</span>
                          {req.user.team?.name ? ` · ${req.user.team.name}` : ''}
                        </div>
                      </div>
                      <span className={`shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full border ${statusBadge(req.status)}`}>
                        {req.status.charAt(0) + req.status.slice(1).toLowerCase()}
                      </span>
                      <ChevronRight aria-hidden className="shrink-0 -ml-1 w-4 h-4 text-slate-300 dark:text-slate-600" />
                    </div>

                    <div className="flex items-center gap-2 flex-wrap text-[12px]">
                      {req.totalDays <= 0 && req.leaveType === 'LOP' ? (
                        <span className="text-[10.5px] font-semibold px-1.5 py-0.5 rounded-md border bg-sky-50 border-sky-200 text-sky-700">
                          No LOP (Holiday / Off)
                        </span>
                      ) : (
                        <span className={`text-[10.5px] font-semibold px-1.5 py-0.5 rounded-md border ${meta.bg} ${meta.accent}`}>
                          {meta.label}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 font-semibold text-slate-800 dark:text-slate-200">
                        <CalendarDays className="w-3.5 h-3.5 text-slate-400" />
                        {sameDay
                          ? formatShortDate(req.startDate)
                          : `${formatShortDate(req.startDate)} – ${formatShortDate(req.endDate)}`}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-500 dark:text-slate-400">
                        {req.totalDays} {req.totalDays === 1 ? 'day' : 'days'}
                      </span>
                    </div>

                    {req.reason && (
                      <p className="text-[12px] text-slate-600 dark:text-slate-300 border-l-2 border-slate-200 dark:border-slate-700 pl-2 line-clamp-2 break-words">
                        {req.reason}
                      </p>
                    )}

                    {cancelledEarly ? (
                      <div className="text-[11px] font-medium text-slate-500">Cancelled before any approval.</div>
                    ) : (
                      <div className="flex items-center gap-2 text-[11px] rounded-lg bg-slate-50 dark:bg-slate-900/60 px-2.5 py-1.5">
                        <ApprovalStep
                          label="TL"
                          decision={req.status === 'CANCELLED' && req.teamLeadStatus === 'PENDING' ? 'CANCELLED' : req.teamLeadStatus}
                          by={req.teamLeadApprovedBy?.name}
                        />
                        <ChevronRight className="w-3 h-3 shrink-0 text-slate-300 dark:text-slate-600" />
                        <ApprovalStep
                          label="HR"
                          decision={req.status === 'CANCELLED' && req.hrStatus === 'PENDING' ? 'CANCELLED' : req.hrStatus}
                          by={req.hrApprovedBy?.name}
                        />
                      </div>
                    )}

                    {(showTeamLeadActions || showHrActions || showCancel) && (
                      <div className="flex items-center gap-2">
                        {(showTeamLeadActions || showHrActions) && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleStageDecision(req, showHrActions ? 'HR' : 'TEAM_LEAD', 'REJECTED')}
                              className="flex-1 inline-flex items-center justify-center gap-1 h-8 rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 text-xs font-semibold active:bg-rose-50 dark:active:bg-rose-950/40 disabled:opacity-50"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              Reject
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleStageDecision(req, showHrActions ? 'HR' : 'TEAM_LEAD', 'APPROVED')}
                              className="flex-1 inline-flex items-center justify-center gap-1 h-8 rounded-lg bg-emerald-600 text-white text-xs font-semibold shadow-xs active:bg-emerald-700 disabled:opacity-50"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              {showHrActions ? 'HR Approve' : 'TL Approve'}
                            </button>
                          </>
                        )}
                        {showCancel && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleCancel(req.id)}
                            className="flex-1 inline-flex items-center justify-center h-8 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold disabled:opacity-50"
                          >
                            Cancel request
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Tablets and up: the full row. */}
                  <div
                    role="button"
                    tabIndex={0}
                    aria-label={`Open ${req.user.name}'s leave request`}
                    onClick={(e) => openFromRow(e, req.id)}
                    onKeyDown={(e) => openFromKey(e, req.id)}
                    className={`group hidden sm:flex cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#072b53]/30 p-4 sm:p-5 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors flex-col lg:flex-row lg:items-center lg:justify-between gap-4 ${focusId === req.id ? 'ring-2 ring-inset ring-amber-400 bg-amber-50/70 dark:bg-amber-500/10' : ''}`}
                  >
                    <div className="lg:flex-1 space-y-1.5 min-w-0 motion-safe:transition-transform motion-safe:duration-200 motion-safe:group-hover:translate-x-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-bold text-slate-900 mr-1">
                          {req.user.name}
                        </span>
                        <span className="inline-flex h-6 items-center px-2 rounded-md border text-[11px] leading-none whitespace-nowrap font-mono text-slate-500 bg-slate-100 border-slate-100">
                          {req.user.employeeId}
                        </span>
                        {req.user.team?.name && (
                          <span className="inline-flex h-6 items-center px-2 rounded-md border text-[11px] leading-none whitespace-nowrap text-slate-600 bg-slate-100 border-slate-100">
                            {req.user.team.name}
                          </span>
                        )}
                        {req.totalDays <= 0 && req.leaveType === 'LOP' ? (
                          <span className="inline-flex h-6 items-center px-2 rounded-md border text-[11px] leading-none whitespace-nowrap font-semibold bg-sky-50 border-sky-200 text-sky-700">
                            No LOP (Holiday / Off)
                          </span>
                        ) : (
                          <span className={`inline-flex h-6 items-center px-2 rounded-md border text-[11px] leading-none whitespace-nowrap font-semibold ${meta.bg} ${meta.accent}`}>
                            {meta.label}
                          </span>
                        )}
                        <span className={`inline-flex h-6 items-center px-2.5 rounded-full border text-[11px] leading-none font-bold ${statusBadge(req.status)}`}>
                          {req.status}
                        </span>
                      </div>

                      <div className="text-xs text-slate-700 font-medium">
                        {formatDate(req.startDate)} &rarr; {formatDate(req.endDate)} ({req.totalDays}{' '}
                        {req.totalDays === 1 ? 'day' : 'days'})
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 break-words leading-relaxed"><span className="text-slate-400">Reason:</span> {req.reason}</p>

                      {/* Dual-Stage Approval Badges */}
                      {req.status === 'CANCELLED' &&
                      req.teamLeadStatus === 'PENDING' &&
                      req.hrStatus === 'PENDING' ? (
                        <div className="pt-1 text-[11px] font-semibold text-slate-500">
                          Cancelled by the employee before any approval.
                        </div>
                      ) : (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <span
                          className={`inline-flex h-6 items-center gap-1 text-[11px] leading-none font-semibold px-2.5 rounded-md border ${decisionBadge(req.status === 'CANCELLED' && req.teamLeadStatus === 'PENDING' ? 'CANCELLED' : req.teamLeadStatus)}`}
                        >
                          <ShieldCheck className="w-3 h-3" />
                          Team Lead:{' '}
                          {req.status === 'CANCELLED' && req.teamLeadStatus === 'PENDING'
                            ? 'NOT NEEDED'
                            : req.teamLeadStatus}
                          {req.teamLeadApprovedBy ? ` (${req.teamLeadApprovedBy.name})` : ''}
                        </span>
                        <span
                          className={`inline-flex h-6 items-center gap-1 text-[11px] leading-none font-semibold px-2.5 rounded-md border ${decisionBadge(req.status === 'CANCELLED' && req.hrStatus === 'PENDING' ? 'CANCELLED' : req.hrStatus)}`}
                        >
                          <ShieldCheck className="w-3 h-3" />
                          HR:{' '}
                          {req.status === 'CANCELLED' && req.hrStatus === 'PENDING'
                            ? 'NOT NEEDED'
                            : req.hrStatus}
                          {req.hrApprovedBy ? ` (${req.hrApprovedBy.name})` : ''}
                        </span>
                      </div>
                      )}
                    </div>

                    {/* Action Buttons */}
                    <div className="flex flex-wrap items-center gap-2 [&>button]:flex-1 sm:[&>button]:flex-none [&>button]:justify-center">
                      {showTeamLeadActions && (
                        <>
                          <button
                            type="button"
                            disabled={actionBusyId === req.id}
                            onClick={() => void handleStageDecision(req, 'TEAM_LEAD', 'APPROVED')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            TL Approve
                          </button>
                          <button
                            type="button"
                            disabled={actionBusyId === req.id}
                            onClick={() => void handleStageDecision(req, 'TEAM_LEAD', 'REJECTED')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-50"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            TL Reject
                          </button>
                        </>
                      )}

                      {showHrActions && (
                        <>
                          <button
                            type="button"
                            disabled={actionBusyId === req.id}
                            onClick={() => void handleStageDecision(req, 'HR', 'APPROVED')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            HR Approve
                          </button>
                          <button
                            type="button"
                            disabled={actionBusyId === req.id}
                            onClick={() => void handleStageDecision(req, 'HR', 'REJECTED')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-50"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            HR Reject
                          </button>
                        </>
                      )}

                      {showCancel && (
                        <button
                          type="button"
                          disabled={actionBusyId === req.id}
                          onClick={() => void handleCancel(req.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-100 disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                    {/* Hint that the row opens. */}
                    <ChevronRight
                      aria-hidden
                      className="hidden lg:block shrink-0 -ml-1 w-5 h-5 text-slate-300 dark:text-slate-600 transition-colors group-hover:text-[#072b53] dark:group-hover:text-slate-300 motion-safe:transition-transform motion-safe:duration-200 motion-safe:group-hover:translate-x-1"
                    />
                  </div>
                  </div>
                );
              })
            )}
            {!loading && (
              <Pagination
                total={requestTotal}
                page={requestPage}
                pageSize={REQUEST_PAGE_SIZE}
                onPageChange={setRequestPage}
              />
            )}
          </div>
        ) : (
          <div className="p-3 sm:p-6 space-y-4 sm:space-y-5">
            {/* Calendar Controls & Legend */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => shiftCalendarMonth(-1)}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 hover:bg-slate-50 cursor-pointer"
                  title="Previous Month"
                  aria-label="Previous Month"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <h3 className="flex-1 sm:flex-none text-sm font-bold text-slate-900 dark:text-white sm:min-w-[140px] text-center">
                  {MONTH_NAMES[calendarMonth - 1]} {calendarYear}
                </h3>
                <button
                  type="button"
                  onClick={() => shiftCalendarMonth(1)}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 hover:bg-slate-50 cursor-pointer"
                  title="Next Month"
                  aria-label="Next Month"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const now = new Date();
                    setCalendarMonth(now.getUTCMonth() + 1);
                    setCalendarYear(now.getUTCFullYear());
                  }}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Today
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-cyan-500" />
                  Today
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                  Approved Leave
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                  Pending Approval
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-violet-500" />
                  {isEmployeePortalView || user?.role === 'TEAM_LEADER'
                    ? `Week Off (${myWeekOffDay === 1 ? 'Monday' : 'Sunday'})`
                    : 'Week Off (Mon: Sales / Sun: Digital)'}
                </span>
                {canApplyLeave && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#072b53]" />
                    Selected Date / Range
                  </span>
                )}
              </div>
            </div>

            {/* Selection Action Bar for Employee Leave Application */}
            {canApplyLeave && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                {calSelectStart ? (
                  <>
                    <div className="text-xs text-slate-700 dark:text-slate-200">
                      <span className="font-bold text-[#072b53] dark:text-amber-400">
                        Selected: {formatDate(calSelectStart)}
                        {calSelectEnd && calSelectEnd !== calSelectStart
                          ? ` – ${formatDate(calSelectEnd)}`
                          : ''}
                      </span>{' '}
                      <span className="text-slate-500">
                        ({calSelectedDays} {calSelectedDays === 1 ? 'day' : 'days'}) &bull;{' '}
                        {calSelectStart === calSelectEnd
                          ? 'Click another date to select a range, or click Apply Leave.'
                          : 'Ready to submit.'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 [&>button]:flex-1 sm:[&>button]:flex-none [&>button]:justify-center">
                      <button
                        type="button"
                        onClick={() => {
                          setCalSelectStart('');
                          setCalSelectEnd('');
                        }}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-white cursor-pointer"
                      >
                        Clear
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          openApplyFromCalendar(calSelectStart, calSelectEnd || calSelectStart)
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#072b53] hover:bg-[#0a3869] text-white text-xs font-bold cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5 text-amber-400" />
                        Apply Leave
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-slate-500">
                    <span className="sm:hidden">Tap today or an upcoming date to pick a day, then tap another to pick a range.</span>
                    <span className="hidden sm:inline">Click any today or upcoming date on the calendar to select a single day or date interval and apply for leave.</span>
                  </p>
                )}
              </div>
            )}

            {/* 7-Column Month Grid */}
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              {canActAsHr && (
                <div className="p-3 bg-purple-50/70 dark:bg-purple-950/20 border-b border-purple-200/70 dark:border-purple-900/40 grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
                  <span className="col-span-2 text-[11px] font-bold text-purple-900 dark:text-purple-300 uppercase tracking-wider mr-1">
                    Announce Holiday:
                  </span>
                  <input
                    type="date"
                    value={holidayDate}
                    onChange={(e) => setHolidayDate(e.target.value)}
                    className="order-2 sm:order-none w-full sm:w-auto min-w-0 px-2.5 py-1.5 rounded-lg border border-purple-200 dark:border-purple-800 bg-white dark:bg-slate-900 text-xs"
                  />
                  <input
                    type="text"
                    value={holidayTitle}
                    onChange={(e) => setHolidayTitle(e.target.value)}
                    placeholder="Holiday name (e.g. Diwali)"
                    className="col-span-2 order-1 sm:order-none w-full sm:w-auto min-w-0 sm:min-w-[180px] px-2.5 py-1.5 rounded-lg border border-purple-200 dark:border-purple-800 bg-white dark:bg-slate-900 text-xs"
                  />
                  <button
                    type="button"
                    disabled={holidayBusy || !holidayDate || !holidayTitle.trim()}
                    onClick={async () => {
                      try {
                        setHolidayBusy(true);
                        await leaveApi.createHoliday({
                          date: holidayDate,
                          title: holidayTitle.trim(),
                        });
                        setHolidayDate('');
                        setHolidayTitle('');
                        await loadHolidays();
                        notifySuccess('Company holiday marked on calendar.');
                      } catch {
                        notifyError('Failed to mark holiday.');
                      } finally {
                        setHolidayBusy(false);
                      }
                    }}
                    className="order-3 sm:order-none px-3 py-1.5 rounded-lg bg-purple-700 hover:bg-purple-800 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
                  >
                    Mark Holiday
                  </button>
                  {holidays.length > 0 && (
                    <div className="col-span-2 order-4 sm:order-none w-full flex flex-wrap gap-1.5 pt-1 max-h-24 overflow-y-auto">
                      {holidays.map((h) => (
                        <span
                          key={h.id}
                          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-purple-100 text-purple-900 border border-purple-200 text-[11px] font-medium"
                        >
                          <span>{String(h.date).slice(0, 10)} · {h.title}</span>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteHoliday(h)}
                            aria-label={`Remove holiday ${h.title}`}
                            className="text-purple-700 hover:text-rose-600 font-bold px-0.5"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
              <div className="grid grid-cols-7 bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                  <div
                    key={d}
                    className="py-2 text-center text-[10px] sm:text-[11px] font-bold uppercase sm:tracking-wider text-slate-500"
                  >
                    <span className="sm:hidden">{d.slice(0, 1)}</span>
                    <span className="hidden sm:inline">{d}</span>
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7 divide-x divide-y divide-slate-100 dark:divide-slate-800/80">
                {monthCells.map((cell, idx) => {
                  if (!cell) {
                    return (
                      <div
                        key={`empty-${idx}`}
                        className="min-h-[52px] sm:min-h-[92px] bg-slate-50/40 dark:bg-slate-950/30"
                      />
                    );
                  }

                  const { dateStr, day } = cell;
                  const isToday = dateStr === todayStr;
                  const isPast = dateStr < todayStr;
                  const isSelected =
                    Boolean(calSelectStart) &&
                    dateStr >= calSelectStart &&
                    dateStr <= (calSelectEnd || calSelectStart);

                  const dayHoliday = holidayMap.get(dateStr);
                  const dayOfWeek = new Date(`${dateStr}T00:00:00Z`).getUTCDay();
                  const dayLeaves = dayHoliday
                    ? []
                    : visibleCalendarItems.filter((item) => {
                        const s = item.startDate.slice(0, 10);
                        const e = item.endDate.slice(0, 10);
                        if (dateStr < s || dateStr > e) return false;
                        const deptAndTeam =
                          `${item.user?.team?.name ?? ''}`.toLowerCase();
                        const itemWeekOff = deptAndTeam.includes('sales') ? 1 : 0;
                        return dayOfWeek !== itemWeekOff;
                      });
                  const isMyWeekOff =
                    (isEmployeePortalView || user?.role === 'TEAM_LEADER') &&
                    dayOfWeek === myWeekOffDay;
                  const orgWeekOffLabel =
                    !isEmployeePortalView && user?.role !== 'TEAM_LEADER'
                      ? dayOfWeek === 1
                        ? 'Sales Off'
                        : dayOfWeek === 0
                          ? 'Digital Off'
                          : null
                      : null;

                  const myLeaves = dayLeaves.filter((item) => item.userId === user?.id);
                  const myApproved = myLeaves.some((l) => l.status === 'APPROVED');
                  const myPending = myLeaves.some((l) => l.status === 'PENDING');
                  const myApprovedWfh = myLeaves.some(
                    (l) => l.status === 'APPROVED' && l.leaveType === 'WFH',
                  );
                  const isBooked = myLeaves.length > 0;
                  const canSelect = canApplyLeave && !isPast && !isBooked && !isMyWeekOff && !dayHoliday;
                  const canViewDayModal = (canActAsHr || canActAsTeamLead) && dayLeaves.length > 0;

                  return (
                    <button
                      key={dateStr}
                      type="button"
                      disabled={!canSelect && !canViewDayModal && !canActAsHr && !dayHoliday && !isMyWeekOff}
                      onClick={() =>
                        canViewDayModal
                          ? setDayModalData({ dateStr, leaves: dayLeaves })
                          : canActAsHr
                            ? (() => {
                                setHolidayModalDate(dateStr);
                                setHolidayEndDate(dateStr);
                              })()
                            : dayHoliday
                              ? setDayInfoModal({
                                  dateStr,
                                  title: 'Company Holiday',
                                  subtitle: dayHoliday.title,
                                })
                              : isMyWeekOff
                                ? setDayInfoModal({
                                    dateStr,
                                    title: 'Week Off',
                                    subtitle: `Scheduled Week Off (${myWeekOffDay === 1 ? 'Monday' : 'Sunday'})`,
                                  })
                                : handleCalendarDayClick(dateStr)
                      }
                      title={
                        dayHoliday
                          ? `Company Holiday: ${dayHoliday.title}`
                          : canViewDayModal
                          ? `${dayLeaves.length} employee(s) on leave — click to view details`
                          : isMyWeekOff
                            ? `Week Off (${myWeekOffDay === 1 ? 'Monday' : 'Sunday'})`
                            : myLeaves.length > 0
                              ? myLeaves
                                  .map(
                                    (l) =>
                                      `${l.status}: ${formatDate(l.startDate)} - ${formatDate(l.endDate)} (${l.reason})`,
                                  )
                                  .join('\n')
                              : canSelect
                                ? 'Click to select date for leave'
                                : undefined
                      }
                      className={`min-w-0 min-h-[52px] sm:min-h-[92px] p-1 sm:p-2 text-left flex flex-col items-center sm:items-stretch justify-start sm:justify-between transition-colors ${
                        dayHoliday
                          ? 'bg-purple-100/90 dark:bg-purple-950/40 ring-1 ring-inset ring-purple-300'
                          : isSelected
                          ? 'bg-[#072b53]/10 ring-2 ring-inset ring-[#072b53]'
                          : myApprovedWfh
                            ? 'bg-sky-100/90 dark:bg-sky-950/35'
                            : myApproved
                              ? 'bg-emerald-100/90 dark:bg-emerald-950/40'
                              : myPending
                                ? 'bg-amber-100/70 dark:bg-amber-950/30'
                                : isMyWeekOff
                                  ? 'bg-violet-100/80 dark:bg-violet-950/35'
                                  : canSelect || canViewDayModal
                                    ? 'bg-white dark:bg-[#0f172a] hover:bg-slate-50 dark:hover:bg-slate-800/50'
                                    : 'bg-slate-50/50 dark:bg-slate-900/40'
                      } ${canSelect || canViewDayModal ? 'cursor-pointer' : 'cursor-default'}`}
                    >
                      <div className="flex flex-col sm:flex-row items-center sm:justify-between gap-0.5 w-full">
                        <span
                          className={`text-[11px] sm:text-xs font-bold inline-flex items-center justify-center w-6 h-6 rounded-full shrink-0 ${
                            isSelected
                              ? 'bg-[#072b53] text-white'
                              : isToday
                                ? 'bg-cyan-500 text-white'
                                : isMyWeekOff
                                  ? 'text-violet-700 dark:text-violet-300'
                                  : isPast
                                    ? 'text-slate-400'
                                    : 'text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {day}
                        </span>
                        {myApproved ? (
                          <>
                            <span
                              className={`hidden sm:inline-block text-[9px] font-black uppercase px-1.5 py-0.5 rounded text-white ${
                                myApprovedWfh ? 'bg-sky-600' : 'bg-emerald-600'
                              }`}
                            >
                              Approved
                            </span>
                            <span
                              className={`sm:hidden w-2 h-2 rounded-full inline-block ${
                                myApprovedWfh ? 'bg-sky-600' : 'bg-emerald-600'
                              }`}
                            />
                          </>
                        ) : myPending ? (
                          <>
                            <span className="hidden sm:inline-block text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-amber-500 text-white">
                              Pending
                            </span>
                            <span className="sm:hidden w-2 h-2 rounded-full bg-amber-500 inline-block" />
                          </>
                        ) : dayHoliday ? (
                          <>
                            <span className="hidden sm:inline-block mt-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-purple-200 text-purple-900 truncate max-w-full">
                              {dayHoliday.title}
                            </span>
                            <span className="sm:hidden w-2 h-2 rounded-full bg-purple-600 inline-block" />
                          </>
                        ) : isMyWeekOff ? (
                          <>
                            <span className="hidden sm:inline-block text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-violet-200/80 text-violet-900 border border-violet-300">
                              Week Off
                            </span>
                            <span className="sm:hidden w-2 h-2 rounded-full bg-violet-500 inline-block" />
                          </>
                        ) : orgWeekOffLabel ? (
                          <>
                            <span className="hidden sm:inline-block text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded bg-violet-100 text-violet-800 border border-violet-200">
                              {orgWeekOffLabel}
                            </span>
                            <span className="sm:hidden w-2 h-2 rounded-full bg-violet-400 inline-block" />
                          </>
                        ) : null}
                      </div>

                      {!isEmployeePortalView && dayLeaves.length > 0 && (
                        <span
                          className={`sm:hidden mt-0.5 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold leading-[18px] text-center text-white ${
                            dayLeaves.some((l) => l.status === 'PENDING') ? 'bg-amber-500' : 'bg-emerald-600'
                          }`}
                        >
                          {dayLeaves.length}
                        </span>
                      )}

                      <div className="hidden sm:block space-y-1 mt-1.5 w-full">
                        {isEmployeePortalView ? (
                          myLeaves.slice(0, 1).map((l) => {
                            const typeLabel =
                              l.leaveType === 'WFH'
                                ? 'WFH'
                                : l.leaveType === 'HALF_DAY'
                                  ? 'Half Day'
                                  : 'Leave';
                            return (
                              <div
                                key={l.id}
                                className={`text-[10px] font-semibold px-1.5 py-0.5 rounded truncate border ${
                                  l.status === 'APPROVED'
                                    ? l.leaveType === 'WFH'
                                      ? 'bg-sky-200/80 text-sky-900 border-sky-300'
                                      : 'bg-emerald-200/80 text-emerald-900 border-emerald-300'
                                    : 'bg-amber-200/70 text-amber-900 border-amber-300'
                                }`}
                              >
                                {typeLabel} {l.status === 'APPROVED' ? 'Approved' : 'Pending'}
                              </div>
                            );
                          })
                        ) : dayLeaves.length > 3 ? (
                          <div className="inline-flex items-center justify-center w-full px-2 py-1 rounded-md bg-[#072b53] text-white text-[10px] font-bold">
                            {dayLeaves.length} on leave
                          </div>
                        ) : (
                          dayLeaves.map((l) => (
                            <div
                              key={l.id}
                              className={`text-[10px] font-medium px-1.5 py-0.5 rounded truncate border ${
                                l.status === 'APPROVED'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-amber-50 text-amber-700 border-amber-200'
                              }`}
                            >
                              {l.user.name.split(' ')[0]} ({l.status})
                            </div>
                          ))
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Phone agenda: the cells only show dots on small screens */}
            <div className="sm:hidden space-y-2">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                This month
              </h4>
              {monthAgenda.leaves.length === 0 && monthAgenda.holidays.length === 0 ? (
                <p className="text-xs text-slate-500">No leave or holidays in {MONTH_NAMES[calendarMonth - 1]}.</p>
              ) : (
                <ul className="space-y-2">
                  {monthAgenda.holidays.map((h) => (
                    <li
                      key={`h-${h.id}`}
                      className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-purple-200 bg-purple-50 dark:bg-purple-950/30 dark:border-purple-900/50"
                    >
                      <span className="w-2 h-2 rounded-full bg-purple-600 shrink-0" />
                      <span className="text-xs font-semibold text-purple-900 dark:text-purple-200 truncate flex-1 min-w-0">
                        {h.title}
                      </span>
                      <span className="text-[11px] text-purple-700 dark:text-purple-300 shrink-0">
                        {formatDate(String(h.date))}
                      </span>
                    </li>
                  ))}
                  {monthAgenda.leaves.map((l) => {
                    const dot =
                      l.status === 'APPROVED'
                        ? l.leaveType === 'WFH'
                          ? 'bg-sky-600'
                          : 'bg-emerald-600'
                        : 'bg-amber-500';
                    const sameDay = l.startDate.slice(0, 10) === l.endDate.slice(0, 10);
                    return (
                      <li
                        key={l.id}
                        className="flex items-start gap-2.5 px-3.5 py-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] shadow-xs"
                      >
                        <span className={`mt-1 w-2 h-2 rounded-full shrink-0 ${dot}`} />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                              {isEmployeePortalView ? LEAVE_TYPE_META[l.leaveType].label : l.user.name}
                            </span>
                            <span
                              className={`shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full border ${statusBadge(l.status)}`}
                            >
                              {l.status}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {formatDate(l.startDate)}
                            {sameDay ? '' : ` – ${formatDate(l.endDate)}`}
                            {!isEmployeePortalView ? ` • ${LEAVE_TYPE_META[l.leaveType].label}` : ''}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Apply Leave Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[1px] p-0 sm:p-4">
          <div className="bg-white dark:bg-[#0f172a] rounded-none sm:rounded-lg border-0 sm:border border-slate-200/80 dark:border-slate-800 shadow-2xl w-full max-w-lg h-dvh sm:h-auto sm:max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between shrink-0">
              <h2 className="text-sm font-bold text-slate-900">Apply for Leave</h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleApplySubmit(e)} className="flex-1 min-h-0 p-4 sm:p-5 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-5 space-y-3.5 overflow-y-auto">
              {formError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">
                  {formError}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Request Type
                </label>
                <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                  {(
                    [
                      { key: 'HALF_DAY', title: 'Half Day', sub: '0.5d salary cut' },
                      { key: 'LOP', title: 'Leave (LOP)', sub: 'Full salary cut' },
                      { key: 'WFH', title: 'Work From Home', sub: 'No salary cut' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => {
                        setLeaveType(opt.key);
                        if (opt.key === 'HALF_DAY') {
                          setDurationMode('SINGLE');
                          if (startDate) setEndDate(startDate);
                        }
                      }}
                      className={`p-2 sm:p-2.5 rounded-lg border text-left transition-colors cursor-pointer min-w-0 ${
                        leaveType === opt.key
                          ? 'bg-[#072b53] border-[#072b53] text-white shadow-xs'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <div className="text-[11px] sm:text-xs font-bold leading-tight">{opt.title}</div>
                      <div
                        className={`text-[10px] mt-0.5 ${
                          leaveType === opt.key ? 'text-amber-300' : 'text-slate-500'
                        }`}
                      >
                        {opt.sub}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div
                className={`p-3 rounded-lg border text-xs ${
                  leaveType === 'WFH'
                    ? 'bg-sky-50 border-sky-200 text-sky-800'
                    : leaveType === 'HALF_DAY'
                      ? 'bg-orange-50 border-orange-200 text-orange-800'
                      : 'bg-amber-50 border-amber-200 text-amber-800'
                }`}
              >
                {leaveType === 'WFH' ? (
                  <>
                    <span className="font-bold">Work From Home (WFH):</span> Marked as working from home with <strong>no salary deduction</strong> once approved.
                  </>
                ) : leaveType === 'HALF_DAY' ? (
                  <>
                    <span className="font-bold">Half Day Leave:</span> Deducts <strong>0.5 day salary</strong> per selected day once approved.
                  </>
                ) : (
                  <>
                    <span className="font-bold">Leave (Loss of Pay):</span> Full day salary for approved leave days will be deducted proportionally.
                  </>
                )}
              </div>

              {(leaveType === 'LOP' || leaveType === 'WFH') && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Duration
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setDurationMode('SINGLE');
                        if (startDate) setEndDate(startDate);
                      }}
                      className={`py-2 px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                        durationMode === 'SINGLE'
                          ? 'bg-[#072b53] border-[#072b53] text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      1 Day
                    </button>
                    <button
                      type="button"
                      onClick={() => setDurationMode('RANGE')}
                      className={`py-2 px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                        durationMode === 'RANGE'
                          ? 'bg-[#072b53] border-[#072b53] text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      More than 1 Day
                    </button>
                  </div>
                </div>
              )}

              <div>
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 mb-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    {leaveType === 'HALF_DAY' || durationMode === 'SINGLE'
                      ? 'Select Date'
                      : 'Select Start → End Date'}
                  </label>
                  <div className="text-[11px] font-medium text-slate-600">
                    {startDate ? (
                      <>
                        <span className="font-semibold text-slate-900">{formatDate(startDate)}</span>
                        {durationMode === 'RANGE' &&
                          leaveType !== 'HALF_DAY' &&
                          endDate &&
                          endDate !== startDate && (
                            <>
                              {' → '}
                              <span className="font-semibold text-slate-900">{formatDate(endDate)}</span>
                            </>
                          )}
                        <span className="ml-1.5 text-indigo-700 font-semibold">
                          ({calendarSelectedDays} {calendarSelectedDays === 1 ? 'day' : 'days'} selected)
                        </span>
                      </>
                    ) : (
                      'Click a date below'
                    )}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                  <div className="flex items-center justify-between mb-2">
                    <button
                      type="button"
                      onClick={() =>
                        setApplyCalMonth(
                          (prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1),
                        )
                      }
                      className="px-2 py-1 rounded-md border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      ‹
                    </button>
                    <span className="text-xs font-bold text-slate-800">
                      {applyCalMonth.toLocaleString('en-US', { month: 'long', year: 'numeric' })}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setApplyCalMonth(
                          (prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1),
                        )
                      }
                      className="px-2 py-1 rounded-md border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      ›
                    </button>
                  </div>

                  <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold text-slate-400 mb-1">
                    {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                      <div key={d}>{d}</div>
                    ))}
                  </div>

                  <div className="grid grid-cols-7 gap-1">
                    {applyCalendarDays.map((cell, idx) => {
                      if (!cell) return <div key={`empty-${idx}`} />;
                      const { dateStr, day } = cell;
                      const todayStr = new Date().toISOString().split('T')[0];
                      const isPast = dateStr < todayStr;
                      const holiday = holidayMap.get(dateStr);
                      const dow = new Date(`${dateStr}T00:00:00Z`).getUTCDay();
                      const isWeekOff = dow === myWeekOffDay;
                      const isStart = startDate === dateStr;
                      const isEnd =
                        (leaveType === 'HALF_DAY' || durationMode === 'SINGLE'
                          ? startDate
                          : endDate || startDate) === dateStr;
                      const rangeEnd =
                        leaveType === 'HALF_DAY' || durationMode === 'SINGLE'
                          ? startDate
                          : endDate || startDate;
                      const inRange =
                        Boolean(startDate) &&
                        Boolean(rangeEnd) &&
                        dateStr >= startDate &&
                        dateStr <= rangeEnd;

                      let cellCls =
                        'bg-white text-slate-700 border-slate-200 hover:bg-slate-100';
                      if (isPast) {
                        cellCls = 'bg-slate-100/70 text-slate-300 border-transparent cursor-not-allowed';
                      } else if (isStart || isEnd) {
                        cellCls = 'bg-[#072b53] text-white border-[#072b53] font-bold shadow-xs';
                      } else if (inRange && (holiday || isWeekOff)) {
                        cellCls = 'bg-sky-50 text-sky-600 border-sky-200 line-through';
                      } else if (inRange) {
                        cellCls = 'bg-indigo-200 text-indigo-950 border-indigo-400 font-semibold';
                      } else if (holiday) {
                        cellCls = 'bg-sky-50 text-sky-700 border-sky-200 font-semibold';
                      } else if (isWeekOff) {
                        cellCls = 'bg-slate-100 text-slate-400 border-slate-200';
                      }

                      return (
                        <button
                          key={dateStr}
                          type="button"
                          disabled={isPast}
                          title={
                            holiday
                              ? `Holiday: ${holiday.title}`
                              : isWeekOff
                                ? 'Weekly Off'
                                : dateStr
                          }
                          onClick={() => {
                            if (isPast) return;
                            if (leaveType === 'HALF_DAY' || durationMode === 'SINGLE') {
                              setStartDate(dateStr);
                              setEndDate(dateStr);
                              return;
                            }
                            if (!startDate || (endDate && endDate !== startDate) || dateStr < startDate) {
                              setStartDate(dateStr);
                              setEndDate(dateStr);
                            } else {
                              setEndDate(dateStr);
                            }
                          }}
                          className={`relative h-9 sm:h-8 rounded-lg border text-[11px] transition-colors ${!isPast ? 'cursor-pointer' : ''} ${cellCls}`}
                        >
                          {day}
                          {holiday && (
                            <span
                              className={`absolute bottom-0.5 left-1/2 -translate-x-1/2 h-1 w-1 rounded-full ${
                                isStart || isEnd ? 'bg-amber-300' : 'bg-sky-500'
                              }`}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-3 mt-2 pt-2 border-t border-slate-200/80 text-[10px] text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-[#072b53]" /> Selected
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-indigo-400" /> Working Days
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-sky-500" /> Holiday (Skipped)
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-slate-300" /> Weekly Off
                    </span>
                  </div>
                </div>
              </div>

              {holidaysInSelectedRange.length > 0 && requestedDays > 0 && (
                <div className="text-xs font-medium text-sky-800 bg-sky-50 border border-sky-200 px-3.5 py-2 rounded-lg">
                  Skipped holiday(s):{' '}
                  <strong>
                    {holidaysInSelectedRange
                      .map((h) => `${formatDate(h.date)} (${h.title})`)
                      .join(', ')}
                  </strong>{' '}
                  — not counted as LOP.
                </div>
              )}

              {isNonWorkingSelection && (
                <div className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-3.5 py-2.5 rounded-lg">
                  Selected date(s) fall on a Company Holiday or Weekly Off — no leave application is required.
                </div>
              )}

              {requestedDays > 0 && (
                <div className="text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 px-3.5 py-2 rounded-lg">
                  {leaveType === 'HALF_DAY'
                    ? `Total Duration: ${requestedDays} ${requestedDays === 1 ? 'day' : 'days'} (${requestedDays * 0.5} day salary deduction)`
                    : leaveType === 'WFH'
                      ? `Total Duration: ${requestedDays} ${requestedDays === 1 ? 'day' : 'days'} (0 salary deduction)`
                      : `Total Duration: ${requestedDays} ${requestedDays === 1 ? 'day' : 'days'} (${requestedDays} day salary deduction)`}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Reason
                </label>
                <textarea
                  rows={2}
                  required
                  minLength={3}
                  disabled={isNonWorkingSelection}
                  placeholder={
                    isNonWorkingSelection
                      ? 'No reason needed for holidays or weekly offs'
                      : 'Provide reason for leave...'
                  }
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  After you submit, your Team Lead approves first and then HR. You get a notification at each step.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 [&>button]:flex-1 sm:[&>button]:flex-none">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || isNonWorkingSelection}
                  className="px-4 py-2 rounded-lg bg-[#072b53] hover:bg-[#051e3b] text-white shadow-xs text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  {submitting ? 'Submitting...' : 'Submit Request'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Day Leave Details Modal (TL / HR / Super Admin) */}
      {dayModalData && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div className="bg-white dark:bg-[#0f172a] rounded-t-xl sm:rounded-lg border border-slate-200/80 dark:border-slate-800 shadow-xl w-full max-w-lg max-h-[85dvh] sm:max-h-none flex flex-col overflow-hidden">
            <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Employees on Leave &mdash; {formatDate(dayModalData.dateStr)}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Total: {dayModalData.leaves.length}{' '}
                  {dayModalData.leaves.length === 1 ? 'employee' : 'employees'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDayModalData(null)}
                aria-label="Close"
                className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 sm:p-5 flex-1 min-h-0 sm:flex-none sm:max-h-[60vh] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
              {dayModalData.leaves.map((l) => (
                <div key={l.id} className="py-3 first:pt-0 last:pb-0 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        {l.user.name}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                        {l.user.employeeId}
                      </span>
                      {l.user.team?.name && (
                        <span className="text-[10px] text-slate-500">
                          &bull; {l.user.team.name}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border ${LEAVE_TYPE_META[l.leaveType].bg} ${LEAVE_TYPE_META[l.leaveType].accent}`}
                      >
                        {LEAVE_TYPE_META[l.leaveType].label}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${statusBadge(l.status)}`}
                      >
                        {l.status}
                      </span>
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300 break-words">
                    {formatDate(l.startDate)} &ndash; {formatDate(l.endDate)} ({l.totalDays}d)
                    {l.reason ? ` • ${l.reason}` : ''}
                  </div>
                </div>
              ))}
            </div>
            <div className="px-4 sm:px-6 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-3 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setDayModalData(null)}
                className="w-full sm:w-auto px-4 py-2 sm:py-1.5 rounded-lg bg-[#072b53] hover:bg-[#0a3869] text-white text-xs font-semibold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {openReq && (
        <LeaveRequestDetailPanel
          req={openReq}
          typeLabel={
            openReq.totalDays <= 0 && openReq.leaveType === 'LOP'
              ? 'No LOP (Holiday / Off)'
              : LEAVE_TYPE_META[openReq.leaveType].label
          }
          typeClasses={
            openReq.totalDays <= 0 && openReq.leaveType === 'LOP'
              ? 'bg-sky-50 border-sky-200 text-sky-700'
              : `${LEAVE_TYPE_META[openReq.leaveType].bg} ${LEAVE_TYPE_META[openReq.leaveType].accent}`
          }
          statusClasses={statusBadge(openReq.status)}
          photos={[idPhotos.get(openReq.userId), bioPhotos.get(openReq.userId)]}
          actions={actionsFor(openReq)}
          busy={actionBusyId === openReq.id}
          // Close first so the confirm dialog is not hidden behind the panel.
          onDecision={(stage, decision) => {
            setOpenId(null);
            handleStageDecision(openReq, stage, decision);
          }}
          onCancel={() => {
            setOpenId(null);
            handleCancel(openReq.id);
          }}
          onClose={closePanel}
        />
      )}

      <ConfirmDialog
        isOpen={Boolean(decisionDialog)}
        title={
          decisionDialog
            ? `${decisionDialog.stage === 'TEAM_LEAD' ? 'Team Lead' : 'HR'} Leave ${decisionDialog.decision === 'APPROVED' ? 'Approval' : 'Rejection'}`
            : ''
        }
        message={
          decisionDialog
            ? `${decisionDialog.decision === 'APPROVED' ? 'Approve' : 'Reject'} ${decisionDialog.req.user.name}'s ${decisionDialog.req.leaveType} leave request?`
            : ''
        }
        confirmLabel={decisionDialog?.decision === 'APPROVED' ? 'Approve' : 'Reject'}
        tone={decisionDialog?.decision === 'APPROVED' ? 'success' : 'danger'}
        withInput={true}
        inputLabel="Remarks (Optional)"
        inputPlaceholder="Add approval or rejection remarks..."
        onConfirm={confirmStageDecision}
        onCancel={() => setDecisionDialog(null)}
      />

      <ConfirmDialog
        isOpen={Boolean(cancelTargetId)}
        title="Cancel Leave Request"
        message="Cancel this leave request? If it was already approved, the leave is removed and the days are no longer deducted."
        confirmLabel="Cancel Request"
        tone="danger"
        onConfirm={confirmCancel}
        onCancel={() => setCancelTargetId(null)}
      />

      {holidayModalDate && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setHolidayModalDate(null)}
        >
          <div
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-t-xl sm:rounded-lg bg-white dark:bg-slate-900 border border-purple-200 dark:border-purple-800 shadow-2xl p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Mark Company Holiday
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Start Date
                </label>
                <input
                  type="date"
                  value={holidayModalDate}
                  onChange={(e) => {
                    setHolidayModalDate(e.target.value);
                    if (holidayEndDate < e.target.value) setHolidayEndDate(e.target.value);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  End Date
                </label>
                <input
                  type="date"
                  min={holidayModalDate}
                  value={holidayEndDate || holidayModalDate}
                  onChange={(e) => setHolidayEndDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Holiday Name
              </label>
              <input
                type="text"
                value={holidayTitle}
                onChange={(e) => setHolidayTitle(e.target.value)}
                placeholder="e.g. Diwali, Republic Day"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                autoFocus
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 [&>button]:flex-1 sm:[&>button]:flex-none">
              <button
                type="button"
                onClick={() => {
                  setHolidayModalDate(null);
                  setHolidayTitle('');
                }}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={holidayBusy || !holidayTitle.trim()}
                onClick={async () => {
                  try {
                    setHolidayBusy(true);
                    const endDateVal = holidayEndDate || holidayModalDate;
                    await leaveApi.createHoliday({
                      date: holidayModalDate,
                      endDate: endDateVal !== holidayModalDate ? endDateVal : undefined,
                      title: holidayTitle.trim(),
                    });
                    setHolidayModalDate(null);
                    setHolidayEndDate('');
                    setHolidayTitle('');
                    await loadHolidays();
                    notifySuccess(
                      endDateVal !== holidayModalDate
                        ? 'Multi-day company holiday marked on calendar.'
                        : 'Company holiday marked on calendar.',
                    );
                  } catch {
                    notifyError('Failed to mark holiday.');
                  } finally {
                    setHolidayBusy(false);
                  }
                }}
                className="px-4 py-2 rounded-lg bg-purple-700 hover:bg-purple-800 disabled:opacity-50 text-white text-xs font-semibold"
              >
                {holidayBusy ? 'Saving...' : 'Mark Holiday'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(confirmDeleteHoliday)}
        title="Remove Company Holiday"
        message={
          confirmDeleteHoliday
            ? `Are you sure you want to remove "${confirmDeleteHoliday.title}" (${String(confirmDeleteHoliday.date).slice(0, 10)})?`
            : 'Are you sure you want to remove this holiday?'
        }
        confirmLabel="Yes, Remove"
        tone="danger"
        onConfirm={async () => {
          if (!confirmDeleteHoliday) return;
          const target = confirmDeleteHoliday;
          setConfirmDeleteHoliday(null);
          try {
            await leaveApi.deleteHoliday(target.id);
            await loadHolidays();
            notifySuccess('Holiday removed.');
          } catch {
            notifyError('Failed to remove holiday.');
          }
        }}
        onCancel={() => setConfirmDeleteHoliday(null)}
      />

      {dayInfoModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setDayInfoModal(null)}
        >
          <div
            className="w-full sm:max-w-sm rounded-t-xl sm:rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-6 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {dayInfoModal.title}
            </h3>
            <p className="text-xs font-mono text-slate-500">{dayInfoModal.dateStr}</p>
            <p className="text-sm font-semibold text-purple-800 dark:text-purple-300">
              {dayInfoModal.subtitle}
            </p>
            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setDayInfoModal(null)}
                className="w-full sm:w-auto px-4 py-2 rounded-lg bg-[#072b53] text-white text-xs font-semibold"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
