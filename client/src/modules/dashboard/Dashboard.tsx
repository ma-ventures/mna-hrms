import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Users,
  Clock,
  CalendarDays,
  AlertCircle,
  CheckCircle2,
  Calendar,
  ArrowRight,
  ShieldCheck,
  QrCode,
  FileText,
  Package,
  UserPlus,
  Briefcase,
  IndianRupee,
  Sparkles,
} from 'lucide-react';
import { useAuth, ROLES } from '../auth';
import { employeesApi } from '../employees/employees.api';
import type { EmployeeRecord } from '../employees/types';
import { leaveApi } from '../leave/leave.api';
import type { LeaveRequest } from '../leave/types';
import { assetsApi } from '../assets/assets.api';
import type { AssetAssignment } from '../assets/types';
import { lettersApi } from '../letters/letters.api';
import type { OfficialLetter } from '../letters/types';
import { attendanceApi } from '../attendance/attendance.api';
import type { AttendanceMasterRecord } from '../attendance/types';
import { istToday } from '../attendance/components/DailyPresenceBoard';
import { TodayPunchesCard } from './components/TodayPunchesCard';
import { TodoCard } from './components/TodoCard';
import { recruitmentApi } from '../recruitment/recruitment.api';
import type { Candidate } from '../recruitment/types';
import type { LeaveBalance } from '../leave/types';
import {
  ATTENDANCE,
  AssetsDonutCard,
  AttendanceTodayCard,
  AttendanceTrendCard,
  BarCard,
  MyMonthCard,
  MyWeekHoursCard,
  TeamLeaveAheadCard,
  TeamWeekCard,
  addDays,
  classifyDay,
  headcountByDepartment,
  kycRows,
  lateByDepartment,
  leaveBalanceRows,
  leaveByType,
  recruitmentFunnel,
  type AttendanceKind,
} from './components/DashboardCharts';

export function Dashboard() {
  const { user, employeeMode, hasPermission } = useAuth();
  const navigate = useNavigate();
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [holidays, setHolidays] = useState<Array<{ id: string; date: string; title: string }>>([]);
  const [assets, setAssets] = useState<AssetAssignment[]>([]);
  const [letters, setLetters] = useState<OfficialLetter[]>([]);
  const [myAttendance, setMyAttendance] = useState<AttendanceMasterRecord[]>([]);
  const [approvalTab, setApprovalTab] = useState<'TODO' | 'LEAVES' | 'INTERNS' | 'LETTERS'>('TODO');
  const [todoCount, setTodoCount] = useState(0);
  // Chart data: today's attendance, a range for trends, candidates, my leave balances.
  const [todayRows, setTodayRows] = useState<AttendanceMasterRecord[] | null>(null);
  const [rangeRows, setRangeRows] = useState<AttendanceMasterRecord[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [balances, setBalances] = useState<LeaveBalance[]>([]);

  useEffect(() => {
    if (!user) return;
    const isPersonal = user.role === 'EMPLOYEE' || employeeMode;

    leaveApi.getHolidays().then((h) => setHolidays(h || [])).catch(() => {});
    // In the personal (employee) view only my own records count. An HR Admin or
    // Team Lead using Employee View still receives everyone's rows from the server.
    leaveApi
      .getRequests()
      .then((l) => setLeaves((l || []).filter((x) => !isPersonal || x.userId === user.id)))
      .catch(() => {});

    if (isPersonal) {
      const now = new Date();
      const monthStartStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
      const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
      const monthEndStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
      // The API scopes by the real role, so an HR user in Employee View gets
      // everyone's rows; keep only the signed-in user's own.
      attendanceApi
        .getMaster({
          // This month for the calendar, and at least the last 7 days for "my hours".
          startDate: [monthStartStr, addDays(istToday(), -6)].sort()[0],
          endDate: monthEndStr,
          mine: true,
        })
        .then((rows) => setMyAttendance((rows || []).filter((r) => r.userId === user.id)))
        .catch(() => {});
      assetsApi.getMyAssets().then((a) => setAssets(a || [])).catch(() => {});
      leaveApi
        .getMyBalances(now.getFullYear())
        .then((b) => setBalances(b || []))
        .catch(() => {});
      lettersApi
        .getLetters()
        .then((lt) => {
          const email = (user.email || '').toLowerCase();
          const empCode = user.employeeId || '';
          setLetters(
            (lt || []).filter(
              (l) =>
                (email && l.recipientEmail?.toLowerCase() === email) ||
                (empCode && l.employeeCode === empCode),
            ),
          );
        })
        .catch(() => {});
      return;
    }

    employeesApi.getAll().then((e) => setEmployees(e || [])).catch(() => {});
    const today = istToday();
    attendanceApi
      .getMaster({ startDate: today, endDate: today })
      .then((rows) => setTodayRows(rows || []))
      .catch(() => setTodayRows([]));
    // Trends: 30 days for Super Admin / HR Admin (covering this whole month too),
    // 7 days for a Team Lead.
    const trendDays = user.role === 'TEAM_LEADER' ? 7 : user.role === 'SUPER_ADMIN' || user.role === 'HR_ADMIN' ? 30 : 0;
    if (trendDays) {
      const monthStart = `${today.slice(0, 7)}-01`;
      attendanceApi
        .getMaster({ startDate: [monthStart, addDays(today, -(trendDays - 1))].sort()[0], endDate: today })
        .then((rows) => setRangeRows(rows || []))
        .catch(() => {});
    }
    if (
      (user.role === 'HR_ADMIN' || user.role === 'HR_COORDINATOR') &&
      (hasPermission('recruitment:manage_all') || hasPermission('recruitment:question_bank_manage'))
    ) {
      recruitmentApi
        .getCandidates()
        .then((c) => setCandidates(c || []))
        .catch(() => {});
    }
    if (user.role === 'TEAM_LEADER') {
      assetsApi.getTeamAssets().then((a) => setAssets(a || [])).catch(() => {});
    } else {
      assetsApi.list().then((a) => setAssets(a || [])).catch(() => {});
      // HR dashboard: every issued letter counts towards "Pending Letters Dispatch".
      lettersApi
        .getLetters()
        .then((lt) => setLetters(lt || []))
        .catch(() => {});
    }
  }, [user, employeeMode, hasPermission]);

  const activeScope = useMemo(() => {
    if (!user) return 'EMPLOYEE' as const;
    if (employeeMode || user.role === 'EMPLOYEE') return 'EMPLOYEE' as const;
    return user.role;
  }, [user, employeeMode]);

  const activeEmployees = useMemo(
    () => employees.filter((e) => !e.user?.isArchived),
    [employees],
  );
  const salesCount = useMemo(
    () =>
      activeEmployees.filter((e) =>
        (e.department?.name || '').toLowerCase().includes('sales'),
      ).length,
    [activeEmployees],
  );
  const digitalCount = useMemo(
    () =>
      activeEmployees.filter((e) =>
        (e.department?.name || '').toLowerCase().includes('digital'),
      ).length,
    [activeEmployees],
  );
  const monthlyPayroll = useMemo(
    () => activeEmployees.reduce((sum, e) => sum + Number(e.salary || 0), 0),
    [activeEmployees],
  );
  // Every active employee whose KYC isn't verified yet, including those who
  // haven't uploaded anything; the subset with uploads waiting for review is
  // shown separately.
  const pendingKycCount = useMemo(
    () => activeEmployees.filter((e) => !e.kycVerified).length,
    [activeEmployees],
  );
  const kycAwaitingReviewCount = useMemo(
    () =>
      activeEmployees.filter(
        (e) => !e.kycVerified && (e.documents || []).some((d) => !d.isVerified),
      ).length,
    [activeEmployees],
  );
  const unassignedAssetsCount = useMemo(
    () => assets.filter((a) => a.status === 'AVAILABLE').length,
    [assets],
  );
  const pendingLeaves = useMemo(
    () => leaves.filter((l) => l.status === 'PENDING'),
    [leaves],
  );
  const pendingLettersCount = useMemo(
    () => letters.filter((l) => !l.emailSentAt && l.status !== 'REVOKED').length,
    [letters],
  );
  // HR's "Your to-do" lives in the approval queue as its first tab (Super Admin has no to-do).
  const hasTodoTab = activeScope === 'HR_ADMIN' || activeScope === 'HR_COORDINATOR';
  const queueTab = approvalTab === 'TODO' && !hasTodoTab ? 'LEAVES' : approvalTab;
  const upcomingHolidays = useMemo(() => {
    const todayStr = istToday();
    const future = holidays
      .filter((h) => String(h.date).slice(0, 10) >= todayStr)
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));

    const grouped: Array<{ id: string; title: string; startDate: string; endDate: string }> = [];
    for (const h of future) {
      const d = String(h.date).slice(0, 10);
      const last = grouped[grouped.length - 1];
      if (last && last.title.toLowerCase() === h.title.toLowerCase()) {
        const prevEnd = new Date(`${last.endDate}T00:00:00Z`);
        prevEnd.setUTCDate(prevEnd.getUTCDate() + 1);
        if (prevEnd.toISOString().slice(0, 10) === d) {
          last.endDate = d;
          continue;
        }
      }
      grouped.push({ id: h.id, title: h.title, startDate: d, endDate: d });
    }
    return grouped.slice(0, 10);
  }, [holidays]);
  const internsList = useMemo(
    () =>
      activeEmployees.filter(
        (e) =>
          (e as { employmentType?: string }).employmentType === 'INTERN' ||
          (e.jobTitle || '').toLowerCase().includes('intern'),
      ),
    [activeEmployees],
  );

  if (!user) return null;
  const roleConfig = ROLES[user.role];

  const kpiCards = (() => {
    if (activeScope === 'SUPER_ADMIN') {
      return [
        {
          title: 'Active Headcount',
          value: String(activeEmployees.length),
          sub: `Sales: ${salesCount} · Digital: ${digitalCount}`,
          icon: Users,
          accent: 'text-blue-600 bg-blue-50 dark:bg-blue-950/40',
        },
        {
          title: 'Monthly Payroll Liability',
          value: `₹${monthlyPayroll.toLocaleString('en-IN')}`,
          sub: 'Active gross compensation',
          icon: IndianRupee,
          accent: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40',
        },
        {
          title: 'Open Actions',
          value: String(pendingLeaves.length + pendingKycCount + unassignedAssetsCount),
          sub: `Leaves: ${pendingLeaves.length} · KYC: ${pendingKycCount} · Assets: ${unassignedAssetsCount}`,
          icon: AlertCircle,
          accent: 'text-amber-600 bg-amber-50 dark:bg-amber-950/40',
        },
        {
          title: 'Upcoming Holidays',
          value: String(upcomingHolidays.length),
          sub: upcomingHolidays[0]
            ? `Next: ${upcomingHolidays[0].title} (${upcomingHolidays[0].startDate.split('-').reverse().join('-')}${
                upcomingHolidays[0].endDate !== upcomingHolidays[0].startDate
                  ? ` to ${upcomingHolidays[0].endDate.split('-').reverse().join('-')}`
                  : ''
              })`
            : 'No upcoming holidays',
          icon: CalendarDays,
          accent: 'text-purple-600 bg-purple-50 dark:bg-purple-950/40',
        },
      ];
    }

    if (activeScope === 'HR_ADMIN') {
      return [
        {
          title: 'Pending Leave Approvals',
          value: String(pendingLeaves.length),
          sub: 'Awaiting HR decision',
          icon: CalendarDays,
          accent: 'text-amber-600 bg-amber-50 dark:bg-amber-950/40',
        },
        {
          title: 'Pending KYC Docs',
          value: String(pendingKycCount),
          sub: `Not KYC-verified · ${kycAwaitingReviewCount} with docs to review`,
          icon: ShieldCheck,
          accent: 'text-blue-600 bg-blue-50 dark:bg-blue-950/40',
        },
        {
          title: 'Pending Letters Dispatch',
          value: String(pendingLettersCount),
          sub: 'Issued, not yet emailed',
          icon: FileText,
          accent: 'text-purple-600 bg-purple-50 dark:bg-purple-950/40',
        },
        {
          title: 'Active Interns',
          value: String(internsList.length),
          sub: 'Track PPO & completion',
          icon: Sparkles,
          accent: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40',
        },
      ];
    }

    if (activeScope === 'HR_COORDINATOR') {
      const recentJoiners = activeEmployees.filter((e) => {
        if (!e.hireDate) return false;
        const diff = Date.now() - new Date(e.hireDate).getTime();
        return diff <= 14 * 24 * 60 * 60 * 1000;
      }).length;
      return [
        {
          title: 'New Joiners (14d)',
          value: String(recentJoiners),
          sub: 'Recent onboarding cohort',
          icon: UserPlus,
          accent: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40',
        },
        {
          title: 'Pending KYC',
          value: String(pendingKycCount),
          sub: `${kycAwaitingReviewCount} with documents awaiting review`,
          icon: ShieldCheck,
          accent: 'text-blue-600 bg-blue-50 dark:bg-blue-950/40',
        },
        {
          title: 'Available Assets',
          value: String(unassignedAssetsCount),
          sub: 'Ready for assignment',
          icon: Package,
          accent: 'text-amber-600 bg-amber-50 dark:bg-amber-950/40',
        },
        {
          title: 'Letter Dispatch Queue',
          value: String(pendingLettersCount),
          sub: 'Letters awaiting email',
          icon: FileText,
          accent: 'text-purple-600 bg-purple-50 dark:bg-purple-950/40',
        },
      ];
    }

    if (activeScope === 'TEAM_LEADER') {
      const todayStr = istToday();
      const onLeaveToday = leaves.filter(
        (l) =>
          l.status === 'APPROVED' &&
          String(l.startDate).slice(0, 10) <= todayStr &&
          String(l.endDate).slice(0, 10) >= todayStr,
      ).length;
      return [
        {
          title: 'Team Strength',
          value: String(activeEmployees.length),
          sub: 'Active team members',
          icon: Users,
          accent: 'text-blue-600 bg-blue-50 dark:bg-blue-950/40',
        },
        {
          title: 'On Leave Today',
          value: String(onLeaveToday),
          sub: 'Approved leave today',
          icon: CalendarDays,
          accent: 'text-amber-600 bg-amber-50 dark:bg-amber-950/40',
        },
        {
          title: 'Pending Team Leaves',
          value: String(pendingLeaves.length),
          sub: 'Awaiting your approval',
          icon: AlertCircle,
          accent: 'text-rose-600 bg-rose-50 dark:bg-rose-950/40',
        },
        {
          title: 'Team Assigned Assets',
          value: String(assets.length),
          sub: 'Hardware & SIMs with team',
          icon: Package,
          accent: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40',
        },
      ];
    }

    // EMPLOYEE (Personal Scope)
    const myApprovedLeaves = leaves.filter((l) => l.status === 'APPROVED').length;
    return [
      {
        title: 'Work Schedule',
        value: '9h / Day',
        sub: 'Flexible completion rule',
        icon: Clock,
        accent: 'text-blue-600 bg-blue-50 dark:bg-blue-950/40',
      },
      {
        title: 'Approved Leaves',
        value: String(myApprovedLeaves),
        sub: `${pendingLeaves.length} pending request(s)`,
        icon: CalendarDays,
        accent: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40',
      },
      {
        title: 'Assigned Assets',
        value: String(assets.length),
        sub: 'Company hardware & SIMs',
        icon: Package,
        accent: 'text-amber-600 bg-amber-50 dark:bg-amber-950/40',
      },
      {
        title: 'Next Holiday',
        value: upcomingHolidays[0] ? upcomingHolidays[0].title : 'None',
        sub: upcomingHolidays[0]
          ? upcomingHolidays[0].endDate !== upcomingHolidays[0].startDate
            ? `${upcomingHolidays[0].startDate.split('-').reverse().join('-')} to ${upcomingHolidays[0].endDate.split('-').reverse().join('-')}`
            : upcomingHolidays[0].startDate.split('-').reverse().join('-')
          : 'No upcoming holidays',
        icon: Calendar,
        accent: 'text-purple-600 bg-purple-50 dark:bg-purple-950/40',
      },
    ];
  })();

  const quickActions = (() => {
    if (activeScope === 'SUPER_ADMIN') {
      return [
        { label: 'Add Employee', path: '/employees', icon: UserPlus },
        { label: 'Payroll Engine', path: '/payroll', icon: IndianRupee },
        { label: 'Announce Holiday', path: '/leave?tab=calendar', icon: CalendarDays },
      ];
    }
    if (activeScope === 'HR_ADMIN') {
      return [
        { label: 'Release Letter', path: '/letters', icon: FileText },
        { label: 'Run Payroll Draft', path: '/payroll', icon: IndianRupee },
        { label: 'Mark Holiday', path: '/leave?tab=calendar', icon: CalendarDays },
      ];
    }
    if (activeScope === 'HR_COORDINATOR') {
      return [
        { label: 'Assign Asset', path: '/assets', icon: Package },
        { label: 'Verify KYC', path: '/employees', icon: ShieldCheck },
        { label: 'Add Candidate', path: '/recruitment', icon: Briefcase },
      ];
    }
    if (activeScope === 'TEAM_LEADER') {
      return [
        { label: 'Approve Leaves', path: '/leave', icon: CheckCircle2 },
        { label: 'View Team Attendance', path: '/attendance', icon: Clock },
        { label: 'Team Assets', path: '/assets', icon: Package },
      ];
    }
    return [
      { label: 'Apply Leave', path: '/leave?tab=calendar', icon: CalendarDays },
      { label: 'My Attendance', path: '/attendance', icon: Clock },
      { label: 'Show Digital QR ID', path: '/my-id-card', icon: QrCode },
    ];
  })();

  // Where each number card leads when clicked.
  const kpiPaths: Record<string, string> = {
    'Active Headcount': '/employees',
    'Monthly Payroll Liability': '/payroll',
    'Open Actions': '/leave?status=PENDING',
    'Upcoming Holidays': '/leave?tab=calendar',
    'Pending Leave Approvals': '/leave?status=PENDING',
    'Pending KYC Docs': '/employees',
    'Pending Letters Dispatch': '/letters',
    'Active Interns': '/employees',
    'New Joiners (14d)': '/employees',
    'Pending KYC': '/employees',
    'Available Assets': '/assets',
    'Letter Dispatch Queue': '/letters',
    'Team Strength': '/attendance',
    'On Leave Today': '/leave',
    'Pending Team Leaves': '/leave?status=PENDING',
    'Team Assigned Assets': '/assets',
    'Work Schedule': '/attendance',
    'Approved Leaves': '/leave',
    'Assigned Assets': '/assets',
    'Next Holiday': '/leave?tab=calendar',
  };

  const todayStr = istToday();
  const pendingLetters = letters.filter((l) => !l.emailSentAt && l.status !== 'REVOKED');
  const fmtDate = (d: string) => d.split('-').reverse().join('-');

  const cardCls =
    'rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs flex flex-col gap-3 min-h-0';
  const cardTitleCls = 'text-sm font-bold text-slate-900 dark:text-white';
  const linkCls =
    'text-xs font-semibold text-[#072b53] dark:text-amber-400 inline-flex items-center gap-1 hover:underline cursor-pointer shrink-0';
  const emptyCls = 'text-xs text-slate-500 py-6 text-center w-full';

  const holidaysCard = (
    <div className={`${cardCls} flex-1`}>
      <div className="flex items-center justify-between gap-2">
        <h2 className={cardTitleCls}>Company Holidays</h2>
        <button type="button" onClick={() => navigate('/leave?tab=calendar')} className={linkCls}>
          Calendar <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
      {upcomingHolidays.length === 0 ? (
        <p className={emptyCls}>No upcoming holidays announced.</p>
      ) : (
        <div className="fit-list gap-2">
          {upcomingHolidays.map((h) => (
            <div
              key={h.id}
              className="p-3 rounded-lg bg-purple-50/70 dark:bg-purple-950/30 border border-purple-200/70 dark:border-purple-900/50 flex items-center justify-between gap-2"
            >
              <span className="text-xs font-semibold text-purple-950 dark:text-purple-200 truncate">{h.title}</span>
              <span className="text-[11px] font-mono font-bold text-purple-700 dark:text-purple-400 shrink-0">
                {h.endDate !== h.startDate ? `${fmtDate(h.startDate)} – ${fmtDate(h.endDate)}` : fmtDate(h.startDate)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const mainCard = (() => {
    if (activeScope === 'EMPLOYEE') {
      return (
        <div className={`${cardCls} flex-1`}>
          <div className="flex items-center justify-between gap-2">
            <h2 className={cardTitleCls}>Recent Official Letters &amp; Documents</h2>
            <button type="button" onClick={() => navigate('/official-letters')} className={linkCls}>
              View All <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {letters.length === 0 ? (
            <p className={emptyCls}>No official letters issued yet.</p>
          ) : (
            <div className="fit-list divide-y divide-slate-100 dark:divide-slate-800">
              {letters.slice(0, 15).map((l) => (
                <div key={l.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-white truncate">
                      {l.letterType.replace(/_/g, ' ')}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono truncate">{l.refNumber}</div>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                    {l.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }

    if (activeScope === 'TEAM_LEADER') {
      // Status from today's punches and approved leave; people needing a look first.
      const byUser = new Map((todayRows ?? []).map((r) => [r.userId, r]));
      const order: AttendanceKind[] = ['LATE', 'NOTIN', 'LEAVE', 'WFH', 'ONTIME'];
      const roster = activeEmployees
        .map((emp) => {
          const rec = byUser.get(emp.userId);
          return { emp, rec, kind: classifyDay(emp.userId, rec, leaves, todayStr) };
        })
        .sort(
          (a, b) =>
            order.indexOf(a.kind) - order.indexOf(b.kind) ||
            (a.emp.user?.name || '').localeCompare(b.emp.user?.name || ''),
        );
      return (
        <div className={`${cardCls} flex-1 min-h-[240px] xl:min-h-0`}>
          <div className="flex items-center justify-between gap-2">
            <h2 className={cardTitleCls}>Team Roster ({activeEmployees.length})</h2>
            <button type="button" onClick={() => navigate('/attendance')} className={linkCls}>
              Team Attendance <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {roster.length === 0 ? (
            <p className={emptyCls}>No team members to show.</p>
          ) : (
            <div className="fit-list divide-y divide-slate-100 dark:divide-slate-800">
              {roster.slice(0, 40).map(({ emp, rec, kind }) => (
                <div key={emp.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-white truncate">{emp.user?.name}</div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {emp.user?.employeeId} · {emp.jobTitle || 'Team Member'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {rec?.firstPunchIn && (
                      <span className="text-[11px] font-mono text-slate-500">
                        {new Date(rec.firstPunchIn).toLocaleTimeString('en-IN', {
                          timeZone: 'Asia/Kolkata',
                          hour: '2-digit',
                          minute: '2-digit',
                          hour12: true,
                        })}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                      <span className="w-2 h-2 rounded-full" style={{ background: ATTENDANCE[kind].color }} />
                      {ATTENDANCE[kind].label}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }

    // HR roles and Super Admin: approval queue with tabs.
    const tabs = hasTodoTab
      ? (['TODO', 'LEAVES', 'INTERNS', 'LETTERS'] as const)
      : (['LEAVES', 'INTERNS', 'LETTERS'] as const);
    return (
      <div className={`${cardCls} flex-1`}>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className={cardTitleCls}>Approval Queue</h2>
          <div className="flex items-center gap-1.5 flex-wrap">
            {tabs.map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setApprovalTab(tab)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                  queueTab === tab
                    ? 'bg-[#072b53] text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {tab === 'TODO'
                  ? `Your to-do (${todoCount})`
                  : tab === 'LEAVES'
                    ? `Leaves (${pendingLeaves.length})`
                    : tab === 'INTERNS'
                      ? `Interns (${internsList.length})`
                      : `Letters (${pendingLettersCount})`}
              </button>
            ))}
          </div>
        </div>

        {/* Mounted even when another tab is open, so the tab label keeps its count. */}
        {hasTodoTab && (
          <div className={queueTab === 'TODO' ? 'min-h-0 overflow-hidden' : 'hidden'}>
            <TodoCard
              embedded
              scope="HR"
              userId={user.id}
              leaves={leaves}
              onCount={setTodoCount}
              kycToReview={
                hasPermission('employees:manage_all') || hasPermission('documents:vault_all')
                  ? kycAwaitingReviewCount
                  : undefined
              }
            />
          </div>
        )}

        {queueTab === 'LEAVES' &&
          (pendingLeaves.length === 0 ? (
            <p className={emptyCls}>No pending leave requests.</p>
          ) : (
            <div className="fit-list divide-y divide-slate-100 dark:divide-slate-800">
              {pendingLeaves.slice(0, 20).map((lv) => (
                <div key={lv.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-white truncate">
                      {lv.user?.name || 'Employee'}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {String(lv.startDate).slice(0, 10)} to {String(lv.endDate).slice(0, 10)} · {lv.leaveType}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('/leave?tab=calendar')}
                    className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-semibold shrink-0 cursor-pointer"
                  >
                    Review
                  </button>
                </div>
              ))}
            </div>
          ))}

        {queueTab === 'INTERNS' &&
          (internsList.length === 0 ? (
            <p className={emptyCls}>No active interns.</p>
          ) : (
            <div className="fit-list divide-y divide-slate-100 dark:divide-slate-800">
              {internsList.slice(0, 20).map((intern) => (
                <div key={intern.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-white truncate">{intern.user?.name}</div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {intern.user?.employeeId} · {intern.department?.name || '—'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate(`/employees/${intern.id}`)}
                    className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold shrink-0 cursor-pointer"
                  >
                    Manage PPO
                  </button>
                </div>
              ))}
            </div>
          ))}

        {queueTab === 'LETTERS' &&
          (pendingLetters.length === 0 ? (
            <p className={emptyCls}>All issued letters have been dispatched.</p>
          ) : (
            <div className="fit-list divide-y divide-slate-100 dark:divide-slate-800">
              {pendingLetters.slice(0, 20).map((l) => (
                <div key={l.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-white truncate">{l.recipientName}</div>
                    <div className="text-[11px] text-slate-500 font-mono truncate">
                      {l.refNumber} · {l.letterType.replace(/_/g, ' ')}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('/letters')}
                    className="px-2.5 py-1 rounded-lg bg-purple-50 text-purple-800 border border-purple-200 text-[11px] font-semibold shrink-0 cursor-pointer"
                  >
                    Dispatch
                  </button>
                </div>
              ))}
            </div>
          ))}
      </div>
    );
  })();

  const punchesCard = (
    <TodayPunchesCard
      personal={activeScope === 'EMPLOYEE'}
      userId={user.id}
      showSyncStatus={activeScope === 'SUPER_ADMIN' || activeScope === 'HR_ADMIN' || activeScope === 'HR_COORDINATOR'}
    />
  );

  const monthPrefix = todayStr.slice(0, 7);
  const peopleIds = activeEmployees.map((e) => e.userId);
  const openLink = (label: string, path: string) => (
    <button type="button" onClick={() => navigate(path)} className={linkCls}>
      {label} <ArrowRight className="w-3.5 h-3.5" />
    </button>
  );
  const todayDonut = (
    <AttendanceTodayCard
      title={activeScope === 'TEAM_LEADER' ? 'My team today' : "Today's attendance"}
      userIds={peopleIds}
      todayRows={todayRows}
      leaves={leaves}
      today={todayStr}
      action={openLink('Open', '/attendance')}
    />
  );
  const trend = (
    <AttendanceTrendCard rows={rangeRows} headcount={peopleIds.length} today={todayStr} days={30} action={openLink('Open', '/attendance')} />
  );
  const funnel = (
    <BarCard
      title="Recruitment this month"
      subtitle="How far this month's walk-ins got"
      rows={recruitmentFunnel(candidates, monthPrefix)}
      action={openLink('Open', '/recruitment')}
    />
  );

  const widgetRows: ReactNode[][] = (() => {
    switch (activeScope) {
      case 'SUPER_ADMIN':
        return [
          [
            trend,
            todayDonut,
            <BarCard key="dept" title="Headcount by department" subtitle={`${activeEmployees.length} active people`} rows={headcountByDepartment(activeEmployees)} action={openLink('Open', '/employees')} />,
          ],
          [
            mainCard,
            punchesCard,
            <BarCard key="late" title="Late arrivals by department" subtitle="This month" rows={lateByDepartment(rangeRows, monthPrefix)} empty="No late arrivals this month." />,
          ],
        ];
      case 'HR_ADMIN':
        return [
          [trend, todayDonut, funnel],
          [
            mainCard,
            punchesCard,
            <BarCard key="leave" title="Leave this month" subtitle="Approved days by type" rows={leaveByType(leaves, monthPrefix)} empty="No approved leave this month." action={openLink('Open', '/leave')} />,
          ],
        ];
      case 'HR_COORDINATOR':
        return [
          [
            funnel,
            todayDonut,
            <BarCard key="kyc" title="KYC status" subtitle={`${activeEmployees.filter((e) => e.kycVerified).length} of ${activeEmployees.length} verified`} rows={kycRows(activeEmployees)} action={openLink('Open', '/employees')} />,
          ],
          [mainCard, punchesCard, <AssetsDonutCard key="assets" assets={assets} action={openLink('Open', '/assets')} />],
        ];
      case 'TEAM_LEADER':
        return [
          [
            <TeamWeekCard key="week" rows={rangeRows} userIds={peopleIds} leaves={leaves} today={todayStr} action={openLink('Open', '/attendance')} />,
            todayDonut,
            <TeamLeaveAheadCard key="ahead" leaves={leaves} today={todayStr} action={openLink('Open', '/leave')} />,
          ],
          [
            <>
              <TodoCard scope="TEAM_LEADER" userId={user.id} leaves={leaves} />
              {mainCard}
            </>,
            punchesCard,
            holidaysCard,
          ],
        ];
      default:
        return [
          [
            <MyMonthCard key="month" rows={myAttendance} leaves={leaves} holidays={holidays} today={todayStr} userId={user.id} action={openLink('Open', '/attendance')} />,
            <MyWeekHoursCard key="hours" rows={myAttendance} today={todayStr} userId={user.id} />,
            <BarCard key="bal" title="Leave balance" subtitle={`${new Date().getFullYear()} · days used of allowed`} rows={leaveBalanceRows(balances)} track empty="No leave balances set up for this year." action={openLink('Apply', '/leave?tab=calendar')} />,
          ],
          [mainCard, punchesCard, holidaysCard],
        ];
    }
  })();

  return (
    // On desktop the dashboard is exactly one screen tall: nothing scrolls,
    // lists show as many whole rows as fit and "View all" opens the rest.
    <div className="dashboard-fit flex flex-col gap-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
              Welcome back, {user.name}
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#072b53]/10 text-[#072b53] dark:bg-amber-500/20 dark:text-amber-300">
              {employeeMode ? 'Employee View' : roleConfig.title}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {activeScope === 'SUPER_ADMIN'
              ? 'Organization-wide headcount, payroll, and operational pulse.'
              : activeScope === 'HR_ADMIN'
                ? 'HR operations, approvals, letters, and compliance overview.'
                : activeScope === 'HR_COORDINATOR'
                  ? 'Onboarding, asset handovers, KYC verification, and recruitment execution.'
                  : activeScope === 'TEAM_LEADER'
                    ? 'Live team roster, leave approvals, and assigned assets.'
                    : 'Your personal work schedule, leave balance, holidays, and official documents.'}
            {upcomingHolidays[0] && (activeScope === 'SUPER_ADMIN' || activeScope === 'HR_ADMIN' || activeScope === 'HR_COORDINATOR') && (
              <span className="ml-2 inline-flex items-center gap-1 text-purple-700 dark:text-purple-300 font-semibold">
                <CalendarDays className="w-3 h-3" />
                Next holiday: {upcomingHolidays[0].title} · {fmtDate(upcomingHolidays[0].startDate)}
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {quickActions.map((act) => {
            const Icon = act.icon;
            return (
              <button
                key={act.label}
                type="button"
                onClick={() => navigate(act.path)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#072b53] hover:bg-[#0a3869] text-white text-xs font-semibold shadow-xs cursor-pointer transition-colors"
              >
                <Icon className="w-3.5 h-3.5 text-amber-400" />
                {act.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* KPI Grid: each card opens its page */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 shrink-0">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          const path = kpiPaths[card.title];
          return (
            <button
              key={card.title}
              type="button"
              onClick={path ? () => navigate(path) : undefined}
              className="group text-left rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 shadow-xs flex items-center gap-4 min-w-0 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:border-slate-300 dark:hover:border-slate-700 cursor-pointer"
            >
              <div className={`w-11 h-11 rounded-lg flex items-center justify-center shrink-0 ${card.accent}`}>
                <Icon className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-semibold text-slate-500 truncate">{card.title}</div>
                <div className="text-xl font-bold text-slate-900 dark:text-white tracking-tight truncate">
                  {card.value}
                </div>
                <div className="text-[11px] text-slate-500 truncate" title={card.sub}>
                  {card.sub}
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-300 dark:text-slate-600 shrink-0 transition-transform group-hover:translate-x-0.5 group-hover:text-slate-500" />
            </button>
          );
        })}
      </div>

      {/* Widgets: two rows of charts and lists that fill the rest of the screen */}
      <div className="dashboard-fit-row flex flex-col gap-4">
        {widgetRows.map((row, i) => (
          <div key={i} className="dashboard-fit-grid grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-6 flex flex-col gap-4 min-h-0">{row[0]}</div>
            <div className="xl:col-span-3 flex flex-col gap-4 min-h-0">{row[1]}</div>
            <div className="xl:col-span-3 flex flex-col gap-4 min-h-0">{row[2]}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
