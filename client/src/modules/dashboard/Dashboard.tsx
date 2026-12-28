import { useEffect, useMemo, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { CountUp } from '../../components/ui/CountUp';
import { useInView } from '../../components/ui/useInView';
import { Reveal } from '../../components/ui/Reveal';
import { ListEnd } from '../../components/ui/ListEnd';
import { SwipeRow } from '../../components/ui/SwipeRow';
import { useNavigate } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { CelebrationGreeting } from './components/CelebrationGreeting';
import { AnimatedGreeting } from './components/AnimatedGreeting';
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
import type { LucideIcon } from 'lucide-react';
import { useAuth, ROLES } from '../auth';
import { employeesApi } from '../employees/employees.api';
import { joiningDayOf } from '../attendance/dayKind';
import type { EmployeeRecord } from '../employees/types';
import { leaveApi } from '../leave/leave.api';
import type { LeaveRequest } from '../leave/types';
import { assetsApi } from '../assets/assets.api';
import type { AssetAssignment } from '../assets/types';
import { lettersApi } from '../letters/letters.api';
import type { OfficialLetter } from '../letters/types';
import { payrollApi } from '../payroll/payroll.api';
import type { OfficialLetterItem } from '../payroll/types';
import { attendanceApi } from '../attendance/attendance.api';
import type { AttendanceMasterRecord } from '../attendance/types';
import { istToday } from '../attendance/components/DailyPresenceBoard';
import { TodayPunchesCard } from './components/TodayPunchesCard';
import { TodoCard } from './components/TodoCard';
import { CelebrationsStrip, type MyCelebration } from './components/CelebrationsStrip';
import { isListedStaff, SHOW_ALL_STAFF } from '../attendance/staffFilter';
import { liveApi } from '../attendance/live.api';
import { PersonYearHeatmap, TeamYearHeatmap } from '../attendance/components/YearHeatmap';
import { useHoverTip } from '../../components/charts/Charts';
import { recruitmentApi } from '../recruitment/recruitment.api';
import type { Candidate } from '../recruitment/types';
import {
  AssetsDonutCard,
  AttendanceTodayCard,
  AttendanceTrendCard,
  LeaveThisMonthCard,
  BarCard,
  MyMonthCard,
  MyWeekHoursCard,
  TeamLeaveAheadCard,
  TeamWeekCard,
  addDays,
  headcountByDepartment,
  kycRows,
  lateByDepartment,
  leaveBalanceRows,
  recruitmentFunnel,
} from './components/DashboardCharts';

/**
 * One KPI card. It fades up and its number counts up when it scrolls into view
 * (on phones the cards are stacked, so lower ones animate as the person reaches them).
 */
function KpiCard({
  card,
  index,
  onOpen,
  onSubHover,
  onSubLeave,
}: {
  card: { title: string; value: string; sub: string; icon: LucideIcon; accent: string };
  index: number;
  onOpen?: () => void;
  onSubHover: (e: ReactMouseEvent<HTMLElement>) => void;
  onSubLeave: () => void;
}) {
  const { ref, inView } = useInView<HTMLButtonElement>();
  const Icon = card.icon;
  return (
    <button
      ref={ref}
      type="button"
      onClick={onOpen}
      style={{ '--reveal-delay': `${(index % 4) * 60}ms` } as CSSProperties}
      className={`kpi-reveal ${inView ? 'kpi-reveal--in' : ''} group text-left rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-3 sm:p-4 xl:py-3 shadow-xs flex flex-col items-start sm:flex-row sm:items-center gap-2 sm:gap-4 xl:gap-3 min-w-0 hover:-translate-y-0.5 hover:shadow-md hover:border-slate-300 dark:hover:border-slate-700 cursor-pointer`}
    >
      <div className={`w-8 h-8 sm:w-11 sm:h-11 rounded-lg flex items-center justify-center shrink-0 ${card.accent}`}>
        <Icon className="w-4 h-4 sm:w-5 sm:h-5" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-[11px] font-semibold text-slate-500 leading-snug line-clamp-2">{card.title}</div>
        <div className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white tracking-tight truncate">
          <CountUp value={card.value} active={inView} />
        </div>
        <div
          className="text-[11px] text-slate-500 line-clamp-1 sm:line-clamp-2 xl:line-clamp-1 leading-snug"
          onMouseMove={onSubHover}
          onMouseLeave={onSubLeave}
        >
          {card.sub}
        </div>
      </div>
      <ArrowRight className="hidden 2xl:block w-4 h-4 text-slate-300 dark:text-slate-600 shrink-0 transition-transform group-hover:translate-x-0.5 group-hover:text-slate-500" />
    </button>
  );
}

/**
 * Birthday: confetti rains over the whole screen once when the dashboard opens. Drawn in
 * document.body so the page's enter animation (a transform) can't trap it inside the page.
 */
const CONFETTI_COLOURS = ['#f59e0b', '#ec4899', '#3b82f6', '#10b981', '#a855f7', '#f43f5e', '#facc15'];
/** Work anniversaries: gold and cream confetti instead of the birthday colours. */
const GOLD_CONFETTI = ['#c9a24a', '#e2c77f', '#b08a3e', '#efdfb2', '#d6b66a', '#a3802f', '#f5ead0'];
function BirthdayConfetti({ gold = false }: { gold?: boolean }) {
  const colours = gold ? GOLD_CONFETTI : CONFETTI_COLOURS;
  const [on, setOn] = useState(true);
  useEffect(() => {
    const t = window.setTimeout(() => setOn(false), 6000);
    return () => window.clearTimeout(t);
  }, []);
  if (!on) return null;
  return createPortal(
    <div aria-hidden className="birthday-confetti">
      {Array.from({ length: 90 }, (_, i) => (
        <i
          key={i}
          style={{
            left: `${(i * 37 + (i % 3) * 11) % 100}%`,
            background: colours[i % colours.length],
            width: `${6 + (i % 4) * 2}px`,
            height: `${9 + (i % 3) * 3}px`,
            borderRadius: i % 5 === 0 ? '50%' : '2px',
            animationDelay: `${((i * 13) % 30) / 10}s`,
            animationDuration: `${2.6 + ((i * 7) % 12) / 10}s`,
            ['--drift' as string]: `${((i * 53) % 160) - 80}px`,
            ['--spin' as string]: `${((i * 97) % 720) + 360}deg`,
          }}
        />
      ))}
    </div>,
    document.body,
  );
}

/** True on a phone-width screen (the swipe-strip layout, under Tailwind's sm). */
function useIsPhone() {
  const query = '(max-width: 639.98px)';
  const [isPhone, setIsPhone] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setIsPhone(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return isPhone;
}

export function Dashboard() {
  const { user, employeeMode, hasPermission } = useAuth();
  const navigate = useNavigate();
  const isPhone = useIsPhone();
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [holidays, setHolidays] = useState<Array<{ id: string; date: string; title: string }>>([]);
  const [assets, setAssets] = useState<AssetAssignment[]>([]);
  const [letters, setLetters] = useState<OfficialLetter[]>([]);
  // Employee dashboard: the signed-in person's own letters, as on the Official Letters page.
  const [myLetters, setMyLetters] = useState<OfficialLetterItem[]>([]);
  const [myAttendance, setMyAttendance] = useState<AttendanceMasterRecord[]>([]);
  const [myJoiningDate, setMyJoiningDate] = useState<string | null>(null);
  // What the viewer celebrates today (birthday, work anniversary), reported by the celebrations card.
  const [mine, setMine] = useState<MyCelebration>({ birthday: false, anniversaryYears: null });
  const isBirthday = mine.birthday;
  const anniversaryYears = mine.anniversaryYears;
  const celebrating = isBirthday || !!anniversaryYears;
  // Bumped each time the greeting pop-up opens, so the confetti plays again.
  const [confettiRun, setConfettiRun] = useState(0);
  const [approvalTab, setApprovalTab] = useState<'TODO' | 'LEAVES' | 'INTERNS' | 'LETTERS'>('TODO');
  // Until someone picks a tab, the queue opens on the first tab that has something in it.
  const [approvalTabPicked, setApprovalTabPicked] = useState(false);
  const [todoCount, setTodoCount] = useState(0);
  // Chart data: today's attendance, a range for trends, candidates.
  const [todayRows, setTodayRows] = useState<AttendanceMasterRecord[] | null>(null);
  // People out at a client site right now, from the CRM app via the live board.
  const [onSiteIds, setOnSiteIds] = useState<Set<string>>(new Set());
  const [rangeRows, setRangeRows] = useState<AttendanceMasterRecord[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  // Same dark hover tooltip as the charts, for the number cards' subtitles.
  const subTip = useHoverTip();
  const [ready, setReady] = useState(false);
  // When the data arrived and the cards started animating in (performance.now() time).
  const [readyAt, setReadyAt] = useState(0);

  useEffect(() => {
    if (!user) return;
    // The core data (people, attendance, leave, holidays): the cards and charts wait for all of it
    // behind a skeleton and then appear together, instead of filling in one request at a time.
    setReady(false);
    let alive = true;
    const core: Promise<unknown>[] = [];
    const track = <T,>(p: Promise<T>) => {
      core.push(p);
      return p;
    };
    const settle = () => void Promise.allSettled(core).then(() => {
      if (!alive) return;
      setReadyAt(performance.now());
      setReady(true);
    });
    const isPersonal = user.role === 'EMPLOYEE' || employeeMode;
    // A Team Lead's dashboard is about their team only; their own records live
    // in Employee View. The API includes the lead in their team, so drop them.
    const teamOnly = user.role === 'TEAM_LEADER' && !employeeMode;
    const notMe = <T extends { userId?: string | null }>(rows: T[]) =>
      teamOnly ? rows.filter((r) => r.userId !== user.id) : rows;

    track(leaveApi.getHolidays()).then((h) => setHolidays(h || [])).catch(() => {});
    // In the personal (employee) view only my own records count. An HR Admin or
    // Team Lead using Employee View still receives everyone's rows from the server.
    track(leaveApi.getRequests())
      .then((l) => setLeaves(notMe((l || []).filter((x) => !isPersonal || x.userId === user.id))))
      .catch(() => {});

    if (isPersonal) {
      const now = new Date();
      const monthStartStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
      const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
      const monthEndStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
      // The API scopes by the real role, so an HR user in Employee View gets
      // everyone's rows; keep only the signed-in user's own.
      track(attendanceApi
        .getMaster({
          // This month for the calendar, and at least the last 7 days for "my hours".
          startDate: [monthStartStr, addDays(istToday(), -6)].sort()[0],
          endDate: monthEndStr,
          mine: true,
        }))
        .then((rows) => setMyAttendance((rows || []).filter((r) => r.userId === user.id)))
        .catch(() => {});
      assetsApi.getMyAssets().then((a) => setAssets(a || [])).catch(() => {});
      // Attendance only counts from the joining date: earlier days are never shown absent.
      track(employeesApi.getMyProfile())
        .then((me) => setMyJoiningDate(joiningDayOf(me?.hireDate, me?.user?.dateOfJoining)))
        .catch(() => {});
      // Same source as the Official Letters page: it matches letters by account, employee
      // record, employee code or email, so an offer letter issued from recruitment shows too.
      payrollApi
        .getMyOfficialLetters()
        .then((lt) => setMyLetters(lt || []))
        .catch(() => {});
      settle();
      return () => {
        alive = false;
      };
    }

    track(employeesApi.getAll()).then((e) => setEmployees(notMe(e || []))).catch(() => {});
    const today = istToday();
    track(attendanceApi.getMaster({ startDate: today, endDate: today }))
      .then((rows) => setTodayRows(notMe(rows || [])))
      .catch(() => setTodayRows([]));
    // Not tracked: the dashboard doesn't wait for it; the slice fills in when it arrives.
    liveApi
      .getLive({ startDate: today, ...(teamOnly ? { team: true } : {}) })
      .then((board) =>
        setOnSiteIds(
          new Set(
            (board?.rows ?? [])
              .filter((r) => r.state === 'ON_SITE' || r.openSession?.kind === 'site')
              .map((r) => r.user.id),
          ),
        ),
      )
      .catch(() => {});
    // Trends: 30 days for Super Admin / HR Admin (covering this whole month too),
    // 7 days for a Team Lead.
    const trendDays = user.role === 'TEAM_LEADER' ? 7 : user.role === 'SUPER_ADMIN' || user.role === 'HR_ADMIN' ? 30 : 0;
    if (trendDays) {
      const monthStart = `${today.slice(0, 7)}-01`;
      track(attendanceApi
        // Admins also get last month in full, for the month-vs-last-month comparison.
        .getMaster({
          startDate: [trendDays === 30 ? `${addDays(monthStart, -1).slice(0, 7)}-01` : monthStart, addDays(today, -(trendDays - 1))].sort()[0],
          endDate: today,
        }))
        .then((rows) => setRangeRows(notMe(rows || [])))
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
    settle();
    return () => {
      alive = false;
    };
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
  // Issued but not emailed yet. A letter is not waiting if a later letter of the same
  // type was already emailed to the same person (an older copy that was re-issued).
  const pendingLetters = useMemo(() => {
    const recipientKeys = (l: OfficialLetter) =>
      [l.recipientEmail?.trim().toLowerCase(), l.employeeId].filter(Boolean).map((k) => `${l.letterType}|${k}`);
    const sentAt = new Map<string, number>();
    for (const l of letters) {
      if (!l.emailSentAt || l.status === 'REVOKED') continue;
      const created = new Date(l.createdAt).getTime();
      for (const k of recipientKeys(l)) sentAt.set(k, Math.max(sentAt.get(k) ?? 0, created));
    }
    return letters.filter(
      (l) =>
        !l.emailSentAt &&
        l.status !== 'REVOKED' &&
        !recipientKeys(l).some((k) => (sentAt.get(k) ?? 0) > new Date(l.createdAt).getTime()),
    );
  }, [letters]);
  const pendingLettersCount = pendingLetters.length;
  // HR's "Your to-do" lives in the approval queue as its first tab (Super Admin has no to-do).
  const hasTodoTab = activeScope === 'HR_ADMIN' || activeScope === 'HR_COORDINATOR';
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
  // After internsList: the tab counts below read it.
  const queueTabs = hasTodoTab
    ? (['TODO', 'LEAVES', 'INTERNS', 'LETTERS'] as const)
    : (['LEAVES', 'INTERNS', 'LETTERS'] as const);
  const queueCount = (tab: (typeof queueTabs)[number]) =>
    tab === 'TODO' ? todoCount : tab === 'LEAVES' ? pendingLeaves.length : tab === 'INTERNS' ? internsList.length : pendingLettersCount;
  // Picked by hand: that tab. Otherwise the first one with items (all empty: the first tab).
  const queueTab = approvalTabPicked
    ? approvalTab === 'TODO' && !hasTodoTab
      ? 'LEAVES'
      : approvalTab
    : (queueTabs.find((t) => queueCount(t) > 0) ?? queueTabs[0]);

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
          sub: 'Awaiting manual verification',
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
          sub: 'Awaiting manual verification',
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
        { label: 'Payroll', path: '/payroll', icon: IndianRupee },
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
  const fmtDate = (d: string) => d.split('-').reverse().join('-');

  // Welcome header: a greeting by time of day with the first name ("SAKSHAM TALWAR" -> "Saksham",
  // "(Test User)" dropped), today's date, and the next holiday with a countdown.
  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const firstWord = (user.name || '').replace(/\(.*?\)/g, '').trim().split(/\s+/)[0] || '';
  const firstName = firstWord ? firstWord[0].toUpperCase() + firstWord.slice(1).toLowerCase() : '';
  const todayLabel = now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
  // Birthday today (India time)? A 29 February birthday is wished on 28 February in other years.
  const holidayDateLabel = (d: string) =>
    new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  const holidayCountdown = (d: string) => {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const days = Math.round((new Date(`${d}T00:00:00`).getTime() - today.getTime()) / 86_400_000);
    if (days < 0) return '';
    if (days === 0) return 'Today';
    if (days === 1) return 'Tomorrow';
    return `in ${days} days`;
  };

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
          {/* The list stops at 10, so a full one may have more after it. */}
          {upcomingHolidays.length < 10 && <ListEnd />}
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
          {myLetters.length === 0 ? (
            <p className={emptyCls}>No official letters issued yet.</p>
          ) : (
            <div className="fit-list divide-y divide-slate-100 dark:divide-slate-800">
              {myLetters.slice(0, 15).map((l) => (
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
              {myLetters.length <= 15 && <ListEnd />}
            </div>
          )}
        </div>
      );
    }

    // HR roles and Super Admin: approval queue with tabs.
    const tabs = queueTabs;
    return (
      // Sized to its rows (not stretched to the row height), so one waiting item
      // doesn't leave a tall empty card; a long queue still stops at the row height.
      <div className={`${cardCls} min-h-0`}>
        <div className="flex flex-col items-stretch gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-2 sm:flex-wrap">
          <h2 className={cardTitleCls}>Approval Queue</h2>
          <div className="flex items-center gap-1.5 flex-nowrap max-sm:w-full sm:flex-wrap">
            {tabs.map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setApprovalTab(tab);
                  setApprovalTabPicked(true);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap max-sm:flex-1 max-sm:min-w-0 max-sm:px-1.5 max-sm:text-center max-sm:truncate ${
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
          <div className={queueTab === 'TODO' ? 'min-h-0 overflow-y-auto' : 'hidden'}>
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
            <div className="min-h-0 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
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
              {pendingLeaves.length <= 20 && <ListEnd />}
            </div>
          ))}

        {queueTab === 'INTERNS' &&
          (internsList.length === 0 ? (
            <p className={emptyCls}>No active interns.</p>
          ) : (
            <div className="min-h-0 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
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
              {internsList.length <= 20 && <ListEnd />}
            </div>
          ))}

        {queueTab === 'LETTERS' &&
          (pendingLetters.length === 0 ? (
            <p className={emptyCls}>All issued letters have been dispatched.</p>
          ) : (
            <div className="min-h-0 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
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
              {pendingLetters.length <= 20 && <ListEnd />}
            </div>
          ))}
      </div>
    );
  })();

  const punchesCard = (
    <TodayPunchesCard
      personal={activeScope === 'EMPLOYEE'}
      userId={user.id}
      excludeSelf={activeScope === 'TEAM_LEADER'}
      showSyncStatus={activeScope === 'SUPER_ADMIN' || activeScope === 'HR_ADMIN' || activeScope === 'HR_COORDINATOR'}
    />
  );

  const monthPrefix = todayStr.slice(0, 7);
  // The staff attendance covers, as on the Attendance pages: working (active or on notice),
  // not Super Admin, and on the live site MNA IDs only. Test accounts and people who left
  // would otherwise count as "didn't come in" and pull the percentages down.
  const staffIds = activeEmployees
    .filter(
      (e) =>
        (e.user?.employmentStatus === 'ACTIVE' || e.user?.employmentStatus === 'ON_NOTICE') &&
        e.user?.role !== 'SUPER_ADMIN' &&
        isListedStaff(e.user?.employeeId),
    )
    .map((e) => e.userId);
  const staffSet = new Set(staffIds);
  const staffRangeRows = rangeRows.filter((r) => staffSet.has(r.userId));
  const openLink = (label: string, path: string) => (
    <button type="button" onClick={() => navigate(path)} className={linkCls}>
      {label} <ArrowRight className="w-3.5 h-3.5" />
    </button>
  );
  const todayDonut = (
    <AttendanceTodayCard
      title={activeScope === 'TEAM_LEADER' ? 'My team today' : "Today's attendance"}
      userIds={staffIds}
      todayRows={todayRows}
      leaves={leaves}
      today={todayStr}
      onSiteIds={onSiteIds}
      action={openLink('Open', '/attendance')}
    />
  );
  const trend = (
    <AttendanceTrendCard rows={staffRangeRows} headcount={staffIds.length} today={todayStr} action={openLink('Open', '/attendance')} />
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
            <LeaveThisMonthCard key="leave" leaves={leaves} monthPrefix={monthPrefix} action={openLink('Open', '/leave')} />,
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
            <TeamWeekCard key="week" employees={activeEmployees} rows={rangeRows} leaves={leaves} holidays={holidays} today={todayStr} action={openLink('Open', '/attendance')} />,
            todayDonut,
            <TeamLeaveAheadCard key="ahead" leaves={leaves} today={todayStr} action={openLink('Open', '/leave')} />,
          ],
          [
            <TodoCard key="todo" scope="TEAM_LEADER" userId={user.id} leaves={leaves} />,
            punchesCard,
            holidaysCard,
          ],
        ];
      default:
        return [
          [
            <MyMonthCard key="month" rows={myAttendance} leaves={leaves} holidays={holidays} today={todayStr} userId={user.id} department={user.department} joiningDate={myJoiningDate} action={openLink('Open', '/attendance')} />,
            <MyWeekHoursCard key="hours" rows={myAttendance} today={todayStr} userId={user.id} />,
            <BarCard key="bal" title="Leave Taken" subtitle={`${new Date(`${monthPrefix}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })} · days this month`} rows={leaveBalanceRows({ rows: myAttendance, leaves, holidays, today: todayStr, userId: user.id, department: user.department })} track empty="No leave taken this month." action={openLink('Apply', '/leave?tab=calendar')} />,
          ],
          [mainCard, punchesCard, holidaysCard],
        ];
    }
  })();

  // Phones: Live punches takes Attendance trend's place (first card under the heatmap) and the
  // trend moves to where Live punches was. Larger screens keep their layout.
  const widgetRowsShown = (() => {
    if (!isPhone) return widgetRows;
    const rows = widgetRows.map((r) => [...r]);
    const find = (el: ReactNode) => {
      for (let r = 0; r < rows.length; r++) {
        const c = rows[r].indexOf(el);
        if (c !== -1) return [r, c] as const;
      }
      return null;
    };
    const a = find(trend);
    const b = find(punchesCard);
    if (a && b) [rows[a[0]][a[1]], rows[b[0]][b[1]]] = [rows[b[0]][b[1]], rows[a[0]][a[1]]];
    return rows;
  })();

  const rowDelay = (i: number) => (isPhone ? 0 : 340 + i * 140);
  // Phones: the first strip sits right under the heatmap, so on load it waits for the squares
  // to finish popping in (about 0.95 s after the data arrives). Scrolled to later, it shows
  // straight away.
  const rowNotBefore = (i: number) => (isPhone && i === 0 && readyAt ? readyAt + 950 : undefined);

  return (
    // On a large screen the dashboard is exactly one screen tall: nothing scrolls,
    // lists show as many whole rows as fit and "View all" opens the rest.
    <div className="dashboard-fit flex flex-col gap-4 sm:gap-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shrink-0">
        <div className="relative min-w-0">
          {celebrating && <BirthdayConfetti key={confettiRun} gold={!isBirthday} />}
          <div className="flex items-center gap-2 flex-wrap text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <span>{todayLabel}</span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#072b53]/10 text-[#072b53] dark:bg-amber-500/20 dark:text-amber-300">
              {employeeMode ? 'Employee View' : roleConfig.title}
            </span>
          </div>
          {/* The greeting letters rise in each time the dashboard opens: the greeting first,
              then the name once it lands. */}
          <h1 className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            <AnimatedGreeting
              lead={isBirthday ? 'Happy birthday' : anniversaryYears ? 'Happy work anniversary' : greeting}
              firstName={firstName}
            />
          </h1>
          <p className="hidden sm:block text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-xl">
            {activeScope === 'SUPER_ADMIN'
              ? 'Organization-wide headcount, payroll, and operational pulse.'
              : activeScope === 'HR_ADMIN'
                ? 'HR operations, approvals, letters, and compliance overview.'
                : activeScope === 'HR_COORDINATOR'
                  ? 'Onboarding, asset handovers, KYC verification, and recruitment execution.'
                  : activeScope === 'TEAM_LEADER'
                    ? 'Your team’s attendance, leave approvals, and assigned assets. Your own records are in Employee View.'
                    : 'Your personal work schedule, leave balance, holidays, and official documents.'}
          </p>
          {celebrating && user?.id && (
            <CelebrationGreeting
              userId={user.id}
              firstName={firstName}
              birthday={isBirthday}
              anniversaryYears={anniversaryYears}
              onOpen={() => setConfettiRun((n) => n + 1)}
            />
          )}
          {celebrating && <br />}
          {upcomingHolidays[0] && (activeScope === 'SUPER_ADMIN' || activeScope === 'HR_ADMIN' || activeScope === 'HR_COORDINATOR') && (
            <div className="holiday-chip relative overflow-hidden mt-2 inline-flex items-center gap-1.5 rounded-full border border-purple-200 dark:border-purple-800/60 bg-purple-50 dark:bg-purple-950/40 px-2.5 py-1 text-[11px] font-semibold text-purple-700 dark:text-purple-300">
              {/* A soft sheen: a few passes when the page opens, then one now and then. */}
              <span aria-hidden className="holiday-sheen" />
              <CalendarDays className="holiday-icon w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                Next holiday: {upcomingHolidays[0].title} · {holidayDateLabel(upcomingHolidays[0].startDate)}
              </span>
              {holidayCountdown(upcomingHolidays[0].startDate) && (
                <span className="shrink-0 rounded-full bg-purple-600/10 dark:bg-purple-400/15 px-1.5 py-px text-[10px] font-bold">
                  {holidayCountdown(upcomingHolidays[0].startDate)}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Phones: three equal tiles (icon over label). Wider: one row of buttons (no wrapping on xl). */}
        <div className="grid grid-cols-3 gap-3 sm:flex sm:flex-wrap xl:flex-nowrap xl:shrink-0 sm:items-center">
          {quickActions.map((act) => {
            const Icon = act.icon;
            return (
              <button
                key={act.label}
                type="button"
                onClick={() => navigate(act.path)}
                className="flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 h-full min-h-14 sm:min-h-0 px-2 sm:px-3.5 py-2 sm:whitespace-nowrap rounded-lg bg-[#072b53] hover:bg-[#0a3869] text-white text-[11px] sm:text-xs leading-tight text-center font-semibold shadow-xs cursor-pointer transition-colors"
              >
                <Icon className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0 text-amber-400" />
                {act.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Birthdays today, with a Wish button (everyone sees it) */}
      <CelebrationsStrip
        meId={user.id}
        canAnnounce={!employeeMode && ['SUPER_ADMIN', 'HR_ADMIN', 'HR_COORDINATOR'].includes(user.role)}
        onMine={setMine}
      />

      {!ready && <DashboardSkeleton />}
      {/* KPI cards and the six-month heatmap. Wide screens: the four cards as a 2x2 block with
          the heatmap beside it, so it costs no extra row and the widgets below keep their room.
          Narrower: the cards in a row (2x2 on phones) with the heatmap under them. */}
      {ready && (
      <div className="animate-view-in grid gap-3 sm:gap-4 xl:grid-cols-2 shrink-0">
      <div className="grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-2 gap-3 sm:gap-4">
        {kpiCards.map((card, i) => (
          <KpiCard
            key={card.title}
            card={card}
            index={i}
            onOpen={kpiPaths[card.title] ? () => navigate(kpiPaths[card.title]) : undefined}
            onSubHover={(e) => subTip.show(e, card.sub)}
            onSubLeave={subTip.hide}
          />
        ))}
        {subTip.tooltip}
      </div>

      {/* The months at a glance, like a GitHub contribution graph: the company (or the team)
          for managers, your own days in Employee View. */}
          {activeScope === 'EMPLOYEE' ? (
            <PersonYearHeatmap
              userId={user.id}
              scope={{ mine: true }}
              weekOffDay={String(user.department ?? '').toLowerCase().includes('sales') ? 1 : 0}
              title="Your attendance, last 4 months"
              className={YEAR_CARD}
              revealDelayMs={240}
            />
          ) : (
            <TeamYearHeatmap
              scope={activeScope === 'TEAM_LEADER' ? { team: true } : {}}
              employeeIdPrefix={SHOW_ALL_STAFF ? undefined : 'MNA'}
              headcount={staffIds.length}
              title={activeScope === 'TEAM_LEADER' ? 'Team attendance, last 4 months' : 'Attendance, last 4 months'}
              className={YEAR_CARD}
              revealDelayMs={240}
            />
          )}
      </div>
      )}

      {/* Widgets: two rows of charts and lists that fill the rest of the screen */}
      {ready && (
      <div className={`animate-view-in dashboard-fit-row flex flex-col gap-4 ${activeScope === 'SUPER_ADMIN' || activeScope === 'HR_ADMIN' ? 'dashboard-fit-row--share' : ''}`}>
        {widgetRowsShown.map((row, i) => (
          // Phones: the three cards of a row sit side by side in a swipe strip.
          <SwipeRow key={i} loop label={i === 0 ? 'Overview' : 'Lists'} className="dashboard-fit-grid grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-12 gap-4">
            {/* One flow on load: summary cards, the heatmap (240 ms), then this row, then the next. */}
            <Reveal delayMs={rowDelay(i)} notBefore={rowNotBefore(i)} className="lg:col-span-2 2xl:col-span-6 flex flex-col gap-4 min-h-0">{row[0]}</Reveal>
            <Reveal delayMs={rowDelay(i) + 80} notBefore={rowNotBefore(i)} className="2xl:col-span-3 flex flex-col gap-4 min-h-0">{row[1]}</Reveal>
            <Reveal delayMs={rowDelay(i) + 160} notBefore={rowNotBefore(i)} className="2xl:col-span-3 flex flex-col gap-4 min-h-0">{row[2]}</Reveal>
          </SwipeRow>
        ))}
      </div>
      )}
    </div>
  );
}

const YEAR_CARD =
  'min-w-0 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 xl:py-3 shadow-xs';

/** Placeholders shaped like the KPI cards and the two rows of widgets, while the data loads. */
function DashboardSkeleton() {
  const card = 'rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-xs';
  const widget = (key: string, className: string) => (
    <div key={key} className={`${card} ${className} p-4 flex flex-col gap-3 min-h-[13rem]`}>
      <div className="h-3.5 w-1/3 rounded skeleton-shimmer" />
      <div className="h-2.5 w-1/2 rounded skeleton-shimmer" />
      <div className="flex-1 rounded-md skeleton-shimmer opacity-70" />
    </div>
  );
  return (
    <>
      <div aria-hidden className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 shrink-0">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={`${card} p-3 sm:p-4 flex flex-col items-start sm:flex-row sm:items-center gap-2 sm:gap-4`}>
            <div className="w-8 h-8 sm:w-11 sm:h-11 rounded-lg skeleton-shimmer shrink-0" />
            <div className="flex-1 w-full space-y-2">
              <div className="h-2.5 w-2/5 rounded skeleton-shimmer" />
              <div className="h-5 w-1/3 rounded skeleton-shimmer" />
              <div className="h-2.5 w-3/5 rounded skeleton-shimmer" />
            </div>
          </div>
        ))}
      </div>
      <div aria-hidden className="dashboard-fit-row flex flex-col gap-4">
        {[0, 1].map((row) => (
          // Phones: one card with the next peeking in, like the swipe strip it turns into.
          <div key={row} className="dashboard-fit-grid grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-12 gap-4 max-sm:flex max-sm:gap-3 max-sm:overflow-hidden max-sm:-mx-3 max-sm:px-3">
            {widget('a', 'lg:col-span-2 2xl:col-span-6 max-sm:shrink-0 max-sm:basis-[82%]')}
            {widget('b', '2xl:col-span-3 max-sm:shrink-0 max-sm:basis-[82%]')}
            {widget('c', '2xl:col-span-3 max-sm:shrink-0 max-sm:basis-[82%]')}
          </div>
        ))}
      </div>
      <span className="sr-only" role="status">Loading the dashboard…</span>
    </>
  );
}
