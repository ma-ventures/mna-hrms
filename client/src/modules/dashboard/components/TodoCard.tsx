import { ListEnd } from '../../../components/ui/ListEnd';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Briefcase, CalendarDays, CheckCircle2, ClipboardList, Clock, ShieldCheck, UserCheck, UserX } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { LeaveRequest } from '../../leave/types';
import type { AttendanceRegularization } from '../../attendance/types';
import { attendanceApi } from '../../attendance/attendance.api';
import { offboardingApi } from '../../offboarding/offboarding.api';
import { recruitmentApi } from '../../recruitment/recruitment.api';
import { useAuth } from '../../auth';
import { istToday } from '../../attendance/components/DailyPresenceBoard';

interface TodoItem {
  key: string;
  count: number;
  label: string;
  action: string;
  path: string;
  icon: LucideIcon;
}

interface TodoCardProps {
  /** TEAM_LEADER sees the first approval stage; HR roles see the final one. */
  scope: 'TEAM_LEADER' | 'HR';
  userId: string;
  leaves: LeaveRequest[];
  /** Employees with KYC documents waiting for review; shown only when the user can open Employees. */
  kycToReview?: number;
  /** Shown inside another panel (the HR approval queue): no card frame or heading of its own. */
  embedded?: boolean;
  /** Reports the total number of waiting items, e.g. for a tab label. */
  onCount?: (total: number) => void;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Your to-do" list: work waiting for this person, each with a button that opens it. */
export function TodoCard({ scope, userId, leaves, kycToReview, embedded, onCount }: TodoCardProps) {
  const navigate = useNavigate();
  const [regularizations, setRegularizations] = useState<AttendanceRegularization[]>([]);
  const [pendingResignations, setPendingResignations] = useState(0);
  const [walkInsToVerify, setWalkInsToVerify] = useState(0);
  const [interviewsToDo, setInterviewsToDo] = useState(0);
  const [interviewsToday, setInterviewsToday] = useState(0);
  const { user, hasPermission } = useAuth();
  // Bumped when a new notification arrives (e.g. HR moved a candidate to the
  // Team Lead's MR round) or the tab regains focus, so the list reloads itself.
  const [refreshKey, setRefreshKey] = useState(0);
  useEffect(() => {
    const refresh = () => setRefreshKey((k) => k + 1);
    window.addEventListener('hrms:new-notification', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('hrms:new-notification', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, []);
  const role = user?.role;
  // Team Leads always have Recruitment; HR only with a recruitment permission.
  const canRecruit =
    scope === 'TEAM_LEADER' ||
    hasPermission('recruitment:manage_all') ||
    hasPermission('recruitment:question_bank_manage');

  useEffect(() => {
    if (scope === 'HR') {
      attendanceApi.getRegularizations().then((r) => setRegularizations(r || [])).catch(() => {});
      offboardingApi
        .list('PENDING_APPROVAL')
        .then((rows) => setPendingResignations((rows || []).length))
        .catch(() => {});
    }
  }, [scope, refreshKey]);

  // Recruitment:
  //  - HR: today's walk-ins waiting to be verified (a walk-in is verified the
  //    day they come in), and candidates waiting for the HR round on any date
  //    (a coordinator counts those assigned to them or to nobody).
  //  - Team Lead: candidates in the MR round assigned to them, any date (the
  //    server returns only their own).
  useEffect(() => {
    if (!canRecruit) return;
    recruitmentApi
      .getTodayInterviews()
      .then((r) => setInterviewsToday(r.count ?? 0))
      .catch(() => {});
    const count = (status: string, visitDate?: string) =>
      recruitmentApi
        .getCandidatesPage({ status, visitDate, page: 1, limit: 1 })
        .then((r) => r.total ?? 0);
    if (scope === 'TEAM_LEADER') {
      count('MR_ROUND').then(setInterviewsToDo).catch(() => {});
      return;
    }
    count('REGISTERED', istToday()).then(setWalkInsToVerify).catch(() => {});
    if (role === 'HR_COORDINATOR') {
      recruitmentApi
        .getCandidates({ status: 'HR_ROUND' })
        .then((rows) =>
          setInterviewsToDo(
            (rows || []).filter((c) => !c.hrCoordinatorId || c.hrCoordinatorId === userId).length,
          ),
        )
        .catch(() => {});
    } else {
      count('HR_ROUND').then(setInterviewsToDo).catch(() => {});
    }
  }, [scope, role, userId, canRecruit, refreshKey]);

  // Nobody approves their own requests, so those are left out.
  const leavesForMe = leaves.filter(
    (l) =>
      l.status === 'PENDING' &&
      l.userId !== userId &&
      (scope === 'TEAM_LEADER'
        ? l.teamLeadStatus === 'PENDING'
        : l.teamLeadStatus !== 'PENDING' && l.hrStatus === 'PENDING'),
  ).length;
  // Attendance corrections are decided by HR only.
  const regsForMe =
    scope === 'HR' ? regularizations.filter((r) => r.status === 'PENDING' && r.userId !== userId).length : 0;

  const items: TodoItem[] = [
    {
      key: 'leave',
      count: leavesForMe,
      label:
        scope === 'TEAM_LEADER'
          ? `${plural(leavesForMe, 'leave request is', 'leave requests are')} waiting for your approval`
          : `${plural(leavesForMe, 'leave request is', 'leave requests are')} waiting for final HR approval`,
      action: 'Review',
      path: '/leave?status=PENDING',
      icon: CalendarDays,
    },
    {
      key: 'regularization',
      count: regsForMe,
      label: `${plural(regsForMe, 'attendance correction is', 'attendance corrections are')} waiting for review`,
      action: 'Review',
      path: '/attendance?tab=regularizations',
      icon: Clock,
    },
  ];
  if (scope === 'TEAM_LEADER') {
    items.push({
      key: 'mr-round',
      count: interviewsToDo,
      // One line for a Team Lead: today's interviews are the same candidates, so
      // they are noted here instead of as a second to-do.
      label: `${plural(interviewsToDo, 'candidate is', 'candidates are')} waiting for your MR round${
        interviewsToday > 0 ? ` (${interviewsToday} today)` : ''
      }`,
      action: 'Interview',
      path: '/recruitment?status=MR_ROUND&date=ALL',
      icon: Briefcase,
    });
  }
  if (scope === 'HR') {
    items.push(
      {
        key: 'walk-in',
        count: walkInsToVerify,
        label: `${plural(walkInsToVerify, 'walk-in candidate is', 'walk-in candidates are')} waiting to be verified today`,
        action: 'Verify',
        // No date: the page opens on today, matching this count.
        path: '/recruitment?status=REGISTERED',
        icon: UserCheck,
      },
      {
        key: 'hr-round',
        count: interviewsToDo,
        label: `${plural(interviewsToDo, 'candidate is', 'candidates are')} waiting for the HR round`,
        action: 'Interview',
        path: '/recruitment?status=HR_ROUND&date=ALL',
        icon: Briefcase,
      },
    );
    items.push({
      key: 'resignation',
      count: pendingResignations,
      label: `${plural(pendingResignations, 'resignation is', 'resignations are')} waiting to be accepted`,
      action: 'Open',
      path: '/offboarding',
      icon: UserX,
    });
    if (kycToReview !== undefined) {
      items.push({
        key: 'kyc',
        count: kycToReview,
        label: `${plural(kycToReview, 'employee has', 'employees have')} KYC documents to verify`,
        action: 'Open',
        path: '/employees',
        icon: ShieldCheck,
      });
    }
  }

  // HR only: a Team Lead's interviews today are folded into their MR round line.
  if (canRecruit && scope === 'HR') {
    items.push({
      key: 'interviews-today',
      count: interviewsToday,
      label: `${plural(interviewsToday, 'interview is', 'interviews are')} scheduled for today`,
      action: 'Open',
      path: '/recruitment?tab=interviews',
      icon: CalendarDays,
    });
  }

  const open = items.filter((i) => i.count > 0);
  const total = open.reduce((sum, i) => sum + i.count, 0);

  useEffect(() => {
    onCount?.(total);
  }, [total, onCount]);

  return (
    <div
      className={
        embedded
          ? ''
          : 'flex-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs'
      }
    >
      {!embedded && (
        <div className="flex items-center gap-2 mb-3">
          <ClipboardList className="w-4 h-4 text-amber-500" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">Your to-do</h2>
          {open.length > 0 && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900">
              {total} waiting
            </span>
          )}
        </div>
      )}

      {open.length === 0 ? (
        <p
          className={`flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400 ${embedded ? 'justify-center py-6' : ''}`}
        >
          <CheckCircle2 className="w-4 h-4" />
          You are all caught up. Nothing is waiting for you.
        </p>
      ) : (
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {open.map((item, idx) => {
            const Icon = item.icon;
            return (
              <div
                key={item.key}
                className="animate-fade-in py-2.5 flex items-center justify-between gap-3"
                style={{ animationDelay: `${idx * 60}ms` }}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-600 flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4" />
                  </div>
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">{item.label}</span>
                </div>
                <button
                  type="button"
                  onClick={() => navigate(item.path)}
                  className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#072b53] hover:bg-[#0a3869] text-white text-xs font-semibold cursor-pointer"
                >
                  {item.action} <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
          <ListEnd />
        </div>
      )}
    </div>
  );
}
