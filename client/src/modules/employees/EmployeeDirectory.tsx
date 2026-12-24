import { CountUp } from '../../components/ui/CountUp';
import { Pagination } from '../../components/ui/Pagination';
import { SelectDropdown } from '../../components/ui/SelectDropdown';
import DesignationSelect from '../../components/ui/DesignationSelect';
import { isPhone10, phoneInputProps, toPhone10 } from '../../utils/phone';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useRefresh } from '../../components/ui/useRefresh';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Building2,
  Eye,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { notifyError, notifySuccess } from '../../services/toast';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { useAuth, type UserRole } from '../auth';
import { employeesApi } from './employees.api';
import type {
  DepartmentOption,
  EmployeeRecord,
  TeamOption,
} from './types';
import { PersonPhoto } from '../../components/ui/PersonPhoto';
import { biometricPhotoFor } from '../attendance/components/BiometricAvatar';

/**
 * Turns a hire date from an import sheet into YYYY-MM-DD.
 * Excel stores real dates as a day count since 1900; text dates are read as
 * year-month-day or, the Indian way, day/month/year. Anything else is passed
 * through so the server can report it against the row.
 */
function toIsoDate(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (typeof value === 'number' && Number.isFinite(value)) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86_400_000);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  const text = String(value).trim();
  const ymd = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
  if (ymd) return `${ymd[1]}-${pad(Number(ymd[2]))}-${pad(Number(ymd[3]))}`;
  const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(text);
  if (dmy) return `${dmy[3]}-${pad(Number(dmy[2]))}-${pad(Number(dmy[1]))}`;
  return text || undefined;
}

const FILTER_LABEL =
  'sr-only md:not-sr-only md:block xl:sr-only md:mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400';

/**
 * Table columns. They follow the table's own width (container queries), not the
 * screen's, so an open sidebar is accounted for and nothing scrolls sideways:
 *   narrow (phones)   Employee | Status (assets + KYC) | actions
 *   from 44rem        Employee | Department | Assets | KYC | Actions
 *   from 64rem        + Job title and Role in their own columns
 * Details without a column yet are shown under the name or the department.
 */
const COL = {
  employee: 'pl-2.5 pr-1.5 @min-[44rem]:px-4',
  department: 'hidden @min-[44rem]:table-cell @min-[44rem]:px-4 @min-[44rem]:w-[24%] @5xl:w-[17%]',
  jobTitle: 'hidden @5xl:table-cell @5xl:px-4 @5xl:w-[13%]',
  role: 'hidden @5xl:table-cell @5xl:px-3 @5xl:w-40',
  assets: 'px-1.5 w-[7.75rem] @min-[44rem]:px-2 @min-[44rem]:w-32 @5xl:px-3 @5xl:w-36',
  kyc: 'hidden @min-[44rem]:table-cell @min-[44rem]:px-2 @min-[44rem]:w-28 @5xl:px-3 @5xl:w-32',
  actions: 'pl-1 pr-2.5 w-12 @min-[44rem]:px-3 @min-[44rem]:w-24 @5xl:px-4 @5xl:w-28 text-right',
};
/** Header cells stay put while the rows scroll; the line is a shadow because borders scroll away. */
const TH =
  'sticky top-0 z-10 py-2 bg-slate-50 dark:bg-slate-900 shadow-[inset_0_-1px_0_var(--color-slate-200)] dark:shadow-[inset_0_-1px_0_var(--color-slate-800)]';

/** A name as saved on the biometric device, tidied for the form: "  SAKSHAM  TALWAR " -> "Saksham Talwar". */
function tidyDeviceName(raw?: string | null) {
  const name = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (!name) return '';
  // Devices usually store names in capitals; mixed-case names are kept as typed.
  return name === name.toUpperCase() ? name.toLowerCase().replace(/(^|[\s.'-])(\p{L})/gu, (_, sep, ch) => sep + ch.toUpperCase()) : name;
}

export function EmployeeDirectory() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, hasPermission } = useAuth();
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [totalEmployees, setTotalEmployees] = useState(0);
  // Number cards: counted over everyone matching the filters, not just the page on screen.
  const [summary, setSummary] = useState<{ departments: number; teams: number; kycPending: number; kycAwaitingReview: number } | null>(null);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 10;
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [teams, setTeams] = useState<TeamOption[]>([]);
  const [loading, setLoading] = useState(true);
  const { refreshing, refresh } = useRefresh(() => loadDirectory());
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search.trim());
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [teamFilter, setTeamFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'INACTIVE' | 'ON_NOTICE' | 'ALL'>('ACTIVE');
  const [sortBy, setSortBy] = useState<'default' | 'name_asc' | 'name_desc' | 'empId_asc' | 'empId_desc'>('default');

  // Create Employee Modal
  // Status "Active" and the default order are the normal view, so they do not count.
  const activeFilterCount =
    (search.trim() ? 1 : 0) +
    (departmentFilter ? 1 : 0) +
    (teamFilter ? 1 : 0) +
    (statusFilter !== 'ACTIVE' ? 1 : 0) +
    (sortBy !== 'default' ? 1 : 0);
  const resetFilters = () => {
    setSearch('');
    setDepartmentFilter('');
    setTeamFilter('');
    setStatusFilter('ACTIVE');
    setSortBy('default');
  };

  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importRows, setImportRows] = useState<
    Array<{
      employeeId?: string;
      fullName: string;
      email: string;
      phone?: string;
      role?: string;
      department?: string;
      team?: string;
      jobTitle?: string;
      employmentType?: string;
      salary?: number;
      hireDate?: string;
    }>
  >([]);
  const [importBusy, setImportBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [loadingPassword, setLoadingPassword] = useState(false);
  const prefillAppliedRef = useRef(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [form, setForm] = useState({
    employeeId: '',
    name: '',
    email: '',
    password: '',
    role: 'EMPLOYEE' as UserRole,
    phone: '',
    departmentId: '',
    teamId: '',
    jobTitle: '',
    employmentType: 'FULL_TIME' as 'FULL_TIME' | 'INTERN',
    salary: '',
    bloodGroup: '',
    emergencyContactName: '',
    emergencyContactPhone: '',
  });
  const [assetModalTarget, setAssetModalTarget] = useState<EmployeeRecord | null>(null);

  const isHrAdminOrSuper =
    user?.role === 'SUPER_ADMIN' ||
    user?.role === 'HR_ADMIN' ||
    hasPermission('employees:manage_all');

  const loadDirectory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = {
        search: debouncedSearch || undefined,
        departmentId: departmentFilter || undefined,
        teamId: teamFilter || undefined,
        employmentStatus: statusFilter,
        page,
        sortBy,
        limit: PAGE_SIZE,
      };
      // Live site and installed app: real employees only (MNA IDs). Development
      // (npm run dev) also lists the test and demo accounts. A server from before this
      // option rejects it, so the list is asked for again without it.
      const realOnly = import.meta.env.DEV ? {} : { realOnly: '1' as const };
      const [metaRes, listRes] = await Promise.all([
        employeesApi.getMeta(),
        employeesApi.getPage({ ...params, ...realOnly }).catch((err) => {
          if ('realOnly' in realOnly) return employeesApi.getPage(params);
          throw err;
        }),
      ]);
      setDepartments(metaRes.departments);
      setTeams(metaRes.teams);
      setEmployees(listRes.data);
      setTotalEmployees(listRes.total);
      setSummary(listRes.summary ?? null);
    } catch (err: any) {
      setError(err?.message || 'Failed to load employee directory');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, departmentFilter, teamFilter, statusFilter, page, sortBy]);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, departmentFilter, teamFilter, statusFilter, sortBy]);

  useEffect(() => {
    void loadDirectory();
  }, [loadDirectory]);

  // The server sorts the whole list and sends this page only, already in order.
  const displayedEmployees = employees;

  const fillUniquePassword = useCallback(async () => {
    setLoadingPassword(true);
    try {
      const res = await employeesApi.generatePassword();
      setForm((prev) => ({ ...prev, password: res.password }));
    } catch {
      const fallback = String(Math.floor(100000 + Math.random() * 900000));
      setForm((prev) => ({ ...prev, password: prev.password || fallback }));
    } finally {
      setLoadingPassword(false);
    }
  }, []);

  useEffect(() => {
    if (createOpen && !form.password) {
      void fillUniquePassword();
    }
  }, [createOpen, form.password, fillUniquePassword]);

  // Opened from Attendance for an unknown biometric number: the new employee's ID
  // must be the device's (e.g. MNA0475) so their held punches attach to them. The
  // name saved on the device (when the node could read it) fills the name; HR checks it.
  useEffect(() => {
    const state = location.state as { prefillEmployeeId?: string; prefillName?: string } | null;
    const employeeId = state?.prefillEmployeeId;
    if (!employeeId || prefillAppliedRef.current) return;
    prefillAppliedRef.current = true;
    const name = tidyDeviceName(state?.prefillName);
    setCreateError(null);
    setForm((prev) => ({ ...prev, employeeId, ...(name ? { name } : {}) }));
    setCreateOpen(true);
  }, [location.state]);

  // Pre-fill Add Employee modal once when navigated from an Accepted Offer Letter
  useEffect(() => {
    const prefill = (location.state as any)?.prefillFromLetter;
    if (!prefill) return;

    const matchedDept = departments.find(
      (d) =>
        d.name.toUpperCase().includes((prefill.departmentName || '').toUpperCase()) ||
        (prefill.departmentName || '').toUpperCase().includes(d.name.toUpperCase()),
    );

    if (!prefillAppliedRef.current) {
      prefillAppliedRef.current = true;
      setForm((prev) => ({
        ...prev,
        name: prefill.name || prev.name,
        email: prefill.email || prev.email,
        phone: prefill.phone || prev.phone,
        jobTitle: prefill.jobTitle || prev.jobTitle,
        employmentType:
          prefill.employmentType === 'INTERN' ||
          (prefill.jobTitle || '').toLowerCase().includes('intern')
            ? 'INTERN'
            : prev.employmentType,
        salary: prefill.salary || prev.salary,
        departmentId: matchedDept?.id || prev.departmentId,
      }));
      setCreateError(null);
      setCreateOpen(true);
      // Same next MNA number the Add Employee button fills in.
      employeesApi
        .getNextId()
        .then((res) =>
          setForm((prev) => ({ ...prev, employeeId: prev.employeeId || res.employeeId })),
        )
        .catch(() => {});
    } else if (matchedDept?.id) {
      setForm((prev) => (prev.departmentId ? prev : { ...prev, departmentId: matchedDept.id }));
    }
  }, [location.state, departments]);

  const pendingKycCount = useMemo(
    () =>
      employees.reduce(
        (acc, emp) => acc + emp.documents.filter((d) => !d.isVerified).length,
        0,
      ),
    [employees],
  );

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    if ((form.phone && !isPhone10(form.phone)) || (form.emergencyContactPhone && !isPhone10(form.emergencyContactPhone))) {
      setCreateError('Phone and emergency contact must be 10-digit numbers.');
      return;
    }
    setCreating(true);
    try {
      await employeesApi.create({
        employeeId: form.employeeId.trim(),
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
        role: form.role,
        phone: form.phone.trim() || undefined,
        departmentId: form.departmentId || undefined,
        teamId: form.teamId || undefined,
        jobTitle: form.jobTitle.trim() || undefined,
        employmentType: form.employmentType,
        salary: form.salary ? Number(form.salary) : undefined,
        bloodGroup: form.bloodGroup.trim() || undefined,
        emergencyContactName: form.emergencyContactName.trim() || undefined,
        emergencyContactPhone: form.emergencyContactPhone.trim() || undefined,
      });
      const newEmail = form.email.trim();
      setCreateOpen(false);
      navigate(location.pathname, { replace: true, state: null });
      setForm({
        employeeId: '',
        name: '',
        email: '',
        password: '',
        role: 'EMPLOYEE',
        phone: '',
        departmentId: '',
        teamId: '',
        jobTitle: '',
    employmentType: 'FULL_TIME' as 'FULL_TIME' | 'INTERN',
        salary: '',
        bloodGroup: '',
        emergencyContactName: '',
        emergencyContactPhone: '',
      });
      await loadDirectory();
      notifySuccess(`Employee added. Their login details are being emailed to ${newEmail}.`);
    } catch (err: any) {
      const msg = err?.message || 'Failed to create employee';
      setCreateError(msg);
      notifyError(msg);
    } finally {
      setCreating(false);
    }
  };

  const [archiveTarget, setArchiveTarget] = useState<EmployeeRecord | null>(null);
  const [kycConfirmTarget, setKycConfirmTarget] = useState<EmployeeRecord | null>(null);

  const handleVerifyKyc = async () => {
    if (!kycConfirmTarget) return;
    const emp = kycConfirmTarget;
    setKycConfirmTarget(null);
    try {
      await employeesApi.verifyManualKyc(emp.id);
      notifySuccess(`KYC verified for ${emp.user.name}.`);
      await loadDirectory();
    } catch (err: any) {
      notifyError(err, 'Failed to verify KYC');
    }
  };

  const handleArchive = (emp: EmployeeRecord) => {
    setArchiveTarget(emp);
  };

  const confirmArchive = async () => {
    if (!archiveTarget) return;
    try {
      await employeesApi.archive(archiveTarget.id);
      const name = archiveTarget.user.name;
      setArchiveTarget(null);
      await loadDirectory();
      notifySuccess(`${name} archived.`);
    } catch (err: any) {
      const msg = err?.message || 'Failed to archive employee';
      setError(msg);
      notifyError(msg);
    }
  };

  // A click anywhere on a row/card opens the dossier, except on its own buttons
  // (Assign Assets, Verify KYC, Archive), which keep their own action.
  const openDossierFromRow = (e: React.MouseEvent<HTMLElement>, empId: string) => {
    if ((e.target as HTMLElement).closest('button, a, input, select, textarea')) return;
    navigate(`/employees/${empId}`);
  };

  const renderStatusTags = (emp: (typeof displayedEmployees)[number]) => (
    <>
      {emp.user.employmentStatus === 'INACTIVE' && (
        <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">
          INACTIVE
        </span>
      )}
      {emp.user.employmentStatus === 'ON_NOTICE' && (
        <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200">
          ON NOTICE
        </span>
      )}
    </>
  );

  // Assets has its own column on wide tables and shares one with KYC on phones.
  const renderAssetsCell = (emp: (typeof displayedEmployees)[number]) => (
    <>
      {emp.assignedAssetIds && emp.assignedAssetIds.length > 0 ? (
            <button
              type="button"
              onClick={() => setAssetModalTarget(emp)}
              title={`View ${emp.assignedAssetIds.length} assigned asset(s)`}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors"
            >
              Assets Assigned
            </button>
          ) : isHrAdminOrSuper ? (
            <button
              type="button"
              onClick={() =>
                navigate('/assets', {
                  state: {
                    prefillAssignEmployee: {
                      userId: emp.userId,
                      employeeName: emp.user.name,
                      employeeCode: emp.user.employeeId,
                      department: emp.department?.name || 'General',
                      designation: emp.jobTitle || emp.user.role,
                      contactNumber: emp.user.phone || '',
                    },
                  },
                })
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 text-[11px] font-bold whitespace-nowrap cursor-pointer"
            >
              Assign Assets
            </button>
          ) : (
            <span className="text-[11px] text-slate-400">&mdash;</span>
          )}
    </>
  );

  const renderKycCell = (emp: (typeof displayedEmployees)[number]) => {
    const verifiedCount = emp.documents.filter((d) => d.isVerified).length;
    return (
      <>
        {emp.kycVerified || (emp.documents.length > 0 && verifiedCount === emp.documents.length) ? (
              <span className="inline-flex items-center whitespace-nowrap text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg">
                KYC Verified
              </span>
            ) : isHrAdminOrSuper ? (
              <button
                type="button"
                onClick={() => setKycConfirmTarget(emp)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#072b53] hover:bg-[#0a3869] text-white text-[11px] font-bold whitespace-nowrap cursor-pointer"
              >
                Verify KYC
              </button>
            ) : (
              <span className="text-[11px] text-slate-400 whitespace-nowrap">Pending</span>
            )}
      </>
    );
  };

  const renderRowActions = (emp: (typeof displayedEmployees)[number]) => (
    <div className="inline-flex flex-col @min-[44rem]:flex-row items-center justify-end gap-1.5">
      <button
        type="button"
        onClick={() => navigate(`/employees/${emp.id}`)}
        title="View Profile"
        aria-label="View Profile"
        className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-[#072b53] hover:bg-slate-100 inline-flex items-center justify-center cursor-pointer transition-colors"
      >
        <Eye className="w-4 h-4" />
      </button>
      {isHrAdminOrSuper && emp.userId !== user?.id && (
        <button
          type="button"
          onClick={() => void handleArchive(emp)}
          title="Archive employee"
          aria-label="Archive employee"
          className="p-1.5 rounded-lg border border-rose-200/80 text-rose-600 hover:bg-rose-50 inline-flex items-center justify-center cursor-pointer transition-colors"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      )}
    </div>
  );

  return (
    <div className="page-fill flex flex-col gap-2.5 sm:gap-4 max-w-7xl mx-auto">
      {/* Header */}
      <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4 sm:pb-2 sm:border-b border-slate-200 dark:border-slate-800">
        {/* Phones: the top bar already names the page, so the list gets this space */}
        <div className="hidden sm:block">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-lg bg-[#072b53] text-amber-400 shadow-sm">
              <Users className="w-5 h-5" />
            </span>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white">
              Employee Directory &amp; KYC Vault
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Centralized personnel dossiers, KYC verification vault, and digital QR ID badges.
          </p>
        </div>

        <div className="flex items-center gap-2 sm:gap-2.5 [&>button]:flex-1 sm:[&>button]:flex-none [&>button]:whitespace-nowrap">
          <button
            type="button"
            disabled={refreshing || loading}
            onClick={() => void refresh()}
            className="justify-center inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing || loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {isHrAdminOrSuper && (
            <>
              <button
                type="button"
                onClick={() => {
                  setImportRows([]);
                  setImportOpen(true);
                }}
                className="justify-center inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] hover:bg-slate-50 text-slate-700 dark:text-slate-200 shadow-xs text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <span className="sm:hidden">Import</span>
                <span className="hidden sm:inline">Import Excel / CSV</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreateError(null);
                  setCreateOpen(true);
                  employeesApi
                    .getNextId()
                    .then((res) =>
                      setForm((prev) => ({
                        ...prev,
                        employeeId: prev.employeeId || res.employeeId,
                      })),
                    )
                    .catch(() => {});
                }}
                className="justify-center inline-flex items-center gap-1.5 px-3 sm:px-4 py-2 rounded-lg bg-[#072b53] hover:bg-[#0a3869] text-white shadow-sm text-xs font-bold cursor-pointer"
              >
                <Plus className="w-4 h-4 text-amber-400" />
                <span>
                  Add<span className="max-[359px]:hidden"> Employee</span>
                </span>
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="shrink-0 p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium">
          {error}
        </div>
      )}

      {/* Summary strip: one slim row, so the table gets the height */}
      <div className="shrink-0 grid grid-cols-4 gap-px overflow-hidden rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-200/80 dark:bg-slate-800 shadow-xs">
        {[
          { label: 'Visible Headcount', short: 'Headcount', value: totalEmployees, icon: Users, color: 'text-indigo-600' },
          { label: 'Departments', short: 'Depts', value: summary?.departments ?? departments.length, icon: Building2, color: 'text-emerald-600' },
          { label: 'Teams', short: 'Teams', value: summary?.teams ?? teams.length, icon: UserCheck, color: 'text-amber-600' },
          {
            label: 'KYC Pending',
            short: 'KYC due',
            value: summary?.kycPending ?? pendingKycCount,
            icon: Shield,
            color: 'text-rose-600',
            note: summary ? `${summary.kycAwaitingReview} to review` : undefined,
          },
        ].map(({ label, short, value, icon: Icon, color, note }) => (
          <div
            key={label}
            className="flex flex-col-reverse lg:flex-row items-center justify-center lg:justify-start lg:gap-2 min-w-0 px-1 lg:px-4 py-1.5 lg:py-2 bg-white dark:bg-[#0f172a]"
          >
            <Icon className={`hidden lg:block w-4 h-4 shrink-0 ${color}`} />
            <span className="text-[11px] sm:text-xs font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap">
              <span className="sm:hidden">{short}</span>
              <span className="hidden sm:inline">{label}</span>
            </span>
            <span className="text-base font-extrabold text-slate-900 dark:text-white">
              <CountUp value={value} />
            </span>
            {note && <span className="hidden xl:inline text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">{note}</span>}
          </div>
        ))}
      </div>

      {/* Filters + Table: always fills the height that is left, so the card and the pager
          stay put while a page loads or has few rows; only the rows scroll */}
      <div className="flex-1 min-h-0 flex flex-col bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
        <div className="shrink-0 p-2 sm:p-3 border-b border-slate-200/80 dark:border-slate-800 flex flex-col xl:flex-row xl:items-center gap-2 sm:gap-3">
          {/* Search and filters share one line on wide screens and stack below that */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 xl:flex-1 min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search by name, email or employee ID"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-9 py-2 xl:py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#072b53]/30 focus:border-[#072b53]"
              />
              {search && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-[#072b53] dark:text-sky-300 bg-[#072b53]/5 hover:bg-[#072b53]/10 dark:bg-sky-400/10 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
                Clear filters ({activeFilterCount})
              </button>
            )}
          </div>

          {/* Four equal filters; their labels are visually hidden on the single-line layout */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 md:gap-3 xl:gap-2 xl:w-[620px] xl:shrink-0">
            <div>
              <label className={FILTER_LABEL}>Department</label>
              <SelectDropdown
                value={departmentFilter}
                onChange={(val) => setDepartmentFilter(val)}
                className="w-full"
                options={[
                  { value: '', label: 'All departments' },
                  ...departments.map((d) => ({ value: d.id, label: d.name })),
                ]}
              />
            </div>
            <div>
              <label className={FILTER_LABEL}>Team</label>
              <SelectDropdown
                value={teamFilter}
                onChange={(val) => setTeamFilter(val)}
                className="w-full"
                options={[
                  { value: '', label: 'All teams' },
                  ...teams.map((t) => ({ value: t.id, label: t.name })),
                ]}
              />
            </div>
            <div>
              <label className={FILTER_LABEL}>Status</label>
              <SelectDropdown
                value={statusFilter}
                onChange={(val) =>
                  setStatusFilter(val as 'ACTIVE' | 'INACTIVE' | 'ON_NOTICE' | 'ALL')
                }
                className="w-full"
                options={[
                  { value: 'ACTIVE', label: 'Active' },
                  { value: 'ON_NOTICE', label: 'On notice' },
                  { value: 'INACTIVE', label: 'Inactive / Exited' },
                  { value: 'ALL', label: 'All statuses' },
                ]}
              />
            </div>
            <div>
              <label className={FILTER_LABEL}>Sort by</label>
              <SelectDropdown
                value={sortBy}
                onChange={(val) =>
                  setSortBy(val as 'default' | 'name_asc' | 'name_desc' | 'empId_asc' | 'empId_desc')
                }
                className="w-full"
                options={[
                  { value: 'default', label: 'Default order' },
                  { value: 'name_asc', label: 'Name: A → Z' },
                  { value: 'name_desc', label: 'Name: Z → A' },
                  { value: 'empId_asc', label: 'Employee ID: low to high' },
                  { value: 'empId_desc', label: 'Employee ID: high to low' },
                ]}
              />
            </div>
          </div>
        </div>

        {/* One table for every device. A new page of results starts from the top. */}
        <div
          key={page}
          role="region"
          aria-label="Employees"
          tabIndex={0}
          className="@container flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#072b53]/40"
        >
          <table className="w-full table-fixed text-left border-separate border-spacing-0">
            <thead>
              <tr className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                <th className={`${TH} ${COL.employee}`}>Employee</th>
                <th className={`${TH} ${COL.department}`}>Department &amp; Team</th>
                <th className={`${TH} ${COL.jobTitle}`}>Job Title</th>
                <th className={`${TH} ${COL.role}`}>Role</th>
                <th className={`${TH} ${COL.assets}`}>
                  <span className="@min-[44rem]:hidden">Status</span>
                  <span className="hidden @min-[44rem]:inline">Assets</span>
                </th>
                <th className={`${TH} ${COL.kyc}`}>KYC</th>
                <th className={`${TH} ${COL.actions}`}>
                  <span className="sr-only @min-[44rem]:not-sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="text-xs [&>tr:not(:last-child)>td]:border-b [&>tr>td]:border-slate-100 dark:[&>tr>td]:border-slate-800/70">
              {loading
                ? Array.from({ length: PAGE_SIZE }, (_, i) => (
                    <tr key={i}>
                      {Object.entries(COL).map(([name, cls]) => (
                        <td key={name} className={`py-2 ${cls}`}>
                          {/* As tall as a loaded row at each table width */}
                          <div className="h-24 @min-[44rem]:h-[3.375rem] @5xl:h-10 flex items-center gap-2.5">
                            {name === 'employee' && (
                              <div className="hidden @xs:block w-8 h-8 shrink-0 rounded-full skeleton-shimmer" />
                            )}
                            <div className="h-3.5 w-4/5 rounded skeleton-shimmer" />
                          </div>
                        </td>
                      ))}
                    </tr>
                  ))
                : displayedEmployees.map((emp) => (
                    <tr
                      key={emp.id}
                      onClick={(e) => openDossierFromRow(e, emp.id)}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                    >
                      <td className={`py-2 ${COL.employee}`}>
                        <div className="flex items-center gap-2 @min-[44rem]:gap-2.5 min-w-0">
                          {/* ID-card photo, else the biometric device photo, else initials. */}
                          <div className="hidden @xs:block shrink-0">
                            <PersonPhoto
                              name={emp.user.name}
                              sources={[emp.photoUrl, biometricPhotoFor(emp.user)]}
                              className="w-8 h-8 rounded-full shadow-xs text-[11px] shrink-0"
                              initialsClassName="bg-[#072b53] text-white"
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-bold text-slate-900">
                              <button
                                type="button"
                                onClick={() => navigate(`/employees/${emp.id}`)}
                                title={emp.user.name}
                                className="max-w-full truncate text-left hover:text-[#072b53] hover:underline cursor-pointer"
                              >
                                {emp.user.name}
                              </button>
                              <span className="font-mono text-[10px] text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                                {emp.user.employeeId}
                              </span>
                              {renderStatusTags(emp)}
                            </div>
                            <div className="truncate text-[11px] text-slate-500" title={emp.user.email}>
                              {emp.user.email}
                            </div>
                            {/* Narrow table: the columns that have no room of their own */}
                            <div className="@min-[44rem]:hidden text-[11px] text-slate-600 dark:text-slate-300">
                              <div className="truncate">
                                {emp.department?.name ?? '—'} · {emp.user.team?.name ?? 'No Team'}
                              </div>
                              <div className="truncate">
                                <span className="font-semibold text-indigo-700">{emp.user.role}</span>
                                {emp.jobTitle ? ` · ${emp.jobTitle}` : ''}
                              </div>
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className={`py-2 ${COL.department}`}>
                        <div className="truncate font-medium text-slate-800" title={emp.department?.name}>
                          {emp.department?.name ?? '—'}
                        </div>
                        <div className="truncate text-[11px] text-slate-500" title={emp.user.team?.name}>
                          {emp.user.team?.name ?? 'No Team'}
                        </div>
                        <div className="@5xl:hidden truncate text-[11px] text-slate-500">
                          <span className="font-semibold text-indigo-700">{emp.user.role}</span>
                          {emp.jobTitle ? ` · ${emp.jobTitle}` : ''}
                        </div>
                      </td>
                      <td className={`py-2 text-slate-700 ${COL.jobTitle}`}>
                        <div className="line-clamp-2" title={emp.jobTitle ?? undefined}>
                          {emp.jobTitle ?? '—'}
                        </div>
                      </td>
                      <td className={`py-2 ${COL.role}`}>
                        <span
                          title={emp.user.role}
                          className="inline-block max-w-full truncate align-middle text-[11px] font-semibold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200"
                        >
                          {emp.user.role}
                        </span>
                      </td>
                      <td className={`py-2 whitespace-nowrap ${COL.assets}`}>
                        <div className="flex flex-col items-start gap-1.5">
                          {renderAssetsCell(emp)}
                          <div className="@min-[44rem]:hidden">{renderKycCell(emp)}</div>
                        </div>
                      </td>
                      <td className={`py-2 whitespace-nowrap ${COL.kyc}`}>{renderKycCell(emp)}</td>
                      <td className={`py-2 ${COL.actions}`}>{renderRowActions(emp)}</td>
                    </tr>
                  ))}
            </tbody>
          </table>
          {!loading && employees.length === 0 && (
            <p className="py-10 text-center text-xs text-slate-500">No employees matched your filters.</p>
          )}
        </div>
        <Pagination
          total={totalEmployees}
          page={page}
          pageSize={PAGE_SIZE}
          onPageChange={setPage}
          compact
        />
      </div>

      {importOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setImportOpen(false)}
        >
          <div
            className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-xl sm:rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Import Employees (Excel / CSV)
              </h3>
              <button
                type="button"
                onClick={() => {
                  const csv =
                    'employeeId,fullName,email,phone,role,department,team,jobTitle,employmentType,salary,hireDate\n' +
                    'MNA0426,Rahul Verma,rahul@markanthony.in,9876543210,EMPLOYEE,Sales,Sales,Sales Executive,FULL_TIME,35000,2025-06-01\n';
                  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = 'employees_import_template.csv';
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="self-start sm:self-auto text-xs font-semibold text-[#072b53] dark:text-sky-300 hover:underline"
              >
                Download Template CSV
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Upload your `.xlsx`, `.xls`, or `.csv` file with existing employees. Duplicate emails or employee IDs are skipped automatically.
            </p>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const buf = await file.arrayBuffer();
                // The Excel library is large (~420 KB), so it's downloaded only when importing.
                const XLSX = await import('xlsx');
                const wb = XLSX.read(buf, { type: 'array', raw: true });
                const sheet = wb.Sheets[wb.SheetNames[0]];
                const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
                const mapped = raw
                  .map((r) => ({
                    employeeId: r.employeeId ? String(r.employeeId).trim() : undefined,
                    fullName: String(r.fullName || r.name || '').trim(),
                    email: String(r.email || '').trim(),
                    phone: r.phone ? String(r.phone).trim() : undefined,
                    role: r.role ? String(r.role).trim() : undefined,
                    department: r.department ? String(r.department).trim() : undefined,
                    team: r.team ? String(r.team).trim() : undefined,
                    jobTitle: r.jobTitle ? String(r.jobTitle).trim() : undefined,
                    employmentType: r.employmentType ? String(r.employmentType).trim() : undefined,
                    salary: r.salary ? Number(r.salary) : undefined,
                    hireDate: toIsoDate(r.hireDate),
                  }))
                  .filter((r) => r.fullName && r.email);
                setImportRows(mapped);
              }}
              className="w-full text-xs file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-slate-100 file:text-slate-700 file:font-semibold"
            />
            {importRows.length > 0 && (
              <div className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                Ready to import {importRows.length} employee(s).
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2 [&>button]:flex-1 sm:[&>button]:flex-none">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={importBusy || importRows.length === 0}
                onClick={async () => {
                  try {
                    setImportBusy(true);
                    const res = await employeesApi.bulkImport(importRows);
                    setImportOpen(false);
                    setImportRows([]);
                    await loadDirectory();
                    notifySuccess(`Imported: ${res.created}, Skipped: ${res.skipped}`);
                    if (res.errors.length > 0) {
                      notifyError(
                        `${res.errors.length} row(s) not imported. ${res.errors.slice(0, 3).join(' | ')}`,
                      );
                    }
                  } catch {
                    notifyError('Failed to import employees.');
                  } finally {
                    setImportBusy(false);
                  }
                }}
                className="px-4 py-2 rounded-lg bg-[#072b53] hover:bg-[#0a3869] disabled:opacity-50 text-white text-xs font-semibold"
              >
                {importBusy ? 'Importing...' : 'Import Employees'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Employee Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div className="bg-white dark:bg-[#0f172a] rounded-none sm:rounded-lg border-0 sm:border border-slate-200/80 dark:border-slate-800 shadow-xl w-full max-w-2xl h-dvh sm:h-auto sm:max-h-[90vh] overflow-y-auto">
            <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3 sticky top-0 z-10 bg-white dark:bg-[#0f172a]">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Add New Employee (Auto-Syncs Leave Balances)
              </h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                aria-label="Close"
                className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateSubmit(e)} className="p-4 sm:p-6 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-6 space-y-4">
              {createError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                  {createError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Employee ID *
                  </label>
                  <input
                    required
                    placeholder="EMP-011"
                    value={form.employeeId}
                    onChange={(e) => setForm({ ...form, employeeId: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Full Name *
                  </label>
                  <input
                    required
                    placeholder="Neha Kulkarni"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Work Email *
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="neha@markanthony.in"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Initial Password * (6-Digit)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      required
                      minLength={6}
                      placeholder={loadingPassword ? 'Generating...' : '6-digit password'}
                      value={form.password}
                      onChange={(e) => setForm({ ...form, password: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                    />
                    <button
                      type="button"
                      disabled={loadingPassword}
                      onClick={() => void fillUniquePassword()}
                      title="Generate new 6-digit password"
                      aria-label="Generate new 6-digit password"
                      className="p-2 rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-100 cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingPassword ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Role
                  </label>
<SelectDropdown
                    value={form.role}
                    onChange={(val) => setForm({ ...form, role: val as UserRole })}
                    options={[
                      { value: 'EMPLOYEE', label: 'Employee' },
                      { value: 'TEAM_LEADER', label: 'Team Lead' },
                      { value: 'HR_COORDINATOR', label: 'HR Coordinator' },
                      ...(user?.role === 'SUPER_ADMIN'
                        ? [
                            { value: 'HR_ADMIN', label: 'HR Admin' },
                            { value: 'SUPER_ADMIN', label: 'Super Admin' },
                          ]
                        : []),
                    ]}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Phone
                  </label>
                  <input
                    {...phoneInputProps}
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: toPhone10(e.target.value) })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Department
                  </label>
                  <SelectDropdown
                    value={form.departmentId}
                    onChange={(val) => setForm({ ...form, departmentId: val })}
                    placeholder="Select Department"
                    options={departments.map((d) => ({ value: d.id, label: d.name }))}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Team
                  </label>
                  <SelectDropdown
                    value={form.teamId}
                    onChange={(val) => setForm({ ...form, teamId: val })}
                    placeholder="Select Team"
                    options={teams.map((t) => ({ value: t.id, label: t.name }))}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Designation
                  </label>
                  <DesignationSelect
                    value={form.jobTitle}
                    onChange={(title) => setForm({ ...form, jobTitle: title })}
                    departmentId={form.departmentId || null}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Employment Type
                  </label>
<SelectDropdown
                    value={form.employmentType}
                    onChange={(val) =>
                      setForm({ ...form, employmentType: val as 'FULL_TIME' | 'INTERN' })
                    }
                    options={[
                      { value: 'FULL_TIME', label: 'Full-Time' },
                      { value: 'INTERN', label: 'Intern' },
                    ]}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {form.employmentType === 'INTERN'
                      ? 'Monthly Stipend (INR)'
                      : 'Monthly Gross Salary (INR)'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    placeholder="45000"
                    value={form.salary}
                    onChange={(e) => setForm({ ...form, salary: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Blood Group
                  </label>
                  <input
                    placeholder="O+"
                    value={form.bloodGroup}
                    onChange={(e) => setForm({ ...form, bloodGroup: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Emergency Contact
                  </label>
                  <input
                    {...phoneInputProps}
                    value={form.emergencyContactPhone}
                    onChange={(e) =>
                      setForm({ ...form, emergencyContactPhone: toPhone10(e.target.value) })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 [&>button]:flex-1 sm:[&>button]:flex-none">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 rounded-lg bg-[#072b53] hover:bg-[#051e3b] text-white shadow-xs text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
                >
                  {creating ? 'Provisioning...' : 'Create Employee'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {assetModalTarget && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div className="bg-white dark:bg-[#0f172a] rounded-t-xl sm:rounded-lg border border-slate-200/80 dark:border-slate-800 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-4 sm:px-5 py-4 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Assigned Assets ({assetModalTarget.assignedAssetIds?.length ?? 0})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {assetModalTarget.user.name} ({assetModalTarget.user.employeeId})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssetModalTarget(null)}
                aria-label="Close"
                className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 max-h-72 overflow-y-auto">
              <div className="flex flex-wrap gap-2">
                {(assetModalTarget.assignedAssetIds ?? []).map((tag) => (
                  <span
                    key={tag}
                    className="font-mono text-xs font-semibold px-2.5 py-1 rounded-md bg-amber-50 text-amber-800 border border-amber-200"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>
            <div className="px-4 sm:px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-3 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex items-center justify-end gap-2 [&>button]:flex-1 sm:[&>button]:flex-none">
              {isHrAdminOrSuper && (
                <button
                  type="button"
                  onClick={() => {
                    const emp = assetModalTarget;
                    setAssetModalTarget(null);
                    navigate('/assets', {
                      state: {
                        prefillAssignEmployee: {
                          userId: emp.userId,
                          employeeName: emp.user.name,
                          employeeCode: emp.user.employeeId,
                          department: emp.department?.name || 'General',
                          designation: emp.jobTitle || emp.user.role,
                          contactNumber: emp.user.phone || '',
                        },
                      },
                    });
                  }}
                  className="px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 text-xs font-bold cursor-pointer"
                >
                  Assign Another Asset
                </button>
              )}
              <button
                type="button"
                onClick={() => setAssetModalTarget(null)}
                className="px-3 py-1.5 rounded-lg bg-[#072b53] hover:bg-[#0a3869] text-white text-xs font-semibold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(kycConfirmTarget)}
        title="Verify Employee KYC"
        message={
          kycConfirmTarget
            ? `Are you sure you want to mark manual KYC as verified for ${kycConfirmTarget.user.name} (${kycConfirmTarget.user.employeeId})?`
            : ''
        }
        confirmLabel="Yes, Verify KYC"
        tone="success"
        onConfirm={handleVerifyKyc}
        onCancel={() => setKycConfirmTarget(null)}
      />

      <ConfirmDialog
        isOpen={Boolean(archiveTarget)}
        title="Archive Employee"
        message={
          archiveTarget
            ? `Archive employee ${archiveTarget.user.name} (${archiveTarget.user.employeeId})?`
            : ''
        }
        confirmLabel="Archive"
        tone="danger"
        onConfirm={confirmArchive}
        onCancel={() => setArchiveTarget(null)}
      />
    </div>
  );
}
