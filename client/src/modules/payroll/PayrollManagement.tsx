import { TableSkeleton } from '../../components/ui/TableSkeleton';
import { CountUp } from '../../components/ui/CountUp';
import { Pagination } from '../../components/ui/Pagination';
import { SelectDropdown } from '../../components/ui/SelectDropdown';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useRefresh } from '../../components/ui/useRefresh';
import {
  CheckCircle2,
  CreditCard,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileText,
  IndianRupee,
  Lock,
  Play,
  Printer,
  RefreshCw,
  Search,
  Users,
  X,
} from 'lucide-react';
import { notifyError, notifySuccess } from '../../services/toast';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { useAuth } from '../auth';
import { downloadPayslipFile, buildPayslipHtml } from './downloadPayslip';
import { exportPayrollRunToExcel } from './exportPayrollExcel';
import { payrollApi } from './payroll.api';
import type { PayrollRunDetail, PayrollRunSummary, PayslipItem } from './types';

const MONTHS = [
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

/** Payslips per page; each page is fetched from the server. */
const PAYSLIP_PAGE_SIZE = 10;

function formatINR(amount: number) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

function statusBadge(status: PayrollRunSummary['status']) {
  if (status === 'PAID') {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  if (status === 'LOCKED') {
    return 'bg-indigo-50 text-indigo-700 border-indigo-200';
  }
  return 'bg-amber-50 text-amber-700 border-amber-200';
}

export function PayrollManagement() {
  const { user, hasPermission } = useAuth();
  const now = new Date();

  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());

  const [runs, setRuns] = useState<PayrollRunSummary[]>([]);
  const [activeRun, setActiveRun] = useState<PayrollRunDetail | null>(null);
  const [payslipPage, setPayslipPage] = useState(1);
  const [payslipQuery, setPayslipQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const { refreshing, refresh } = useRefresh(() => loadRuns(activeRun?.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Edit adjustment modal (DRAFT only)
  const [editingSlip, setEditingSlip] = useState<PayslipItem | null>(null);
  const [editForm, setEditForm] = useState({
    bonus: '0',
    otherDeductions: '0',
    lopDays: '0',
    remarks: '',
  });

  // Payslip preview modal
  const [previewSlip, setPreviewSlip] = useState<PayslipItem | null>(null);

  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const canExportExcel = user?.role === 'SUPER_ADMIN' || user?.role === 'HR_ADMIN';
  const canEditSalaries = isSuperAdmin || hasPermission('payroll:salary_manage');

  // The server sends one page of payslips at a time. `shownView` is the run, page and
  // search on screen; `requestSeq` drops answers that arrive after a newer request.
  const shownView = useRef({ runId: '', page: 1, search: '' });
  const requestSeq = useRef(0);
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [pageLoading, setPageLoading] = useState(false);

  const showRunPage = useCallback(async (runId: string, page: number, search: string) => {
    const seq = ++requestSeq.current;
    const detail = await payrollApi.getRun(runId, {
      page,
      pageSize: PAYSLIP_PAGE_SIZE,
      search: search || undefined,
    });
    if (seq !== requestSeq.current) return null;
    shownView.current = { runId, page, search };
    setActiveRun(detail);
    return detail;
  }, []);

  const loadRuns = useCallback(
    async (preferRunId?: string) => {
      setLoading(true);
      setError(null);
      try {
        const list = await payrollApi.listRuns();
        setRuns(list);

        const targetId =
          preferRunId ??
          list.find((r) => r.month === month && r.year === year)?.id ??
          list[0]?.id;

        if (targetId) {
          // Reloading the run on screen keeps its page; another run starts at page 1.
          const view = shownView.current;
          const page = view.runId === targetId ? view.page : 1;
          setPayslipPage(page);
          const detail = await showRunPage(targetId, page, view.search);
          if (detail) {
            setMonth(detail.month);
            setYear(detail.year);
          }
        } else {
          setActiveRun(null);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load payroll runs';
        setError(msg);
        notifyError(msg);
      } finally {
        setLoading(false);
      }
    },
    [month, year, showRunPage],
  );

  useEffect(() => {
    void loadRuns();
  }, []);

  // Search on the server once typing pauses.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(payslipQuery.trim()), 300);
    return () => clearTimeout(timer);
  }, [payslipQuery]);

  // Fetch the page the pager or the search asks for, unless it is already on screen.
  const activeRunId = activeRun?.id;
  useEffect(() => {
    if (!activeRunId) return;
    const view = shownView.current;
    if (view.runId === activeRunId && view.page === payslipPage && view.search === debouncedQuery) {
      return;
    }
    setPageLoading(true);
    showRunPage(activeRunId, payslipPage, debouncedQuery)
      .catch((err) => notifyError(err instanceof Error ? err.message : 'Failed to load payslips'))
      .finally(() => setPageLoading(false));
  }, [activeRunId, payslipPage, debouncedQuery, showRunPage]);

  const handleSelectMonthYear = async (nextMonth: number, nextYear: number) => {
    setMonth(nextMonth);
    setYear(nextYear);
    setNotice(null);
    const match = runs.find((r) => r.month === nextMonth && r.year === nextYear);
    if (match) {
      setBusy(true);
      try {
        setPayslipPage(1);
        await showRunPage(match.id, 1, shownView.current.search);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load run details');
      } finally {
        setBusy(false);
      }
    } else {
      setActiveRun(null);
    }
  };

  const handleGenerate = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const detail = await payrollApi.generateRun({ month, year });
      await loadRuns(detail.id);
      const msg = `Draft payroll generated for ${MONTHS[month - 1]} ${year} (${detail.totalEmployees} employees).`;
      setNotice(msg);
      notifySuccess(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to generate payroll';
      setError(msg);
      notifyError(msg);
    } finally {
      setBusy(false);
    }
  };

  const [payrollConfirm, setPayrollConfirm] = useState<'LOCK' | 'PAID' | null>(null);

  const handleExportExcel = async () => {
    if (!activeRun) return;
    setBusy(true);
    try {
      // The screen holds one page; the workbook needs every payslip.
      const fullRun = await payrollApi.getRunForExport(activeRun.id);
      await exportPayrollRunToExcel(fullRun);
    } catch (err) {
      notifyError(err instanceof Error ? err.message : 'Failed to export payroll');
    } finally {
      setBusy(false);
    }
  };

  const handleLock = () => {
    if (!activeRun) return;
    setPayrollConfirm('LOCK');
  };

  const confirmLock = async () => {
    if (!activeRun) return;
    setPayrollConfirm(null);
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await payrollApi.lockRun(activeRun.id);
      await loadRuns(updated.id);
      const msg = `Payroll for ${MONTHS[updated.month - 1]} ${updated.year} is now LOCKED.`;
      setNotice(msg);
      notifySuccess(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to lock payroll run';
      setError(msg);
      notifyError(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleMarkPaid = () => {
    if (!activeRun) return;
    setPayrollConfirm('PAID');
  };

  const confirmMarkPaid = async () => {
    if (!activeRun) return;
    setPayrollConfirm(null);
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await payrollApi.markPaid(activeRun.id);
      await loadRuns(updated.id);
      const msg = `Payroll for ${MONTHS[updated.month - 1]} ${updated.year} marked as PAID.`;
      setNotice(msg);
      notifySuccess(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to mark payroll as paid';
      setError(msg);
      notifyError(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePortalVisibility = async () => {
    if (!activeRun) return;
    const nextVisible = !activeRun.isPayslipVisible;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await payrollApi.setVisibility(activeRun.id, nextVisible);
      await loadRuns(updated.id);
      const msg = nextVisible
        ? `Salary slips for ${MONTHS[updated.month - 1]} ${updated.year} are now visible for employee download in My Payslips.`
        : `Salary slips for ${MONTHS[updated.month - 1]} ${updated.year} are now hidden from the employee portal.`;
      setNotice(msg);
      notifySuccess(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update portal visibility';
      setError(msg);
      notifyError(msg);
    } finally {
      setBusy(false);
    }
  };

  const openEditModal = (slip: PayslipItem) => {
    setEditingSlip(slip);
    setEditForm({
      bonus: String(slip.bonus),
      otherDeductions: String(slip.otherDeductions),
      lopDays: String(slip.lopDays),
      remarks: slip.remarks ?? '',
    });
  };

  const handleSaveAdjustment = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingSlip || !activeRun) return;
    setBusy(true);
    setError(null);
    try {
      await payrollApi.updatePayslip(editingSlip.id, {
        bonus: Number(editForm.bonus) || 0,
        otherDeductions: Number(editForm.otherDeductions) || 0,
        lopDays: Number(editForm.lopDays) || 0,
        remarks: editForm.remarks.trim() || undefined,
      });
      setEditingSlip(null);
      const view = shownView.current;
      await showRunPage(activeRun.id, view.page, view.search);
      const msg = `Updated payslip adjustment for ${editingSlip.user.name}.`;
      setNotice(msg);
      notifySuccess(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update payslip adjustment';
      setError(msg);
      notifyError(msg);
    } finally {
      setBusy(false);
    }
  };

  // Shared by the phone cards and the desktop table.
  const renderSlipActions = (slip: PayslipItem) => (
    <>
      <button
        type="button"
        onClick={() => setPreviewSlip(slip)}
        className="px-2.5 py-1 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
      >
        Payslip
      </button>
      {activeRun?.status === 'DRAFT' && canEditSalaries && (
        <button
          type="button"
          onClick={() => openEditModal(slip)}
          className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 inline-flex items-center"
          title="Edit adjustment"
          aria-label="Edit adjustment"
        >
          <Edit3 className="w-3.5 h-3.5" />
        </button>
      )}
    </>
  );

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-lg bg-[#072b53] text-amber-400 shadow-sm">
              <IndianRupee className="w-5 h-5" />
            </span>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white">
              Payroll Engine &amp; Automated Payslips
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            DRAFT &rarr; LOCKED (SuperAdmin) &rarr; PAID state machine with attendance LOP deductions and HR/SuperAdmin portal release controls.
          </p>
        </div>

        <div className="grid grid-cols-[1fr_auto_auto] sm:flex sm:flex-wrap items-center gap-2 sm:gap-2.5">
          <button
            type="button"
            disabled={refreshing || loading}
            onClick={() => void refresh()}
            className="order-last col-span-3 sm:order-none sm:col-span-1 justify-center inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing || loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <SelectDropdown
            value={String(month)}
            onChange={(val) => void handleSelectMonthYear(Number(val), year)}
            className="w-full sm:w-36 min-w-0"
            options={MONTHS.map((label, idx) => ({ value: String(idx + 1), label }))}
          />

          <SelectDropdown
            value={String(year)}
            onChange={(val) => void handleSelectMonthYear(month, Number(val))}
            className="w-24"
            options={[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map((y) => ({
              value: String(y),
              label: String(y),
            }))}
          />

          {(!activeRun || activeRun.status === 'DRAFT') && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleGenerate()}
              className="whitespace-nowrap justify-center inline-flex items-center gap-1.5 px-3 sm:px-4 py-2 rounded-lg bg-[#072b53] hover:bg-[#051e3b] text-white text-xs font-semibold shadow-xs disabled:opacity-50"
            >
              {activeRun ? <RefreshCw className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span className="sm:hidden">{activeRun ? 'Recalculate' : 'Generate'}</span>
              <span className="hidden sm:inline">{activeRun ? 'Recalculate Draft' : 'Generate Draft Run'}</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium">
          {error}
        </div>
      )}

      {notice && (
        <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-medium">
          {notice}
        </div>
      )}

      {/* Active Run State Bar & KPIs */}
      {loading ? (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            {[
              'Employees',
              'Total Monthly Gross',
              'Total LOP & Deductions',
              'Total Net Payable',
            ].map((label) => (
              <div
                key={label}
                className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-3.5 sm:p-5 shadow-xs min-w-0"
              >
                <div className="text-[11px] sm:text-xs font-medium text-slate-500">{label}</div>
                <div className="mt-2 h-7 w-28 rounded skeleton-shimmer" />
              </div>
            ))}
          </div>
          <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <tbody>
                  <TableSkeleton rows={6} cols={10} />
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : !activeRun ? (
        <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-10 text-center space-y-3">
          <IndianRupee className="w-8 h-8 text-slate-300 mx-auto" />
          <div className="text-sm font-bold text-slate-800 dark:text-white">
            No Payroll Run for {MONTHS[month - 1]} {year}
          </div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Click <strong>Generate Draft Run</strong> above to compute salaries, LOP attendance deductions, and payslips for all active employees.
          </p>
        </div>
      ) : (
        <>
          {/* State Machine & Workflow Actions */}
          <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 shadow-xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <span className="text-xs font-bold text-slate-900 dark:text-white">
                {MONTHS[activeRun.month - 1]} {activeRun.year} Cycle
              </span>
              <span
                className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${statusBadge(
                  activeRun.status,
                )}`}
              >
                {activeRun.status}
              </span>
              <div className="w-full sm:w-auto flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                <span className={activeRun.status === 'DRAFT' ? 'font-bold text-slate-900' : ''}>
                  1. Draft
                </span>
                <span>&rarr;</span>
                <span className={activeRun.status === 'LOCKED' ? 'font-bold text-indigo-700' : ''}>
                  2. Locked (SuperAdmin)
                </span>
                <span>&rarr;</span>
                <span className={activeRun.status === 'PAID' ? 'font-bold text-emerald-700' : ''}>
                  3. Paid
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 [&>button]:flex-1 sm:[&>button]:flex-none [&>button]:justify-center [&>button]:whitespace-nowrap">
              {activeRun.status === 'DRAFT' && isSuperAdmin && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleLock()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  <Lock className="w-3.5 h-3.5" />
                  Lock Payroll
                </button>
              )}

              {activeRun.status === 'LOCKED' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleMarkPaid()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  Mark as Paid
                </button>
              )}

              {(activeRun.status === 'LOCKED' || activeRun.status === 'PAID') && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleTogglePortalVisibility()}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-semibold disabled:opacity-50 ${
                    activeRun.isPayslipVisible
                      ? 'border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800'
                      : 'border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
                  }`}
                >
                  {activeRun.isPayslipVisible ? (
                    <>
                      <EyeOff className="w-3.5 h-3.5" />
                      <span className="sm:hidden">Hide from Portal</span>
                      <span className="hidden sm:inline">Hide from Employee Portal</span>
                    </>
                  ) : (
                    <>
                      <Eye className="w-3.5 h-3.5" />
                      <span className="sm:hidden">Release to Portal</span>
                      <span className="hidden sm:inline">Release to Employee Portal</span>
                    </>
                  )}
                </button>
              )}

              {canExportExcel && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleExportExcel()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="sm:hidden">Excel</span>
                  <span className="hidden sm:inline">Download Excel (.xlsx)</span>
                </button>
              )}
            </div>
          </div>

          {/* KPI Summary Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-3.5 sm:p-5 shadow-xs min-w-0">
              <div className="flex items-center justify-between gap-2 text-[11px] sm:text-xs text-slate-500 font-semibold">
                <span>Employees</span>
                <Users className="w-4 h-4 text-slate-400" />
              </div>
              <div className="text-lg sm:text-2xl font-extrabold text-slate-900 dark:text-white mt-1.5 sm:mt-2 break-words">
                <CountUp value={activeRun.totalEmployees} />
              </div>
            </div>

            <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-3.5 sm:p-5 shadow-xs min-w-0">
              <div className="flex items-center justify-between gap-2 text-[11px] sm:text-xs text-slate-500 font-semibold">
                <span>Total Monthly Gross</span>
                <IndianRupee className="w-4 h-4 text-slate-400" />
              </div>
              <div className="text-lg sm:text-2xl font-extrabold text-slate-900 dark:text-white mt-1.5 sm:mt-2 break-words">
                <CountUp value={formatINR(activeRun.totalGross)} />
              </div>
            </div>

            <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-3.5 sm:p-5 shadow-xs min-w-0">
              <div className="flex items-center justify-between gap-2 text-[11px] sm:text-xs text-slate-500 font-semibold">
                <span>Total LOP &amp; Deductions</span>
                <FileText className="w-4 h-4 text-rose-500" />
              </div>
              <div className="text-lg sm:text-2xl font-extrabold text-rose-600 mt-1.5 sm:mt-2 break-words">
                <CountUp value={`-${formatINR(activeRun.totalDeductions)}`} />
              </div>
            </div>

            <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-3.5 sm:p-5 shadow-xs min-w-0">
              <div className="flex items-center justify-between gap-2 text-[11px] sm:text-xs text-slate-500 font-semibold">
                <span>Total Net Payable</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
              </div>
              <div className="text-lg sm:text-2xl font-extrabold text-emerald-700 mt-1.5 sm:mt-2 break-words">
                <CountUp value={formatINR(activeRun.totalNetPay)} />
              </div>
            </div>
          </div>

          {activeRun.status === 'DRAFT' && (activeRun.attendanceOutOfSync ?? 0) > 0 && (
            <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-3">
              <span>
                <strong>Attendance changed since this draft was generated.</strong>{' '}
                {activeRun.attendanceOutOfSync} payslip{activeRun.attendanceOutOfSync === 1 ? '' : 's'} no longer
                match the present / half-day / LOP days. Recalculate before locking.
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleGenerate()}
                className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Recalculate Draft
              </button>
            </div>
          )}

          {/* Payslips Table */}
          <div
            aria-busy={pageLoading}
            className={`bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden transition-opacity ${pageLoading ? 'opacity-60' : ''}`}
          >
            <div className="px-3 sm:px-4 py-3 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center gap-2 sm:gap-3">
              <div className="relative w-full sm:w-auto">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={payslipQuery}
                  onChange={(e) => {
                    setPayslipQuery(e.target.value);
                    setPayslipPage(1);
                  }}
                  placeholder="Search name, employee ID or role"
                  aria-label="Search payslips"
                  className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent outline-none focus:border-slate-400 w-full sm:w-64"
                />
              </div>
              {payslipQuery.trim() && (
                <span className="text-[11px] text-slate-500">
                  {activeRun.payslipsTotal} of {activeRun.totalEmployees} employees
                </span>
              )}
            </div>
            {/* Phone cards */}
            <div className="md:hidden p-2 space-y-2.5 bg-slate-50/70 dark:bg-slate-950/40">
              {activeRun.payslips.length === 0 && (
                <p className="py-8 text-center text-xs text-slate-500">
                  No employee matches &ldquo;{payslipQuery.trim()}&rdquo; in this run.
                </p>
              )}
              {activeRun.payslips
                .map((slip) => (
                  <div key={slip.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] shadow-xs overflow-hidden text-xs">
                    <div className="p-3 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-slate-900 dark:text-white">{slip.user.name}</span>
                          <span className="font-mono text-[10px] text-slate-500 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">
                            {slip.user.employeeId}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {slip.user.employee?.jobTitle ?? slip.user.role}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="text-[10px] font-bold uppercase text-slate-400">Net Pay</div>
                        <div className="text-sm font-extrabold text-slate-900 dark:text-white">
                          {formatINR(slip.netPay)}
                        </div>
                      </div>
                    </div>
                    <dl className="px-3 py-2.5 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
                      <div>
                        <dt className="text-slate-400">Monthly Gross</dt>
                        <dd className="font-semibold text-slate-800 dark:text-slate-200">{formatINR(slip.monthlyGross)}</dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">LOP Days</dt>
                        <dd className="font-semibold text-slate-800 dark:text-slate-200">
                          {slip.lopDays}d{' '}
                          <span className="font-normal text-slate-400">
                            (P:{slip.presentDays} H:{slip.halfDays})
                          </span>
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">LOP Deduction</dt>
                        <dd className="font-semibold text-rose-600 dark:text-rose-400">-{formatINR(slip.lopDeduction)}</dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">Prof. Tax</dt>
                        <dd className="text-rose-600 dark:text-rose-400">-{formatINR(slip.professionalTax)}</dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">Bonus</dt>
                        <dd className="font-semibold text-emerald-700 dark:text-emerald-400">+{formatINR(slip.bonus)}</dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">Other Ded.</dt>
                        <dd className="text-rose-600 dark:text-rose-400">-{formatINR(slip.otherDeductions)}</dd>
                      </div>
                    </dl>
                    <div className="px-3 py-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 flex items-center justify-between gap-2">
                      {activeRun.isPayslipVisible ? (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                          Released
                        </span>
                      ) : (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-500">
                          Hidden
                        </span>
                      )}
                      <div className="flex items-center gap-1.5">{renderSlipActions(slip)}</div>
                    </div>
                  </div>
                ))}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50/80 dark:bg-slate-900/50 border-b border-slate-200/80 dark:border-slate-800 text-[11px] font-bold text-slate-500 uppercase">
                    <th className="py-3 px-4">Employee</th>
                    <th className="py-3 px-4 text-right">Monthly Gross</th>
                    <th className="py-3 px-4 text-right">LOP Days</th>
                    <th className="py-3 px-4 text-right">LOP Deduction</th>
                    <th className="py-3 px-4 text-right">Prof. Tax</th>
                    <th className="py-3 px-4 text-right">Bonus</th>
                    <th className="py-3 px-4 text-right">Other Ded.</th>
                    <th className="py-3 px-4 text-right">Net Pay</th>
                    <th className="py-3 px-4">Portal</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {activeRun.payslips.length === 0 && (
                    <tr>
                      <td colSpan={10} className="py-8 text-center text-slate-500">
                        No employee matches &ldquo;{payslipQuery.trim()}&rdquo; in this run.
                      </td>
                    </tr>
                  )}
                  {activeRun.payslips
                    .map((slip) => (
                    <tr key={slip.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4">
                        {/* ID first, fixed width: the IDs and the names each line up in a column. */}
                        <div className="flex items-center gap-2.5">
                          <span className="shrink-0 w-[68px] text-center font-mono text-[10px] text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded truncate">
                            {slip.user.employeeId}
                          </span>
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 dark:text-white truncate">{slip.user.name}</div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {slip.user.employee?.jobTitle ?? slip.user.role}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-semibold">
                        {formatINR(slip.monthlyGross)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {slip.lopDays}d
                        </span>
                        <div className="text-[10px] text-slate-400">
                          P:{slip.presentDays} H:{slip.halfDays}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right text-rose-600 font-semibold">
                        -{formatINR(slip.lopDeduction)}
                      </td>
                      <td className="py-3 px-4 text-right text-rose-600">
                        -{formatINR(slip.professionalTax)}
                      </td>
                      <td className="py-3 px-4 text-right text-emerald-700 font-semibold">
                        +{formatINR(slip.bonus)}
                      </td>
                      <td className="py-3 px-4 text-right text-rose-600">
                        -{formatINR(slip.otherDeductions)}
                      </td>
                      <td className="py-3 px-4 text-right font-extrabold text-slate-900 dark:text-white">
                        {formatINR(slip.netPay)}
                      </td>
                      <td className="py-3 px-4">
                        {activeRun.isPayslipVisible ? (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Released
                          </span>
                        ) : (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-500">
                            Hidden
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">{renderSlipActions(slip)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              total={activeRun.payslipsTotal}
              page={payslipPage}
              pageSize={PAYSLIP_PAGE_SIZE}
              onPageChange={setPayslipPage}
            />
          </div>
        </>
      )}

      {/* Edit Adjustment Modal (DRAFT only) */}
      {editingSlip && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div className="bg-white dark:bg-[#0f172a] rounded-t-xl sm:rounded-lg border border-slate-200 shadow-xl w-full max-w-md max-h-[90dvh] overflow-y-auto">
            <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white min-w-0 break-words">
                Adjust Payslip &bull; {editingSlip.user.name}
              </h2>
              <button
                type="button"
                onClick={() => setEditingSlip(null)}
                aria-label="Close"
                className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveAdjustment(e)} className="p-4 sm:p-6 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-6 space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">LOP Days</label>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  max={editingSlip.workingDaysInMonth}
                  value={editForm.lopDays}
                  onChange={(e) => setEditForm({ ...editForm, lopDays: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Bonus / Incentive (INR)</label>
                <input
                  type="number"
                  min={0}
                  value={editForm.bonus}
                  onChange={(e) => setEditForm({ ...editForm, bonus: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Other Deductions (INR)</label>
                <input
                  type="number"
                  min={0}
                  value={editForm.otherDeductions}
                  onChange={(e) => setEditForm({ ...editForm, otherDeductions: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Remarks</label>
                <input
                  value={editForm.remarks}
                  onChange={(e) => setEditForm({ ...editForm, remarks: e.target.value })}
                  placeholder="Optional note..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 [&>button]:flex-1 sm:[&>button]:flex-none">
                <button
                  type="button"
                  onClick={() => setEditingSlip(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-[#072b53] hover:bg-[#051e3b] text-white text-xs font-semibold disabled:opacity-50"
                >
                  Save Adjustment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Payslip Preview Modal */}
      {previewSlip && activeRun && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div className="bg-white sm:rounded-lg border-0 sm:border border-slate-200 shadow-xl w-full max-w-4xl h-dvh sm:h-[90vh] flex flex-col overflow-hidden text-slate-900">
            <div className="px-3 sm:px-6 py-3 sm:py-3.5 bg-[#072b53] text-white flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <h2 className="text-sm font-bold truncate">
                  <span className="sm:hidden">Salary Slip</span>
                  <span className="hidden sm:inline">Mark Anthony Ventures &mdash; Salary Slip</span>
                </h2>
                <p className="text-[11px] text-slate-200">
                  {MONTHS[previewSlip.month - 1]} {previewSlip.year} &bull; {activeRun.status}
                </p>
              </div>
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void downloadPayslipFile(previewSlip)}
                  aria-label="Download payslip"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 sm:py-1 rounded bg-white/15 hover:bg-white/25 text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Download</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const frame = document.getElementById('admin-payslip-frame') as HTMLIFrameElement | null;
                    frame?.contentWindow?.print();
                  }}
                  aria-label="Print payslip"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 sm:py-1 rounded bg-white/15 hover:bg-white/25 text-xs font-semibold"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Print</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewSlip(null)}
                  aria-label="Close preview"
                  className="p-1.5 rounded hover:bg-white/15"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <iframe
              id="admin-payslip-frame"
              title="Salary Slip Preview"
              srcDoc={buildPayslipHtml(previewSlip)}
              className="w-full flex-1 border-0 bg-[#e8e8e8]"
            />
          </div>
        </div>
      )}
      <ConfirmDialog
        isOpen={Boolean(payrollConfirm) && Boolean(activeRun)}
        title={payrollConfirm === 'LOCK' ? 'Lock Payroll Run' : 'Mark Payroll as Paid'}
        message={
          activeRun
            ? payrollConfirm === 'LOCK'
              ? `Lock payroll for ${MONTHS[activeRun.month - 1]} ${activeRun.year}? Locked figures cannot be edited.`
              : `Mark ${MONTHS[activeRun.month - 1]} ${activeRun.year} payroll as PAID?`
            : ''
        }
        confirmLabel={payrollConfirm === 'LOCK' ? 'Lock Payroll' : 'Mark Paid'}
        tone={payrollConfirm === 'LOCK' ? 'primary' : 'success'}
        onConfirm={payrollConfirm === 'LOCK' ? confirmLock : confirmMarkPaid}
        onCancel={() => setPayrollConfirm(null)}
      />
    </div>
  );
}
