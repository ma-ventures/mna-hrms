import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CountUp } from '../../components/ui/CountUp';
import { Pagination } from '../../components/ui/Pagination';
import { useRefresh } from '../../components/ui/useRefresh';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  FileCheck,
  Loader2,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  UserX,
  X,
} from 'lucide-react';
import { useAuth } from '../auth';
import { notifyError, notifySuccess } from '../../services/toast';
import { employeesApi } from '../employees/employees.api';
import type { EmployeeRecord } from '../employees/types';
import { offboardingApi } from './offboarding.api';
import type {
  NocCheckpointType,
  NocStatus,
  OffboardingRecord,
  OffboardingStatus,
} from './types';

/** Offboarding records per page; each page is fetched from the server. */
const RECORD_PAGE_SIZE = 10;

function addDaysISO(dateStr: string, days: number): string {
  const d = dateStr ? new Date(dateStr) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
}

function formatDate(dateStr?: string | null): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function getDaysRemaining(lwdStr: string): number {
  const lwd = new Date(lwdStr);
  const now = new Date();
  lwd.setHours(0, 0, 0, 0);
  now.setHours(0, 0, 0, 0);
  return Math.ceil((lwd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
}

/** The server keeps the portal open this long after completion (auth.service.ts), for letters. */
const PORTAL_GRACE_DAYS = 7;

/** "portal open until 28 Dec (3 days left)" during the grace period, "portal access ended 14 Dec" after. */
function portalAccessNote(completedAt?: string | null): string {
  if (!completedAt) return '';
  const until = new Date(new Date(completedAt).getTime() + PORTAL_GRACE_DAYS * 24 * 60 * 60 * 1000);
  const label = until.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  const msLeft = until.getTime() - Date.now();
  if (msLeft <= 0) return `portal access ended ${label}`;
  const days = Math.ceil(msLeft / (24 * 60 * 60 * 1000));
  return `portal open until ${label} (${days === 1 ? 'last day' : `${days} days left`})`;
}

const CHECKPOINTS: Array<{
  key: NocCheckpointType;
  label: string;
  desc: string;
  statusField: keyof OffboardingRecord;
  byField: keyof OffboardingRecord;
  remarksField: keyof OffboardingRecord;
}> = [
  {
    key: 'ASSETS',
    label: '1. Assets Return & Clearance',
    desc: 'Laptop, ID card, SIM & company devices returned',
    statusField: 'assetsNocStatus',
    byField: 'assetsClearedBy',
    remarksField: 'assetsRemarks',
  },
  {
    key: 'EXPERIENCE_LETTER',
    label: '2. Experience & Relieving Letter',
    desc: 'Experience & Relieving Certificate issued to employee',
    statusField: 'hrNocStatus',
    byField: 'hrClearedBy',
    remarksField: 'hrRemarks',
  },
];

export function OffboardingManagement() {
  const navigate = useNavigate();
  const { user, employeeMode } = useAuth();
  const isHr =
    !employeeMode &&
    (user?.role === 'SUPER_ADMIN' ||
      user?.role === 'HR_ADMIN' ||
      user?.role === 'HR_COORDINATOR');
  const isTlPortal = user?.role === 'TEAM_LEADER' && !employeeMode;
  const canUpdateNoc = isHr;

  const [records, setRecords] = useState<OffboardingRecord[]>([]);
  const [recordPage, setRecordPage] = useState(1);
  const [recordTotal, setRecordTotal] = useState(0);
  const [summary, setSummary] = useState({ pending: 0, inNotice: 0, completed: 0 });
  // The server scopes by role; the view narrows it: a Team Lead's own view shows the team
  // only, Employee View only my own.
  const recordView: 'mine' | 'others' | undefined = isTlPortal
    ? 'others'
    : employeeMode
      ? 'mine'
      : undefined;
  const [loading, setLoading] = useState(true);
  const { refreshing, refresh } = useRefresh(() => loadOffboardings());
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<OffboardingStatus | 'ALL'>('ALL');
  // Links from notifications: ?status=PENDING_APPROVAL opens that filter; a notification
  // without one shows all. The sidebar leaves the filter as it is.
  const [searchParams] = useSearchParams();
  // Set (a new value per click) only when a notification opened this page (see openNotification).
  const fromNotification = (useLocation().state as { fromNotification?: number } | null)?.fromNotification;
  useEffect(() => {
    const status = searchParams.get('status');
    if (status === 'PENDING_APPROVAL' || status === 'IN_NOTICE' || status === 'COMPLETED' || status === 'WITHDRAWN') {
      setStatusFilter(status);
    } else if (fromNotification) {
      setStatusFilter('ALL');
    }
  }, [searchParams, fromNotification]);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Initiate Resignation / Offboarding Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'RESIGNATION' | 'TERMINATION'>('RESIGNATION');
  const [resignationDate, setResignationDate] = useState(
    () => new Date().toISOString().split('T')[0],
  );
  const [reason, setReason] = useState('');
  const [handoverNotes, setHandoverNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // HR Debounced Employee Search
  const [empQuery, setEmpQuery] = useState('');
  const [empResults, setEmpResults] = useState<EmployeeRecord[]>([]);
  const [empLoading, setEmpLoading] = useState(false);
  const [empDropdownOpen, setEmpDropdownOpen] = useState(false);
  const [selectedEmpId, setSelectedEmpId] = useState('');

  // Early Release LWD Modal
  const [lwdModalRecord, setLwdModalRecord] = useState<OffboardingRecord | null>(null);
  const [overrideLwd, setOverrideLwd] = useState('');
  const [earlyRemarks, setEarlyRemarks] = useState('');
  const [checkedAssetsByRecord, setCheckedAssetsByRecord] = useState<
    Record<string, Record<string, boolean>>
  >({});
  const [assetCheckModalRecord, setAssetCheckModalRecord] = useState<OffboardingRecord | null>(
    null,
  );

  // In-app Confirmation Modal (replaces native browser confirm/alert)
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    tone?: 'primary' | 'danger' | 'success';
    onConfirm: () => Promise<void>;
  } | null>(null);

  const loadOffboardings = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await offboardingApi.listPage({
        status: statusFilter === 'ALL' ? undefined : statusFilter,
        view: recordView,
        page: recordPage,
        limit: RECORD_PAGE_SIZE,
      });
      setRecords(res.data || []);
      setRecordTotal(res.total);
      setSummary(res.summary);
    } catch (err: any) {
      setError(err?.message || 'Failed to load offboarding records.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, recordView, recordPage]);

  useEffect(() => {
    void loadOffboardings();
  }, [loadOffboardings]);

  useEffect(() => {
    setRecordPage(1);
  }, [statusFilter, recordView]);

  // Debounced employee search for HR initiating offboarding or termination
  useEffect(() => {
    if (!modalOpen || !isHr) return;
    const q = empQuery.trim();
    if (!q) {
      setEmpResults([]);
      setEmpLoading(false);
      return;
    }
    let active = true;
    setEmpLoading(true);
    const timer = setTimeout(async () => {
      try {
        const list = await employeesApi.getAll({ search: q });
        if (active) setEmpResults(list || []);
      } catch {
        // ignore
      } finally {
        if (active) setEmpLoading(false);
      }
    }, 300);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [modalOpen, isHr, empQuery]);

  // The server already sent only this view's records (see recordView), one page at a time,
  // and counted every record in view for the number cards.
  const visibleRecords = records;
  const stats = summary;

  const openModal = (mode: 'RESIGNATION' | 'TERMINATION') => {
    setModalMode(mode);
    setFormError(null);
    setSelectedEmpId('');
    setEmpQuery('');
    setReason('');
    setHandoverNotes('');
    setResignationDate(new Date().toISOString().split('T')[0]);
    setModalOpen(true);
  };

  const submitModalAction = async () => {
    try {
      setSubmitting(true);
      if (modalMode === 'TERMINATION') {
        await offboardingApi.terminate({
          employeeId: selectedEmpId,
          effectiveDate: resignationDate,
          reason: reason.trim(),
        });
        notifySuccess('Employee terminated and termination email dispatched.');
      } else {
        await offboardingApi.initiate({
          employeeId: isHr ? selectedEmpId : undefined,
          resignationDate,
          reason: reason.trim(),
          handoverNotes: handoverNotes.trim() || undefined,
        });
        notifySuccess(
          isHr
            ? 'Offboarding request created. Accept it from the list to start the notice period.'
            : 'Resignation sent to HR. You will get a notification when HR accepts it, and your notice period starts then.',
        );
      }
      setModalOpen(false);
      await loadOffboardings();
    } catch (err: any) {
      const msg = err?.message || 'Operation failed.';
      setFormError(msg);
      notifyError(err, msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitModal = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (isHr && !selectedEmpId) {
      setFormError('Please search and select an employee.');
      return;
    }
    if (!reason.trim()) {
      setFormError(
        modalMode === 'TERMINATION'
          ? 'Please enter the termination reason.'
          : 'Please enter a reason for resignation.',
      );
      return;
    }

    if (modalMode === 'TERMINATION') {
      setConfirmDialog({
        title: 'Confirm Employee Termination',
        message:
          'Terminate this employee immediately? Their portal access will be revoked and a termination email will be sent directly to them.',
        confirmLabel: 'Terminate Employee',
        tone: 'danger',
        onConfirm: submitModalAction,
      });
      return;
    }

    await submitModalAction();
  };

  const handleApprove = (rec: OffboardingRecord) => {
    if (busyId) return;
    setConfirmDialog({
      title: 'Accept Resignation',
      message: `Accept ${rec.user.name}'s resignation and start the 30-day notice period?`,
      confirmLabel: 'Accept & Start Notice',
      tone: 'primary',
      onConfirm: async () => {
        try {
          setBusyId(rec.id);
          await offboardingApi.approve(rec.id);
          notifySuccess(`Resignation accepted for ${rec.user.name}. Their notice period has started, and they have been informed by email and in the portal.`);
          await loadOffboardings();
        } catch (err: any) {
          notifyError(err, 'Failed to approve resignation.');
        } finally {
          setBusyId(null);
        }
      },
    });
  };

  const handleSaveLwd = async (e: FormEvent) => {
    e.preventDefault();
    if (!lwdModalRecord || !overrideLwd) return;
    try {
      setBusyId(lwdModalRecord.id);
      await offboardingApi.approve(lwdModalRecord.id, {
        lastWorkingDay: overrideLwd,
        earlyReleaseRemarks: earlyRemarks.trim() || undefined,
      });
      setLwdModalRecord(null);
      notifySuccess('Last Working Day updated successfully.');
      await loadOffboardings();
    } catch (err: any) {
      notifyError(err, 'Failed to update Last Working Day.');
    } finally {
      setBusyId(null);
    }
  };

  const toggleAssetCheck = (recordId: string, assetId: string) => {
    setCheckedAssetsByRecord((prev) => {
      const current = prev[recordId] ?? {};
      return {
        ...prev,
        [recordId]: {
          ...current,
          [assetId]: !current[assetId],
        },
      };
    });
  };

  const handleToggleNoc = async (
    rec: OffboardingRecord,
    checkpoint: NocCheckpointType,
    currentStatus: NocStatus,
  ) => {
    if (busyId) return;
    const nextStatus: NocStatus = currentStatus === 'CLEARED' ? 'PENDING' : 'CLEARED';
    const label = checkpoint === 'ASSETS' ? 'Assets Return & Clearance' : 'Experience Letter';

    let verifiedAssetIds: string[] | undefined;
    if (checkpoint === 'ASSETS' && nextStatus === 'CLEARED') {
      const assigned = rec.assignedAssets ?? [];
      if (assigned.length > 0) {
        const checkedMap = checkedAssetsByRecord[rec.id] ?? {};
        verifiedAssetIds = assigned.filter((a) => Boolean(checkedMap[a.id])).map((a) => a.id);
        if (verifiedAssetIds.length !== assigned.length) {
          notifyError('Please manually check all assigned assets one by one before marking completed.');
          return;
        }
      }
    }

    try {
      setBusyId(`${rec.id}-${checkpoint}`);
      await offboardingApi.updateNoc(rec.id, {
        checkpoint,
        status: nextStatus,
        verifiedAssetIds,
      });
      if (checkpoint === 'ASSETS' && nextStatus === 'CLEARED') {
        setCheckedAssetsByRecord((prev) => {
          const next = { ...prev };
          delete next[rec.id];
          return next;
        });
        setAssetCheckModalRecord(null);
      }
      notifySuccess(
        nextStatus === 'CLEARED'
          ? checkpoint === 'ASSETS' && (rec.assignedAssets?.length ?? 0) > 0
            ? `${label} completed and ${rec.assignedAssets?.length} asset(s) marked unassigned.`
            : `${label} marked as completed.`
          : `${label} reverted to pending.`,
      );
      await loadOffboardings();
    } catch (err: any) {
      notifyError(err, 'Failed to update clearance.');
    } finally {
      setBusyId(null);
    }
  };

  const handleComplete = (rec: OffboardingRecord) => {
    if (busyId) return;
    setConfirmDialog({
      title: 'Complete Offboarding',
      message: `Complete offboarding for ${rec.user.name}? They will retain 7-day portal access (Official Letters tab only) to download their letters and receive an email notification, after which their account becomes INACTIVE.`,
      confirmLabel: 'Complete Offboarding',
      tone: 'success',
      onConfirm: async () => {
        try {
          setBusyId(rec.id);
          await offboardingApi.complete(rec.id);
          notifySuccess(
            `Offboarding completed for ${rec.user.name}. 7-day letter portal access email sent.`,
          );
          await loadOffboardings();
        } catch (err: any) {
          notifyError(err, 'Failed to complete offboarding.');
        } finally {
          setBusyId(null);
        }
      },
    });
  };

  const handleWithdraw = (rec: OffboardingRecord) => {
    if (busyId) return;
    setConfirmDialog({
      title: 'Withdraw Resignation',
      message: `Withdraw resignation request for ${rec.user.name}?`,
      confirmLabel: 'Withdraw Request',
      tone: 'danger',
      onConfirm: async () => {
        try {
          setBusyId(rec.id);
          await offboardingApi.withdraw(rec.id);
          notifySuccess(`Resignation withdrawn for ${rec.user.name}.`);
          await loadOffboardings();
        } catch (err: any) {
          notifyError(err, 'Failed to withdraw resignation.');
        } finally {
          setBusyId(null);
        }
      },
    });
  };

  const handleIssueExperienceLetter = (rec: OffboardingRecord) => {
    navigate('/letters', {
      state: {
        prefillExperienceFromOffboarding: {
          fromOffboarding: true,
          employeeId: rec.employee.id,
          employeeCode: rec.user.employeeId,
          recipientName: rec.user.name,
          recipientEmail: rec.user.email,
          recipientPhone: rec.user.phone || '',
          designation: rec.employee.jobTitle || 'Employee',
          department: rec.employee.department?.name || 'SALES',
          joiningDate: rec.employee.hireDate
            ? new Date(rec.employee.hireDate).toISOString().split('T')[0]
            : '',
          relievingDate: new Date(rec.lastWorkingDay).toISOString().split('T')[0],
        },
      },
    });
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-lg bg-[#072b53] text-amber-400 shadow-sm">
              <UserX className="w-5 h-5" />
            </span>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white">
              Offboarding &amp; NOC Clearance
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {isHr || isTlPortal
              ? '30-day notice period, direct HR termination, Assets clearance, and Experience Letter release.'
              : 'Use this page only if you decide to resign. Your last working day is 30 days after the resignation date.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 [&>button]:flex-1 sm:[&>button]:flex-none [&>button]:justify-center [&>button]:whitespace-nowrap">
          <button
            type="button"
            disabled={refreshing || loading}
            onClick={() => void refresh()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-60"
            title="Refresh Offboarding Records"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing || loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {isHr && (
            <button
              type="button"
              onClick={() => openModal('TERMINATION')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-sm cursor-pointer"
            >
              <AlertTriangle className="w-4 h-4" />
              Terminate Employee
            </button>
          )}
          {!isHr && !isTlPortal && (
            <button
              type="button"
              onClick={() => openModal('RESIGNATION')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#072b53] hover:bg-[#0a3869] text-white text-xs font-bold shadow-sm cursor-pointer"
            >
              <Plus className="w-4 h-4 text-amber-400" />
              Submit Resignation
            </button>
          )}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        <div className="animate-card-enter bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-3 sm:p-4 min-w-0 flex flex-col justify-between">
          <div className="text-[9.5px] sm:text-[11px] leading-tight font-bold uppercase sm:tracking-wider text-slate-400">
            Pending HR Approval
          </div>
          <div className="text-xl sm:text-2xl font-black text-amber-600 mt-1.5 sm:mt-1">
            {loading ? <span className="inline-block h-7 w-10 rounded skeleton-shimmer" /> : <CountUp value={stats.pending} />}
          </div>
        </div>
        <div className="animate-card-enter bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-3 sm:p-4 min-w-0 flex flex-col justify-between">
          <div className="text-[9.5px] sm:text-[11px] leading-tight font-bold uppercase sm:tracking-wider text-slate-400">
            In 30-Day Notice Period
          </div>
          <div className="text-xl sm:text-2xl font-black text-[#072b53] dark:text-sky-400 mt-1.5 sm:mt-1">
            {loading ? <span className="inline-block h-7 w-10 rounded skeleton-shimmer" /> : <CountUp value={stats.inNotice} />}
          </div>
        </div>
        <div className="animate-card-enter bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-3 sm:p-4 min-w-0 flex flex-col justify-between">
          <div className="text-[9.5px] sm:text-[11px] leading-tight font-bold uppercase sm:tracking-wider text-slate-400">
            Completed / Terminated
          </div>
          <div className="text-xl sm:text-2xl font-black text-emerald-600 mt-1.5 sm:mt-1">
            {loading ? <span className="inline-block h-7 w-10 rounded skeleton-shimmer" /> : <CountUp value={stats.completed} />}
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex items-center gap-2 overflow-x-auto sm:flex-wrap -mx-3 px-3 sm:mx-0 sm:px-0 pb-0.5">
        {(
          [
            { key: 'ALL', label: 'All Requests' },
            { key: 'PENDING_APPROVAL', label: 'Pending Approval' },
            { key: 'IN_NOTICE', label: 'In Notice (30 Days)' },
            { key: 'COMPLETED', label: 'Completed / Terminated' },
            { key: 'WITHDRAWN', label: 'Withdrawn' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setStatusFilter(tab.key)}
            className={`shrink-0 whitespace-nowrap px-3 sm:px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              statusFilter === tab.key
                ? 'bg-[#072b53] text-white'
                : 'bg-white dark:bg-[#0f172a] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Offboarding Cards */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="animate-card-enter rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] p-5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <div className="h-4 w-44 rounded skeleton-shimmer" />
                <div className="h-5 w-24 rounded-full skeleton-shimmer" />
              </div>
              <div className="h-3 w-full max-w-72 rounded skeleton-shimmer" />
            </div>
          ))}
        </div>
      ) : visibleRecords.length === 0 ? (
        <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-12 text-center space-y-2">
          <LogOut className="w-8 h-8 text-slate-300 mx-auto" />
          <div className="text-sm font-bold text-slate-800 dark:text-white">
            No Offboarding Records Found
          </div>
          <p className="text-xs text-slate-500">
            {isHr
              ? 'Use "Initiate Offboarding" for 30-day notice or "Terminate Employee" for immediate termination.'
              : 'You have no resignation request. Click "Submit Resignation" only if you decide to leave the company.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {visibleRecords.map((rec) => {
            const daysLeft = getDaysRemaining(rec.lastWorkingDay);
            const isTermination = rec.offboardingType === 'TERMINATION';
            const assetsCleared = rec.assetsNocStatus === 'CLEARED';
            const experienceCleared = rec.hrNocStatus === 'CLEARED';
            const bothCleared = assetsCleared && experienceCleared;
            const isLastDayOrPast = !isTermination && rec.status === 'IN_NOTICE' && daysLeft <= 0;

            return (
              <div
                key={rec.id}
                className="bg-white dark:bg-[#0f172a] rounded-xl border border-slate-200/80 dark:border-slate-800 p-3.5 sm:p-5 shadow-xs space-y-3 min-w-0"
              >
                {/* Header: chips, name, one meta line, then the dates inline */}
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[10.5px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[#072b53] dark:text-amber-400">
                      {rec.user.employeeId}
                    </span>
                    {isTermination && (
                      <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded-full bg-rose-600 text-white">
                        Terminated
                      </span>
                    )}
                    <span
                      className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded-full border ${
                        rec.status === 'COMPLETED'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : rec.status === 'IN_NOTICE'
                          ? 'bg-sky-50 text-sky-700 border-sky-200'
                          : rec.status === 'PENDING_APPROVAL'
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                    >
                      {rec.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white break-words">
                    {rec.user.name}
                  </h2>
                  <p className="text-[11px] text-slate-500 truncate">
                    {rec.employee.jobTitle || 'Staff'} &bull; {rec.employee.department?.name || 'General'} &bull;{' '}
                    {rec.user.email}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      {isTermination ? 'Effective' : 'Resigned'}{' '}
                      <strong className="text-slate-800 dark:text-slate-200">{formatDate(rec.resignationDate)}</strong>
                    </span>
                    {!isTermination && (
                      <span>
                        Last day{' '}
                        <strong className="text-[#072b53] dark:text-amber-400">{formatDate(rec.lastWorkingDay)}</strong>
                      </span>
                    )}
                    {rec.status === 'IN_NOTICE' && (
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-bold border ${
                          daysLeft <= 0
                            ? 'bg-rose-600 text-white border-rose-700'
                            : daysLeft <= 5
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        <Clock className="w-3 h-3" />
                        {daysLeft > 0
                          ? `${daysLeft} days left (${rec.noticePeriodDays}d notice)`
                          : 'Last day reached'}
                      </span>
                    )}
                  </div>
                </div>

                {/* Last Working Day Banner for HR & Employee */}
                {isLastDayOrPast && (
                  <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold flex items-start sm:items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
                    <span>
                      Notice period completed! Both employee and HR must complete the final procedure today:
                      <strong> (1) Assets Return</strong> &amp; <strong>(2) Experience &amp; Relieving Letter</strong>.
                    </span>
                  </div>
                )}

                {/* Reason & notes: a slim quote with an accent bar */}
                <div className="border-l-2 border-slate-300 dark:border-slate-600 pl-2.5 text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5 break-words">
                  <div>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">Reason: </span>
                    {rec.reason}
                  </div>
                  {rec.handoverNotes && (
                    <div>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">Handover: </span>
                      {rec.handoverNotes}
                    </div>
                  )}
                  {rec.earlyReleaseRemarks && (
                    <div className="text-amber-700 dark:text-amber-400">
                      <span className="font-semibold">LWD note: </span>
                      {rec.earlyReleaseRemarks}
                    </div>
                  )}
                </div>

                {/* 2-Thing Procedure Grid: 1. Assets & 2. Experience Letter (for both Resignation & Termination) */}
                {(rec.status === 'IN_NOTICE' || rec.status === 'COMPLETED') && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {CHECKPOINTS.map((cp) => {
                      const cpStatus = rec[cp.statusField] as NocStatus;
                      const clearedBy = rec[cp.byField] as string | null;
                      const cpRemarks = rec[cp.remarksField] as string | null;
                      const isCleared = cpStatus === 'CLEARED';

                      return (
                        <div
                          key={cp.key}
                          className={`p-3 rounded-xl border text-xs flex flex-col gap-2.5 [&>button]:mt-auto transition-colors ${
                            isCleared
                              ? 'bg-emerald-50/70 border-emerald-200/80 dark:bg-emerald-950/20 dark:border-emerald-900/60'
                              : 'bg-amber-50/50 border-amber-200/80 dark:bg-amber-950/10 dark:border-amber-900/50'
                          }`}
                        >
                          {/* Checkpoint: icon in a circle, title + status pill, who cleared it and the note */}
                          <div className="flex items-start gap-3">
                            <span
                              className={`shrink-0 w-8 h-8 rounded-full flex items-center justify-center ${
                                isCleared
                                  ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-600/30'
                                  : 'bg-amber-100 text-amber-600 dark:bg-amber-900/40 dark:text-amber-400'
                              }`}
                            >
                              {isCleared ? <CheckCircle2 className="w-4 h-4" /> : <Clock className="w-4 h-4" />}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[13px] font-bold text-slate-900 dark:text-white">
                                  {cp.label.replace(/^\d+\.\s*/, '')}
                                </span>
                                <span
                                  className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide ${
                                    isCleared
                                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300'
                                      : 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                                  }`}
                                >
                                  {isCleared ? 'Done' : 'Pending'}
                                </span>
                              </div>
                              <p
                                className={`mt-0.5 text-[11px] ${
                                  isCleared ? 'text-emerald-800/80 dark:text-emerald-300/80' : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {clearedBy ? (
                                  <>
                                    Cleared by <span className="font-semibold">{clearedBy}</span>
                                  </>
                                ) : (
                                  cp.desc
                                )}
                              </p>
                              {cpRemarks && (
                                <p className="mt-1.5 px-2 py-1 rounded-md bg-white/70 dark:bg-slate-900/50 text-[10.5px] text-slate-500 dark:text-slate-400 italic line-clamp-2 break-words">
                                  &ldquo;{cpRemarks}&rdquo;
                                </p>
                              )}
                            </div>
                          </div>

                          {cp.key === 'ASSETS' && canUpdateNoc && rec.status === 'IN_NOTICE' && (
                            !isCleared && (rec.assignedAssets?.length ?? 0) > 0 ? (
                              <button
                                type="button"
                                onClick={() => setAssetCheckModalRecord(rec)}
                                className="w-full py-1.5 rounded-lg text-[11px] font-bold bg-[#072b53] hover:bg-[#0a3869] text-white transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5"
                              >
                                <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                                Assets Assigned ({rec.assignedAssets?.length ?? 0})
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={busyId === `${rec.id}-${cp.key}`}
                                onClick={() => void handleToggleNoc(rec, cp.key, cpStatus)}
                                className={`w-full py-1.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                                  isCleared
                                    ? 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                                    : 'bg-[#072b53] hover:bg-[#0a3869] text-white'
                                }`}
                              >
                                {busyId === `${rec.id}-${cp.key}`
                                  ? 'Updating...'
                                  : isCleared
                                  ? 'Mark Pending'
                                  : 'Mark Completed'}
                              </button>
                            )
                          )}

                          {cp.key === 'EXPERIENCE_LETTER' && isHr && !isCleared && rec.status === 'IN_NOTICE' && (
                            <button
                              type="button"
                              onClick={() => handleIssueExperienceLetter(rec)}
                              className="w-full py-1.5 rounded-lg text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5"
                            >
                              <FileCheck className="w-3.5 h-3.5" />
                              Issue Experience Letter
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Action Footer */}
                <div className="flex flex-wrap items-center justify-end gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800 empty:hidden [&>button]:flex-1 sm:[&>button]:flex-none [&>button]:justify-center [&>button]:whitespace-nowrap">
                  {isHr && rec.status === 'PENDING_APPROVAL' && (
                    <button
                      type="button"
                      disabled={busyId === rec.id}
                      onClick={() => void handleApprove(rec)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span className="sm:hidden">Accept Resignation</span>
                      <span className="hidden sm:inline">Accept Resignation (30-Day Notice)</span>
                    </button>
                  )}

                  {isHr && !isTermination && (rec.status === 'PENDING_APPROVAL' || rec.status === 'IN_NOTICE') && (
                    <button
                      type="button"
                      onClick={() => {
                        setLwdModalRecord(rec);
                        setOverrideLwd(new Date(rec.lastWorkingDay).toISOString().split('T')[0]);
                        setEarlyRemarks(rec.earlyReleaseRemarks || '');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 cursor-pointer"
                    >
                      <Calendar className="w-3.5 h-3.5" />
                      <span className="sm:hidden">Adjust LWD</span>
                      <span className="hidden sm:inline">Adjust LWD (Early Release)</span>
                    </button>
                  )}

                  {((isHr && (rec.status === 'PENDING_APPROVAL' || rec.status === 'IN_NOTICE')) ||
                    (!isHr && rec.status === 'PENDING_APPROVAL')) && (
                    <button
                      type="button"
                      disabled={busyId === rec.id}
                      onClick={() => void handleWithdraw(rec)}
                      className="inline-flex px-3 py-1.5 rounded-lg border border-rose-200 sm:border-transparent text-xs font-semibold text-rose-600 hover:bg-rose-50 cursor-pointer"
                    >
                      Withdraw
                    </button>
                  )}

                  {isHr && rec.status === 'IN_NOTICE' && (
                    <button
                      type="button"
                      disabled={!bothCleared || busyId === rec.id}
                      onClick={() => void handleComplete(rec)}
                      title={
                        bothCleared
                          ? 'Complete offboarding (1-day portal access remains for letter downloads)'
                          : 'Clear Assets & issue/email Experience Letter first'
                      }
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#072b53] hover:bg-[#0a3869] disabled:opacity-40 text-white text-xs font-bold cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                      {busyId === rec.id ? 'Completing...' : 'Complete Offboarding'}
                    </button>
                  )}

                  {rec.status === 'COMPLETED' && (
                    <span className="w-full inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      Offboarding completed
                      {portalAccessNote(rec.completedAt) && (
                        <span className="font-normal text-slate-500 dark:text-slate-400">
                          · {portalAccessNote(rec.completedAt)}
                        </span>
                      )}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
          <Pagination
            total={recordTotal}
            page={recordPage}
            pageSize={RECORD_PAGE_SIZE}
            onPageChange={setRecordPage}
          />
        </div>
      )}

      {/* Initiate Offboarding / Terminate Employee Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-[#0f172a] rounded-none sm:rounded-lg border-0 sm:border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-lg h-dvh sm:h-auto sm:max-h-[92vh] flex flex-col overflow-hidden">
            <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-start sm:items-center gap-2 min-w-0">
                {modalMode === 'TERMINATION' && (
                  <AlertTriangle className="w-4 h-4 text-rose-600" />
                )}
                <span>
                  {modalMode === 'TERMINATION'
                    ? 'Terminate Employee (Immediate + Email Notice)'
                    : isHr
                    ? 'Initiate Employee Offboarding (30-Day Notice)'
                    : 'Submit Resignation (30-Day Notice)'}
                </span>
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close"
                className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmitModal(e)} className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-6 space-y-4">
              {formError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">
                  {formError}
                </div>
              )}

              {isHr && (
                <div className="relative space-y-1.5">
                  <label className="block text-[11px] font-bold uppercase text-slate-600 dark:text-slate-300">
                    Search Employee (ID or Name) *
                  </label>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={empQuery}
                      onFocus={() => setEmpDropdownOpen(true)}
                      onBlur={() => setTimeout(() => setEmpDropdownOpen(false), 180)}
                      onChange={(e) => {
                        setEmpQuery(e.target.value);
                        setSelectedEmpId('');
                        setEmpDropdownOpen(true);
                      }}
                      placeholder="Type Employee ID (e.g. MNA001) or Name..."
                      className="w-full pl-8 pr-8 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white"
                    />
                    {empLoading && (
                      <Loader2 className="w-3.5 h-3.5 text-slate-400 animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
                    )}
                  </div>
                  {empDropdownOpen && empQuery.trim().length > 0 && (
                    <div className="absolute left-0 right-0 z-20 max-h-44 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg divide-y divide-slate-100 dark:divide-slate-800">
                      {empResults.length === 0 ? (
                        <div className="px-3 py-2 text-[11px] text-slate-500">
                          {empLoading ? 'Searching...' : 'No matching employees found.'}
                        </div>
                      ) : (
                        empResults.slice(0, 12).map((emp) => (
                          <button
                            key={emp.id}
                            type="button"
                            onMouseDown={() => {
                              setSelectedEmpId(emp.id);
                              setEmpQuery(`${emp.user.employeeId} — ${emp.user.name}`);
                              setEmpDropdownOpen(false);
                            }}
                            className="w-full text-left px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <div className="text-xs font-bold text-slate-900 dark:text-white">
                              {emp.user.employeeId} &bull; {emp.user.name}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {emp.jobTitle || 'Staff'} &bull; {emp.user.email}
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className={modalMode === 'TERMINATION' ? '' : 'grid grid-cols-1 sm:grid-cols-2 gap-3'}>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-600 dark:text-slate-300 mb-1">
                    {modalMode === 'TERMINATION' ? 'Termination Effective Date *' : 'Resignation Date *'}
                  </label>
                  <input
                    type="date"
                    required
                    min={
                      modalMode === 'RESIGNATION'
                        ? new Date().toISOString().split('T')[0]
                        : undefined
                    }
                    value={resignationDate}
                    onChange={(e) => setResignationDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                  />
                </div>
                {modalMode === 'RESIGNATION' && (
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-600 dark:text-slate-300 mb-1">
                      Last Working Day (+30 Days)
                    </label>
                    <input
                      type="date"
                      disabled
                      value={addDaysISO(resignationDate, 30)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800 text-xs font-bold text-[#072b53] dark:text-amber-400"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-600 dark:text-slate-300 mb-1">
                  {modalMode === 'TERMINATION'
                    ? 'Termination Reason (Included in Email to Employee) *'
                    : 'Reason *'}
                </label>
                <textarea
                  rows={2}
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={
                    modalMode === 'TERMINATION'
                      ? 'State clear reason for termination...'
                      : 'Reason for resignation...'
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                />
              </div>

              {modalMode === 'RESIGNATION' && (
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-600 dark:text-slate-300 mb-1">
                    Handover Notes (Optional)
                  </label>
                  <textarea
                    rows={2}
                    value={handoverNotes}
                    onChange={(e) => setHandoverNotes(e.target.value)}
                    placeholder="Pending tasks, client handover details..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                  />
                </div>
              )}

              <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className={`px-5 py-2 rounded-lg disabled:opacity-50 text-white text-xs font-bold cursor-pointer ${
                    modalMode === 'TERMINATION'
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : 'bg-[#072b53] hover:bg-[#0a3869]'
                  }`}
                >
                  {submitting
                    ? 'Processing...'
                    : modalMode === 'TERMINATION'
                    ? 'Terminate & Send Email'
                    : isHr
                    ? 'Start 30-Day Notice'
                    : 'Submit Resignation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Verify Returned Assets Modal */}
      {assetCheckModalRecord && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-[#0f172a] rounded-t-xl sm:rounded-lg border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden">
            <div className="px-4 sm:px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Verify Returned Assets &mdash; {assetCheckModalRecord.user.name}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Manually check each asset one by one before marking completed. Checked assets will be unassigned.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssetCheckModalRecord(null)}
                aria-label="Close"
                className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 sm:p-6 space-y-3 flex-1 min-h-0 overflow-y-auto sm:max-h-[60vh]">
              <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <span>Assigned Assets ({assetCheckModalRecord.assignedAssets?.length ?? 0})</span>
                <span>
                  {
                    (assetCheckModalRecord.assignedAssets ?? []).filter(
                      (a) => checkedAssetsByRecord[assetCheckModalRecord.id]?.[a.id],
                    ).length
                  }
                  /{assetCheckModalRecord.assignedAssets?.length ?? 0} checked
                </span>
              </div>
              <div className="space-y-2">
                {(assetCheckModalRecord.assignedAssets ?? []).map((asset) => {
                  const checked = Boolean(
                    checkedAssetsByRecord[assetCheckModalRecord.id]?.[asset.id],
                  );
                  return (
                    <label
                      key={asset.id}
                      className={`flex items-start gap-3 p-3 rounded-lg border text-xs cursor-pointer transition-colors ${
                        checked
                          ? 'bg-emerald-50/70 border-emerald-300 text-emerald-950'
                          : 'bg-slate-50/70 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100/70'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleAssetCheck(assetCheckModalRecord.id, asset.id)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#072b53] focus:ring-[#072b53]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-xs text-amber-800 break-all">
                            {asset.assetTag}
                          </span>
                          <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-200/70 text-slate-700">
                            {asset.assetType}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 break-words">
                          {asset.laptopBrand} {asset.model} &bull; SN: {asset.serialNumber}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
            <div className="px-4 sm:px-6 py-3 sm:py-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 flex items-center justify-end gap-2 shrink-0 [&>button]:flex-1 sm:[&>button]:flex-none">
              <button
                type="button"
                onClick={() => setAssetCheckModalRecord(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  busyId === `${assetCheckModalRecord.id}-ASSETS` ||
                  (assetCheckModalRecord.assignedAssets ?? []).some(
                    (a) => !checkedAssetsByRecord[assetCheckModalRecord.id]?.[a.id],
                  )
                }
                onClick={() =>
                  void handleToggleNoc(
                    assetCheckModalRecord,
                    'ASSETS',
                    assetCheckModalRecord.assetsNocStatus,
                  )
                }
                className="px-4 py-2 rounded-lg bg-[#072b53] hover:bg-[#0a3869] disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold cursor-pointer"
              >
                {busyId === `${assetCheckModalRecord.id}-ASSETS`
                  ? 'Updating...'
                  : 'Mark Completed'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Early Release / Adjust LWD Modal */}
      {lwdModalRecord && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/60 backdrop-blur-xs">
          <form
            onSubmit={(e) => void handleSaveLwd(e)}
            className="bg-white dark:bg-[#0f172a] rounded-t-xl sm:rounded-lg border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-md max-h-[90dvh] overflow-y-auto p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-6 space-y-4"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Adjust Last Working Day — {lwdModalRecord.user.name}
            </h3>
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">
                New Last Working Day *
              </label>
              <input
                type="date"
                required
                min={lwdModalRecord.resignationDate.split('T')[0]}
                max={addDaysISO(lwdModalRecord.resignationDate, 30)}
                value={overrideLwd}
                onChange={(e) => setOverrideLwd(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">
                Early Release / Buyout Remarks
              </label>
              <textarea
                rows={2}
                value={earlyRemarks}
                onChange={(e) => setEarlyRemarks(e.target.value)}
                placeholder="e.g. Early release approved by Management..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 [&>button]:flex-1 sm:[&>button]:flex-none">
              <button
                type="button"
                onClick={() => setLwdModalRecord(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === lwdModalRecord.id}
                className="px-4 py-2 rounded-lg bg-[#072b53] text-white text-xs font-bold cursor-pointer"
              >
                Save LWD
              </button>
            </div>
          </form>
        </div>
      )}
      {confirmDialog && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-[#0f172a] rounded-t-xl sm:rounded-lg border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-md p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              {confirmDialog.title}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {confirmDialog.message}
            </p>
            <div className="flex justify-end gap-2 pt-1 [&>button]:flex-1 sm:[&>button]:flex-none">
              <button
                type="button"
                onClick={() => setConfirmDialog(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const action = confirmDialog.onConfirm;
                  setConfirmDialog(null);
                  await action();
                }}
                className={`px-4 py-2 rounded-lg text-white text-xs font-bold cursor-pointer ${
                  confirmDialog.tone === 'danger'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : confirmDialog.tone === 'success'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-[#072b53] hover:bg-[#0a3a70]'
                }`}
              >
                {confirmDialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
