import { useEffect, useMemo, useState } from 'react';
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
import { TodayPunchesCard } from './components/TodayPunchesCard';
import { TodoCard } from './components/TodoCard';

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
        .getMaster({ startDate: monthStartStr, endDate: monthEndStr, mine: true })
        .then((rows) => setMyAttendance((rows || []).filter((r) => r.userId === user.id)))
        .catch(() => {});
      assetsApi.getMyAssets().then((a) => setAssets(a || [])).catch(() => {});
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
  }, [user, employeeMode]);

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
    const todayStr = new Date().toISOString().slice(0, 10);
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
    return grouped.slice(0, 4);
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
      const todayStr = new Date().toISOString().slice(0, 10);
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

  return (
    <div className="p-6 lg:p-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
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
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#072b53] hover:bg-[#0a3869] text-white text-xs font-semibold shadow-xs cursor-pointer transition-colors"
              >
                <Icon className="w-3.5 h-3.5 text-amber-400" />
                {act.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Work waiting for the Team Lead, each with a button that opens it.
          HR sees the same list as the first tab of the Operations & Approval Queue. */}
      {activeScope === 'TEAM_LEADER' && <TodoCard scope="TEAM_LEADER" userId={user.id} leaves={leaves} />}

      {/* KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.title}
              className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs flex flex-col justify-between gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="text-xs font-semibold text-slate-500">{card.title}</div>
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${card.accent}`}>
                  <Icon className="w-4 h-4" />
                </div>
              </div>
              <div>
                <div className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
                  {card.value}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">{card.sub}</div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Role-Specific Widgets */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main Left Widget (2 cols) */}
        <div className="lg:col-span-2 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-4">
          {activeScope === 'EMPLOYEE' ? (
            <>
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Recent Official Letters &amp; Documents
                </h2>
                <button
                  type="button"
                  onClick={() => navigate('/official-letters')}
                  className="text-xs font-semibold text-[#072b53] dark:text-amber-400 inline-flex items-center gap-1 hover:underline"
                >
                  View All <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
              {letters.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">
                  No official letters issued yet.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {letters.slice(0, 5).map((l) => (
                    <div key={l.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {l.letterType.replace(/_/g, ' ')}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">{l.refNumber}</div>
                      </div>
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        {l.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : activeScope === 'TEAM_LEADER' ? (
            <>
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Team Roster ({activeEmployees.length})
                </h2>
                <button
                  type="button"
                  onClick={() => navigate('/attendance')}
                  className="text-xs font-semibold text-[#072b53] dark:text-amber-400 inline-flex items-center gap-1 hover:underline"
                >
                  Team Attendance <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {activeEmployees
                  .filter((emp) => {
                    const todayStr = new Date().toISOString().slice(0, 10);
                    return !leaves.some(
                      (l) =>
                        l.userId === emp.userId &&
                        l.status === 'APPROVED' &&
                        String(l.startDate).slice(0, 10) <= todayStr &&
                        String(l.endDate).slice(0, 10) >= todayStr,
                    );
                  })
                  .slice(0, 8)
                  .map((emp) => (
                    <div key={emp.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {emp.user?.name}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {emp.user?.employeeId} · {emp.jobTitle || 'Team Member'}
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        Present Today
                      </span>
                    </div>
                  ))}
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Operations &amp; Approval Queue
                </h2>
                <div className="flex items-center gap-1.5">
                  {(hasTodoTab ? (['TODO', 'LEAVES', 'INTERNS', 'LETTERS'] as const) : (['LEAVES', 'INTERNS', 'LETTERS'] as const)).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setApprovalTab(tab)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                        queueTab === tab
                          ? 'bg-[#072b53] text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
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
                <div className={queueTab === 'TODO' ? '' : 'hidden'}>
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

              {queueTab === 'LEAVES' && (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {pendingLeaves.length === 0 ? (
                    <p className="text-xs text-slate-500 py-6 text-center">
                      No pending leave requests.
                    </p>
                  ) : (
                    pendingLeaves.slice(0, 5).map((lv) => (
                      <div key={lv.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {lv.user?.name || 'Employee'}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {String(lv.startDate).slice(0, 10)} to {String(lv.endDate).slice(0, 10)} · {lv.leaveType}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => navigate('/leave?tab=calendar')}
                          className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-semibold"
                        >
                          Review
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}

              {queueTab === 'INTERNS' && (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {internsList.length === 0 ? (
                    <p className="text-xs text-slate-500 py-6 text-center">
                      No active interns.
                    </p>
                  ) : (
                    internsList.slice(0, 5).map((intern) => (
                      <div key={intern.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {intern.user?.name}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {intern.user?.employeeId} · {intern.department?.name || '—'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => navigate(`/employees/${intern.id}`)}
                          className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold"
                        >
                          Manage PPO
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}

              {queueTab === 'LETTERS' && (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {letters.filter((l) => !l.emailSentAt && l.status !== 'REVOKED').length === 0 ? (
                    <p className="text-xs text-slate-500 py-6 text-center">
                      All issued letters have been dispatched.
                    </p>
                  ) : (
                    letters
                      .filter((l) => !l.emailSentAt && l.status !== 'REVOKED')
                      .slice(0, 5)
                      .map((l) => (
                        <div key={l.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {l.recipientName}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono">
                              {l.refNumber} · {l.letterType.replace(/_/g, ' ')}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => navigate('/letters')}
                            className="px-2.5 py-1 rounded-lg bg-purple-50 text-purple-800 border border-purple-200 text-[11px] font-semibold"
                          >
                            Dispatch
                          </button>
                        </div>
                      ))
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Right Column: Company Holidays + Who's Out Today (Team Lead) */}
        <div className="space-y-6">
          <TodayPunchesCard
            personal={activeScope === 'EMPLOYEE'}
            userId={user.id}
            showSyncStatus={activeScope === 'SUPER_ADMIN' || activeScope === 'HR_ADMIN' || activeScope === 'HR_COORDINATOR'}
          />

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Company Holidays
            </h2>
            <button
              type="button"
              onClick={() => navigate('/leave?tab=calendar')}
              className="text-xs font-semibold text-purple-700 dark:text-purple-400 hover:underline"
            >
              Calendar
            </button>
          </div>
          {upcomingHolidays.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              No upcoming holidays announced.
            </p>
          ) : (
            <div className="space-y-2.5">
              {upcomingHolidays.map((h) => (
                <div
                  key={h.id}
                  className="p-3 rounded-xl bg-purple-50/70 dark:bg-purple-950/30 border border-purple-200/70 dark:border-purple-900/50 flex items-center justify-between gap-2"
                >
                  <span className="text-xs font-semibold text-purple-950 dark:text-purple-200 truncate">
                    {h.title}
                  </span>
                  <span className="text-[11px] font-mono font-bold text-purple-700 dark:text-purple-400 shrink-0">
                    {h.endDate !== h.startDate
                      ? `${h.startDate.split('-').reverse().join('-')} to ${h.endDate.split('-').reverse().join('-')}`
                      : h.startDate.split('-').reverse().join('-')}
                  </span>
                </div>
              ))}
            </div>
          )}
          </div>

          {activeScope === 'EMPLOYEE' && (() => {
            const presentCount = myAttendance.filter((r) => r.status === 'PRESENT').length;
            const now = new Date();
            const monthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
            const approvedThisMonth = leaves.filter(
              (l) =>
                l.userId === user.id &&
                l.status === 'APPROVED' &&
                (String(l.startDate).startsWith(monthPrefix) ||
                  String(l.endDate).startsWith(monthPrefix)),
            );
            const wfhCount = Math.max(
              myAttendance.filter((r) => r.status === 'WFH').length,
              approvedThisMonth
                .filter((l) => l.leaveType === 'WFH')
                .reduce((sum, l) => sum + Number(l.totalDays || 1), 0),
            );
            const halfDayCount = Math.max(
              myAttendance.filter((r) => r.status === 'HALF_DAY').length,
              approvedThisMonth
                .filter((l) => l.leaveType === 'HALF_DAY')
                .reduce((sum, l) => sum + Number(l.totalDays || 1), 0),
            );
            const approvedLopDaysThisMonth = approvedThisMonth
              .filter((l) => l.leaveType !== 'WFH' && l.leaveType !== 'HALF_DAY')
              .reduce((sum, l) => sum + Number(l.totalDays || 1), 0);
            // Approved leave only. A day with no punch is "Absent", shown on its own
            // tile, so it is not mistaken for a leave the employee applied for.
            const leaveCount = Math.max(
              myAttendance.filter((r) => r.status === 'LOP' || r.status === 'ON_LEAVE').length,
              approvedLopDaysThisMonth,
            );
            const absentCount = myAttendance.filter((r) => r.status === 'ABSENT').length;
            const monthLabel = new Date().toLocaleDateString('en-IN', {
              month: 'short',
              year: 'numeric',
            });
            return (
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Monthly Attendance
                  </h2>
                  <span className="text-[11px] font-semibold text-slate-500">{monthLabel}</span>
                </div>
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="p-3 rounded-xl bg-emerald-50/80 border border-emerald-200/70">
                    <div className="text-[11px] text-emerald-700 font-semibold">Present</div>
                    <div className="text-lg font-bold text-emerald-900">{presentCount} Days</div>
                  </div>
                  <div className="p-3 rounded-xl bg-sky-50/80 border border-sky-200/70">
                    <div className="text-[11px] text-sky-700 font-semibold">WFH</div>
                    <div className="text-lg font-bold text-sky-900">{wfhCount} Days</div>
                  </div>
                  <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200/70">
                    <div className="text-[11px] text-amber-700 font-semibold">Half Day</div>
                    <div className="text-lg font-bold text-amber-900">{halfDayCount} Days</div>
                  </div>
                  <div className="p-3 rounded-xl bg-rose-50/80 border border-rose-200/70">
                    <div className="text-[11px] text-rose-700 font-semibold">Leave / LOP</div>
                    <div className="text-lg font-bold text-rose-900">{leaveCount} Days</div>
                  </div>
                  <div className="col-span-2 p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                    <div>
                      <div className="text-[11px] text-slate-600 font-semibold">Absent</div>
                      <div className="text-[10px] text-slate-500">No punch and no approved leave</div>
                    </div>
                    <div className="text-lg font-bold text-slate-900">{absentCount} Days</div>
                  </div>
                </div>
              </div>
            );
          })()}

          {activeScope === 'TEAM_LEADER' && (() => {
            const todayStr = new Date().toISOString().slice(0, 10);
            const outToday = leaves.filter(
              (l) =>
                l.status === 'APPROVED' &&
                String(l.startDate).slice(0, 10) <= todayStr &&
                String(l.endDate).slice(0, 10) >= todayStr,
            );
            return (
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Who&apos;s Out Today
                  </h2>
                  <span className="text-[11px] font-mono text-slate-500">
                    {todayStr.split('-').reverse().join('-')}
                  </span>
                </div>
                {outToday.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">
                    All team members are available today.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {outToday.map((l) => {
                      const badge =
                        l.leaveType === 'HALF_DAY'
                          ? { text: 'Half Day', cls: 'bg-amber-50 text-amber-700 border-amber-200' }
                          : l.leaveType === 'WFH'
                            ? { text: 'WFH', cls: 'bg-sky-50 text-sky-700 border-sky-200' }
                            : { text: 'Full Day', cls: 'bg-rose-50 text-rose-700 border-rose-200' };
                      return (
                        <div
                          key={l.id}
                          className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="font-semibold text-slate-900 dark:text-white truncate">
                            {l.user?.name || 'Team Member'}
                          </span>
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold border shrink-0 ${badge.cls}`}>
                            {badge.text}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      </div>
    </div>
  );
}
