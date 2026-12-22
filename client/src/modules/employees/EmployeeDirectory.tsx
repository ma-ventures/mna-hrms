import { CountUp } from '../../components/ui/CountUp';
import { Pagination } from '../../components/ui/Pagination';
import { TableSkeleton } from '../../components/ui/TableSkeleton';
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
  'block mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400';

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
        page: sortBy === 'default' ? page : 1,
        limit: sortBy === 'default' ? PAGE_SIZE : 500,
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

  const displayedEmployees = useMemo(() => {
    if (sortBy === 'default') return employees;
    const sorted = [...employees].sort((a, b) => {
      if (sortBy === 'name_asc') return (a.user?.name || '').localeCompare(b.user?.name || '', undefined, { sensitivity: 'base' });
      if (sortBy === 'name_desc') return (b.user?.name || '').localeCompare(a.user?.name || '', undefined, { sensitivity: 'base' });
      const numA = parseInt((a.user?.employeeId || '').replace(/\D/g, ''), 10);
      const numB = parseInt((b.user?.employeeId || '').replace(/\D/g, ''), 10);
      const hasNumA = !Number.isNaN(numA);
      const hasNumB = !Number.isNaN(numB);
      if (hasNumA && hasNumB && numA !== numB) {
        return sortBy === 'empId_asc' ? numA - numB : numB - numA;
      }
      if (sortBy === 'empId_asc') return (a.user?.employeeId || '').localeCompare(b.user?.employeeId || '', undefined, { numeric: true, sensitivity: 'base' });
      return (b.user?.employeeId || '').localeCompare(a.user?.employeeId || '', undefined, { numeric: true, sensitivity: 'base' });
    });
    const start = (page - 1) * PAGE_SIZE;
    return sorted.slice(start, start + PAGE_SIZE);
  }, [employees, sortBy, page]);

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

  // Shared by the phone cards and the desktop table so the actions stay in sync.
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
    <div className="inline-flex items-center justify-end gap-1.5">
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
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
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

        <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 sm:gap-2.5">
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
                className="col-span-2 sm:col-span-1 justify-center inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#072b53] hover:bg-[#0a3869] text-white shadow-sm text-xs font-bold cursor-pointer"
              >
                <Plus className="w-4 h-4 text-amber-400" />
                Add Employee
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium">
          {error}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-3.5 sm:p-5 shadow-xs min-w-0">
          <div className="flex items-center justify-between gap-2 text-slate-500 text-[11px] sm:text-xs font-semibold">
            <span>Visible Headcount</span>
            <Users className="w-4 h-4 text-indigo-600" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-2"><CountUp value={totalEmployees} /></p>
        </div>
        <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-3.5 sm:p-5 shadow-xs min-w-0">
          <div className="flex items-center justify-between gap-2 text-slate-500 text-[11px] sm:text-xs font-semibold">
            <span>Departments</span>
            <Building2 className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-2"><CountUp value={summary?.departments ?? departments.length} /></p>
        </div>
        <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-3.5 sm:p-5 shadow-xs min-w-0">
          <div className="flex items-center justify-between gap-2 text-slate-500 text-[11px] sm:text-xs font-semibold">
            <span>Teams</span>
            <UserCheck className="w-4 h-4 text-amber-600" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-2"><CountUp value={summary?.teams ?? teams.length} /></p>
        </div>
        <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-3.5 sm:p-5 shadow-xs min-w-0">
          <div className="flex items-center justify-between gap-2 text-slate-500 text-[11px] sm:text-xs font-semibold">
            <span>KYC Pending</span>
            <Shield className="w-4 h-4 text-rose-600" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-2"><CountUp value={summary?.kycPending ?? pendingKycCount} /></p>
          {summary && (
            <p className="mt-1 text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
              {summary.kycAwaitingReview} with documents to review
            </p>
          )}
        </div>
      </div>

      {/* Filters + Table */}
      <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
        <div className="p-3 sm:p-4 border-b border-slate-200/80 dark:border-slate-800 space-y-3">
          {/* Search on its own line, with the result count and a reset beside it */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search by name, email or employee ID"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-9 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#072b53]/30 focus:border-[#072b53]"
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

          {/* Four labelled filters in equal columns */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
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

        {/* Phone cards */}
        <div className="md:hidden p-2 space-y-2.5 bg-slate-50/70 dark:bg-slate-950/40">
          {loading ? (
            [1, 2, 3, 4].map((i) => (
              <div key={i} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] shadow-xs overflow-hidden p-3 space-y-2">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full skeleton-shimmer" />
                  <div className="flex-1 space-y-1.5">
                    <div className="h-3.5 w-32 rounded skeleton-shimmer" />
                    <div className="h-3 w-44 rounded skeleton-shimmer" />
                  </div>
                </div>
                <div className="h-3 w-56 rounded skeleton-shimmer" />
              </div>
            ))
          ) : employees.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500">No employees matched your filters.</p>
          ) : (
            displayedEmployees.map((emp) => (
              <div
                key={emp.id}
                onClick={(e) => openDossierFromRow(e, emp.id)}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] shadow-xs overflow-hidden cursor-pointer active:bg-slate-50 dark:active:bg-slate-800/40 transition-colors"
              >
                <div className="p-3 flex items-start gap-3">
                  <PersonPhoto
                    name={emp.user.name}
                    sources={[emp.photoUrl, biometricPhotoFor(emp.user)]}
                    className="w-10 h-10 rounded-full shadow-xs text-xs shrink-0"
                    initialsClassName="bg-[#072b53] text-white"
                  />
                  <div className="flex-1 min-w-0">
                    <button
                      type="button"
                      onClick={() => navigate(`/employees/${emp.id}`)}
                      className="block max-w-full text-left text-sm font-bold text-slate-900 dark:text-white hover:text-[#072b53] hover:underline truncate cursor-pointer"
                    >
                      {emp.user.name}
                    </button>
                    <p className="text-[11px] text-slate-500 truncate">{emp.user.email}</p>
                    <div className="flex flex-wrap items-center gap-1 mt-1">
                      <span className="font-mono text-[10px] text-slate-500 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">
                        {emp.user.employeeId}
                      </span>
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                        {emp.user.role}
                      </span>
                      {renderStatusTags(emp)}
                    </div>
                  </div>
                  <div className="shrink-0">{renderRowActions(emp)}</div>
                </div>
                <dl className="px-3 py-2.5 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
                  <div className="min-w-0">
                    <dt className="text-slate-400">Department / Team</dt>
                    <dd className="font-medium text-slate-800 dark:text-slate-200 truncate">
                      {emp.department?.name ?? '—'} · {emp.user.team?.name ?? 'No Team'}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-slate-400">Job Title</dt>
                    <dd className="font-medium text-slate-800 dark:text-slate-200 truncate">{emp.jobTitle ?? '—'}</dd>
                  </div>
                </dl>
                <div className="px-3 py-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 flex flex-wrap items-center gap-2">
                  {renderAssetsCell(emp)}
                  {renderKycCell(emp)}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/80 dark:bg-slate-900/50 border-b border-slate-200/80 dark:border-slate-800 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                <th className="py-3 px-4">Employee</th>
                <th className="py-3 px-4">Department &amp; Team</th>
                <th className="py-3 px-4">Job Title</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">Assets</th>
                <th className="py-3 px-4">KYC</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
              {loading ? (
                <TableSkeleton rows={6} cols={7} />
              ) : employees.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    No employees matched your filters.
                  </td>
                </tr>
              ) : (
                displayedEmployees.map((emp) => {
                  return (
                    <tr
                      key={emp.id}
                      onClick={(e) => openDossierFromRow(e, emp.id)}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                    >
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2.5">
                          {/* ID-card photo, else the biometric device photo, else initials. */}
                          <PersonPhoto
                            name={emp.user.name}
                            sources={[emp.photoUrl, biometricPhotoFor(emp.user)]}
                            className="w-8 h-8 rounded-full shadow-xs text-[11px] shrink-0"
                            initialsClassName="bg-[#072b53] text-white"
                          />
                          <div>
                            <div className="font-bold text-slate-900">
                              <button
                                type="button"
                                onClick={() => navigate(`/employees/${emp.id}`)}
                                className="text-left hover:text-[#072b53] hover:underline cursor-pointer"
                              >
                                {emp.user.name}
                              </button>{' '}
                              <span className="font-mono text-[10px] text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded ml-1">
                                {emp.user.employeeId}
                              </span>
                              <span className="inline-flex gap-1 ml-1 align-middle">{renderStatusTags(emp)}</span>
                            </div>
                            <div className="text-[11px] text-slate-500">{emp.user.email}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-medium text-slate-800">
                          {emp.department?.name ?? '—'}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {emp.user.team?.name ?? 'No Team'}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-slate-700">
                        {emp.jobTitle ?? '—'}
                      </td>
                      <td className="py-3.5 px-4">
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200">
                          {emp.user.role}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">{renderAssetsCell(emp)}</td>
                      <td className="py-3.5 px-4 whitespace-nowrap">{renderKycCell(emp)}</td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">{renderRowActions(emp)}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          total={totalEmployees}
          page={page}
          pageSize={PAGE_SIZE}
          onPageChange={setPage}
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
                  <select
                    value={form.role}
                    onChange={(e) => setForm({ ...form, role: e.target.value as UserRole })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  >
                    <option value="EMPLOYEE">Employee</option>
                    <option value="TEAM_LEADER">Team Lead</option>
                    <option value="HR_COORDINATOR">HR Coordinator</option>
                    {user?.role === 'SUPER_ADMIN' && (
                      <>
                        <option value="HR_ADMIN">HR Admin</option>
                        <option value="SUPER_ADMIN">SuperAdmin</option>
                      </>
                    )}
                  </select>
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
                  <select
                    value={form.employmentType}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        employmentType: e.target.value as 'FULL_TIME' | 'INTERN',
                      })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
                  >
                    <option value="FULL_TIME">Full-Time</option>
                    <option value="INTERN">Intern</option>
                  </select>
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
